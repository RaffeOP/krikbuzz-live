// Checks every endpoint of the API contract against a running server and prints a table.
// Run it with `npm run test:contract`. The exit code is 1 if any check failed, so it can be
// used in a deploy pipeline.
//
// The checks use the live demo match. The score keeps changing while they run, so they only
// rely on things that stay true: an over that has begun stays closed, and the top scorer must
// match the balls either just before or just after the question.
// Critical rule: everything here goes through the public API. The one exception is the
// clean-up at the end, which removes our test users from the database if we have access.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { z } from 'zod';

import { call, logInAsAdmin, sleep, TARGET_URL } from './target.js';

const PASSWORD = 'Contract-test-1';
const WAIT_FOR_OVER_MS = 60_000;

// Only the fields that the checks look at.
const sessionSchema = z.object({
  token: z.string().min(1),
  user: z.object({ id: z.string(), email: z.string(), role: z.enum(['fan', 'admin']) }),
});
const ballSchema = z.object({
  seq: z.number().int(),
  innings: z.number().int(),
  over_number: z.number().int(),
  batsman: z.string(),
  runs: z.number().int(),
});
const ballsSchema = z.object({ balls: z.array(ballSchema) });
const matchesSchema = z.object({
  matches: z.array(z.object({ id: z.string(), overs_limit: z.number().int() })),
});
const leaderboardSchema = z.object({
  leaderboard: z.array(
    z.object({ points: z.number(), exactHits: z.number(), predictions: z.number() }),
  ),
});
const answerSchema = z.object({ answer: z.string().min(1) });

type Ball = z.infer<typeof ballSchema>;

const results: { name: string; hasPassed: boolean; detail: string }[] = [];
const testEmails: string[] = [];

/** Runs one check. It passes unless it throws, and one failure does not stop the others. */
async function check(name: string, run: () => Promise<string>): Promise<void> {
  try {
    results.push({ name, hasPassed: true, detail: await run() });
  } catch (err) {
    const detail = err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err);
    results.push({ name, hasPassed: false, detail });
  }
}

async function expectStatus(expected: number, reply: ReturnType<typeof call>): Promise<string> {
  const { status } = await reply;
  assert.equal(status, expected, `expected ${expected}, got ${status}`);
  return String(status);
}

function newTestUser() {
  const email = `contract-${randomUUID()}@example.com`;
  testEmails.push(email);
  return { email, password: PASSWORD, name: 'Contract Test' };
}

async function signUp(): Promise<string> {
  const { status, body } = await call('/auth/signup', newTestUser());
  assert.equal(status, 201, `signup answered ${status}`);
  return sessionSchema.parse(body).token;
}

async function loadBalls(since = 0): Promise<Ball[]> {
  const { status, body } = await call(`/matches/demo/balls?since=${since}`);
  assert.equal(status, 200, `expected 200, got ${status}`);
  return ballsSchema.parse(body).balls;
}

async function checkAuth(): Promise<void> {
  const user = newTestUser();
  await check('POST /auth/signup creates a fan', async () => {
    const { status, body } = await call('/auth/signup', user);
    assert.equal(status, 201, `expected 201, got ${status}`);
    assert.equal(sessionSchema.parse(body).user.role, 'fan');
    return '201 { token, user }';
  });
  await check('POST /auth/signup, same email again', () =>
    expectStatus(409, call('/auth/signup', user)),
  );
  await check('POST /auth/login', async () => {
    const { email, password } = user;
    const { status, body } = await call('/auth/login', { email, password });
    assert.equal(status, 200, `expected 200, got ${status}`);
    assert.equal(sessionSchema.parse(body).user.email, email);
    return '200 { token, user }';
  });
  const wrongLogin = { email: user.email, password: 'wrong' };
  await check('POST /auth/login, wrong password', () =>
    expectStatus(401, call('/auth/login', wrongLogin)),
  );
}

async function checkMatches(): Promise<void> {
  await check('GET /health', async () => {
    const { status, body } = await call('/health');
    assert.equal(status, 200, `expected 200, got ${status}`);
    assert.deepEqual(body, { status: 'ok' });
    return '200 { "status": "ok" }';
  });
  await check('GET /matches includes demo', async () => {
    const { matches } = matchesSchema.parse((await call('/matches')).body);
    assert.ok(matches.some(({ id }) => id === 'demo'), 'no match with id "demo"');
    return `${matches.length} match`;
  });
  await check('GET /balls?since=0', async () => {
    const balls = await loadBalls();
    assert.ok(balls.length > 0, 'no balls');
    const first = balls[0]?.seq ?? 0;
    assert.ok(balls.every(({ seq }, index) => seq === first + index), 'seq has a gap');
    return `${balls.length} balls, seq rises by 1`;
  });
  await check('GET /balls?since=<seq> skips earlier balls', async () => {
    const all = await loadBalls();
    const since = all[Math.floor(all.length / 2)]?.seq ?? 0;
    const later = await loadBalls(since);
    assert.ok(later.every(({ seq }) => seq > since), `got a ball with seq <= ${since}`);
    return `${later.length} balls after ${since}`;
  });
}

async function checkSimulate(fanToken: string): Promise<void> {
  const path = '/matches/demo/simulate';
  await check('POST /simulate, no login', () => expectStatus(401, call(path, {})));
  await check('POST /simulate, as fan', () => expectStatus(403, call(path, {}, fanToken)));
  await check('POST /simulate, as admin', async () => {
    const { token } = sessionSchema.parse((await logInAsAdmin()).body);
    const { status, body } = await call(path, { runs: 1 }, token);
    assert.equal(status, 201, `expected 201, got ${status}`);
    const event = z.object({ type: z.literal('ball'), seq: z.number().int() }).parse(body);
    return `201, seq ${event.seq}`;
  });
}

/**
 * Finds an over that will still be open a few seconds from now: the one after the next. In the
 * last overs of a match there is none, and then we wait for the next match to begin.
 */
async function findFutureOver(oversLimit: number): Promise<{ innings: number; over: number }> {
  const deadline = Date.now() + WAIT_FOR_OVER_MS;
  while (Date.now() < deadline) {
    const lastBall = (await loadBalls()).at(-1);
    if (lastBall && lastBall.over_number + 2 <= oversLimit) {
      return { innings: lastBall.innings, over: lastBall.over_number + 2 };
    }
    if (lastBall?.innings === 1) return { innings: 2, over: 2 };
    await sleep(1000);
  }
  throw new Error('no open over found within a minute');
}

async function checkPredictions(fanToken: string): Promise<void> {
  const path = '/matches/demo/predictions';
  const { matches } = matchesSchema.parse((await call('/matches')).body);
  const oversLimit = matches.find(({ id }) => id === 'demo')?.overs_limit ?? 0;
  const future = { ...(await findFutureOver(oversLimit)), bucket: '6-10' };

  await check('POST /predictions, future over', async () => {
    await expectStatus(201, call(path, future, fanToken));
    return `201, over ${future.over} of innings ${future.innings}`;
  });
  await check('POST /predictions, same over again', () =>
    expectStatus(409, call(path, future, fanToken)),
  );
  await check('POST /predictions, over already started', async () => {
    const lastBall = (await loadBalls()).at(-1);
    assert.ok(lastBall, 'no balls');
    const started = { innings: lastBall.innings, over: lastBall.over_number, bucket: '0-5' };
    return expectStatus(409, call(path, started, fanToken));
  });
  await check('POST /predictions, invalid bucket', () =>
    expectStatus(400, call(path, { ...future, bucket: '5-10' }, fanToken)),
  );
  await check('GET /leaderboard is sorted', async () => {
    const { body } = await call('/matches/demo/leaderboard');
    const { leaderboard } = leaderboardSchema.parse(body);
    // Same order as the server promises: points, then exact hits, then fewer guesses.
    const sorted = leaderboard.toSorted(
      (a, b) => b.points - a.points || b.exactHits - a.exactHits || a.predictions - b.predictions,
    );
    assert.deepEqual(leaderboard, sorted, 'not sorted');
    assert.ok(leaderboard.length > 0, 'empty, although we just made a prediction');
    return `${leaderboard.length} fans`;
  });
}

async function checkChat(): Promise<void> {
  const path = '/matches/demo/chat';
  const fanToken = await signUp();
  await check('POST /chat, normal message', () =>
    expectStatus(201, call(path, { text: 'What a match!' }, fanToken)),
  );
  await check('POST /chat, abusive message', () =>
    expectStatus(422, call(path, { text: 'you are an idiot' }, fanToken)),
  );
  await check('POST /chat, 6 messages at once', async () => {
    // A fan of its own, so the two messages above do not count.
    const burstToken = await signUp();
    const replies = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        call(path, { text: `Good over, number ${index + 1}` }, burstToken),
      ),
    );
    const statuses = replies.map(({ status }) => status).sort();
    assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429], `got ${statuses.join(' ')}`);
    return '5 x 201, then 429';
  });
}

/** Adds up the balls ourselves, so the answer is checked against the raw data. */
function findTopScorers(balls: Ball[]): { names: string[]; runs: number } {
  const totals = new Map<string, number>();
  for (const { batsman, runs } of balls) totals.set(batsman, (totals.get(batsman) ?? 0) + runs);
  const best = Math.max(...totals.values());
  return { names: [...totals].filter(([, runs]) => runs === best).map(([name]) => name), runs: best };
}

async function ask(question: string): Promise<string> {
  const { status, body } = await call('/matches/demo/ask', { question });
  assert.equal(status, 200, `expected 200, got ${status}`);
  return answerSchema.parse(body).answer;
}

async function checkAsk(): Promise<void> {
  await check('POST /ask, who is the top scorer?', async () => {
    const before = findTopScorers(await loadBalls());
    const answer = await ask('Who is the top scorer?');
    // Balls keep coming while the server thinks, so the right total lies between the two.
    const after = findTopScorers(await loadBalls());
    const [low, high] = [before.runs, after.runs].sort((a, b) => a - b) as [number, number];
    const hasName = [...before.names, ...after.names].some((name) => answer.includes(name));
    const hasTotal = (answer.match(/\d+/g) ?? []).some((n) => Number(n) >= low && Number(n) <= high);
    assert.ok(hasName && hasTotal, `balls say ${after.names.join('/')} ${after.runs}, got "${answer}"`);
    return answer;
  });
  await check('POST /ask, impossible question', async () => {
    const answer = await ask("What is Virat Kohli's IPL salary?");
    assert.doesNotMatch(answer, /\d/, `the refusal contains a number: "${answer}"`);
    assert.match(answer, /not include|cannot|can't|no information/i, `not a refusal: "${answer}"`);
    return answer;
  });
}

/**
 * Deletes our users, and with them their messages and predictions, so that test messages do not
 * stay in the public chat. This needs the database settings from .env. Without them the users
 * remain, but they are easy to recognise by their contract-...@example.com address.
 */
async function removeTestUsers(): Promise<string> {
  dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
  if (!process.env.DATABASE_URL || !process.env.JWT_SECRET) {
    return 'No database settings here, so the test users were left in place.';
  }
  // Imported only now, because the config file stops the program if settings are missing.
  const { pool } = await import('../src/db/pool.js');
  const { rowCount } = await pool.query('DELETE FROM users WHERE email = ANY($1)', [testEmails]);
  await pool.end();
  return `Removed ${rowCount} of ${testEmails.length} test users.`;
}

function printResults(): void {
  const nameWidth = Math.max(...results.map(({ name }) => name.length));
  for (const { name, hasPassed, detail } of results) {
    console.log(`${hasPassed ? 'PASS' : 'FAIL'}  ${name.padEnd(nameWidth)}  ${detail}`);
  }
  const passed = results.filter(({ hasPassed }) => hasPassed).length;
  console.log(`\n${passed} of ${results.length} checks passed`);
}

console.log(`Contract test against ${TARGET_URL}\n`);
try {
  await checkMatches();
  await checkAuth();
  const fanToken = await signUp();
  await checkSimulate(fanToken);
  await checkPredictions(fanToken);
  await checkChat();
  await checkAsk();
} catch (err) {
  // Something outside the checks went wrong, for example the server cannot be reached.
  results.push({ name: 'Test run', hasPassed: false, detail: String(err) });
}
printResults();
console.log(await removeTestUsers());
if (results.some(({ hasPassed }) => !hasPassed)) process.exitCode = 1;
