// Checks the live feed under load, with 50 fans connected at the same time:
//   1. Every fan gets every ball, in order, and all of them within one second.
//   2. Ten fans lose their connection, miss some balls and come back with ?since=<lastSeq>.
//      They must get exactly the balls they missed, in order, and then go on live.
// Run it with `npm run test:load`. The exit code is 1 if anything failed.
// Critical rule: arrival times are taken in this one process with one clock, so the times of
// all fans can be compared directly.
import assert from 'node:assert/strict';
import { once } from 'node:events';

import WebSocket from 'ws';
import { z } from 'zod';

import { call, logInAsAdmin, sleep, SOCKET_URL } from './target.js';

const FAN_COUNT = 50;
const DROPPED_FAN_COUNT = 10;
const LIVE_BALL_COUNT = 3;
const MISSED_BALL_COUNT = 2;
const MAX_DELAY_MS = 1000;
const WAIT_LIMIT_MS = 20_000;

const messageSchema = z.object({ type: z.string() });
const ballMessageSchema = z.object({ type: z.literal('ball'), seq: z.number().int() });

interface Fan {
  socket: WebSocket;
  // In the order of arrival, so a wrong order or a double stays visible.
  seqs: number[];
  arrivedAt: Map<number, number>;
}

async function connectFan(since: number): Promise<Fan> {
  const socket = new WebSocket(`${SOCKET_URL}?matchId=demo&since=${since}`);
  const fan: Fan = { socket, seqs: [], arrivedAt: new Map() };

  socket.on('message', (data) => {
    const now = performance.now();
    const message: unknown = JSON.parse(data.toString());
    // Commentary, chat and leaderboard updates use the same connection.
    if (messageSchema.parse(message).type !== 'ball') return;
    // A ball without a whole number as seq is recorded as NaN and fails the order check.
    const ball = ballMessageSchema.safeParse(message);
    const seq = ball.success ? ball.data.seq : Number.NaN;
    fan.seqs.push(seq);
    fan.arrivedAt.set(seq, now);
  });
  await once(socket, 'open');
  return fan;
}

async function waitFor(description: string, isDone: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}`);
    await sleep(10);
  }
}

/** Fails if the fan missed a ball, got one twice, or got them in the wrong order. */
function assertUnbroken(fan: Fan, firstSeq: number, who: string): void {
  const expected = fan.seqs.map((_, index) => firstSeq + index);
  assert.deepEqual(fan.seqs, expected, `${who} has a gap, a double or a wrong order`);
}

async function getAdminToken(): Promise<string> {
  const { status, body } = await logInAsAdmin();
  assert.equal(status, 200, `admin login answered ${status}`);
  return z.object({ token: z.string() }).parse(body).token;
}

/** Bowls balls as admin and measures how long each takes to reach all fans. */
async function measureDelivery(fans: Fan[], adminToken: string): Promise<void> {
  console.log('\nBall   Received by   First to last fan   Request to last fan');
  for (let i = 0; i < LIVE_BALL_COUNT; i += 1) {
    const requestedAt = performance.now();
    const { status, body } = await call('/matches/demo/simulate', { runs: 1 }, adminToken);
    assert.equal(status, 201, `simulate answered ${status}`);
    const { seq } = ballMessageSchema.parse(body);
    await waitFor(`ball ${seq} at all fans`, () => fans.every((fan) => fan.arrivedAt.has(seq)));

    const times = fans.map((fan) => fan.arrivedAt.get(seq) ?? Number.POSITIVE_INFINITY);
    const spread = Math.max(...times) - Math.min(...times);
    // Includes the request itself and saving the ball in Postgres. Printed for information,
    // because it mostly shows how far this computer and the server are from the database.
    const total = Math.max(...times) - requestedAt;
    console.log(
      `${String(seq).padEnd(7)}${`${fans.length}/${FAN_COUNT}`.padEnd(14)}${`${spread.toFixed(0)} ms`.padEnd(20)}${total.toFixed(0)} ms`,
    );
    assert.ok(spread < MAX_DELAY_MS, `ball ${seq} took ${spread.toFixed(0)} ms to reach all fans`);
  }
}

/** Cuts some connections, lets balls go by, reconnects and compares with a fan who stayed. */
async function checkReconnect(fans: Fan[]): Promise<void> {
  const dropped = fans.slice(0, DROPPED_FAN_COUNT);
  const witness = fans.at(-1);
  assert.ok(witness, 'no fan left to compare with');

  // terminate() cuts the line without a goodbye, like a phone in a tunnel.
  for (const fan of dropped) fan.socket.terminate();
  const lastSeqs = dropped.map((fan) => fan.seqs.at(-1) ?? 0);

  const ballsSoFar = witness.seqs.length;
  await waitFor('balls to miss', () => witness.seqs.length >= ballsSoFar + MISSED_BALL_COUNT);
  const newestMissed = witness.seqs.at(-1) ?? 0;

  const returned = await Promise.all(lastSeqs.map((lastSeq) => connectFan(lastSeq)));
  // Going one ball further shows that they are live again after the replay.
  await waitFor('reconnected fans to be live', () =>
    returned.every((fan) => (fan.seqs.at(-1) ?? 0) > newestMissed),
  );

  returned.forEach((fan, index) => {
    const lastSeq = lastSeqs[index] ?? 0;
    assertUnbroken(fan, lastSeq + 1, `reconnected fan ${index + 1}`);
    assert.ok(newestMissed - lastSeq >= MISSED_BALL_COUNT, 'the fan did not miss enough balls');
  });
  const [firstLastSeq = 0] = lastSeqs;
  console.log(
    `\n${returned.length} fans dropped at ball ${firstLastSeq}, came back after ball ${newestMissed}` +
      ` and received ${returned[0]?.seqs.join(', ')}`,
  );
  for (const fan of returned) fan.socket.terminate();
}

const fans: Fan[] = [];
try {
  console.log(`Load test against ${SOCKET_URL}`);
  const adminToken = await getAdminToken();
  // Read the latest seq already in Postgres so we wait until all 50 sockets finish
  // downloading their historical replay before measuring live ball-delivery latency.
  const { body: existingBody } = await call('/matches/demo/balls?since=0');
  const existingBalls = z
    .object({ balls: z.array(z.object({ seq: z.number().int() })) })
    .parse(existingBody).balls;
  const replayTargetSeq = existingBalls.at(-1)?.seq ?? 0;

  fans.push(...(await Promise.all(Array.from({ length: FAN_COUNT }, () => connectFan(0)))));
  await waitFor('the replay', () =>
    fans.every((fan) => fan.seqs.length > 0 && (fan.seqs.at(-1) ?? 0) >= replayTargetSeq),
  );
  console.log(`${fans.length} fans connected, each with the match so far`);

  await measureDelivery(fans, adminToken);
  await checkReconnect(fans);
  fans.forEach((fan, index) => assertUnbroken(fan, fan.seqs[0] ?? 0, `fan ${index + 1}`));
  console.log('\nPASS  No fan missed a ball, got one twice or got them out of order');
} catch (err) {
  console.error('\nFAIL ', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  for (const fan of fans) fan.socket.terminate();
}
