// Checks how the app behaves around the AI: a ball never waits for it, commentary gives way
// to fans who are waiting, and nothing invented gets through.
// Only the Gemini SDK is replaced. The budget, the cooldown, the checks, Postgres and the
// routes are the real ones.
import type { ApiError as ApiErrorType } from '@google/genai';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs before the imports below, so config.ts already sees the key.
const { generateContent } = vi.hoisted(() => {
  process.env.GEMINI_API_KEY = 'key-for-tests';
  return { generateContent: vi.fn() };
});

vi.mock('@google/genai', async (importActual) => ({
  ...(await importActual<typeof import('@google/genai')>()),
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

const { ApiError } = await import('@google/genai');
const { writeTemplateLine } = await import('../src/ai/commentary.js');
const { moderateMessage } = await import('../src/ai/moderate.js');
const { createApp } = await import('../src/app.js');
const { commitBall, commitBallIfDue } = await import('../src/cricket/ballCommit.js');
const { initDb } = await import('../src/db/initDb.js');
const { pool } = await import('../src/db/pool.js');
const { finishBackgroundWork } = await import('../src/lib/background.js');
const { matchBus } = await import('../src/realtime/redisBus.js');
const { addViewer } = await import('../src/realtime/viewers.js');
const { createMatch, deleteTestData, dotBall } = await import('./helpers.js');

type Role = 'commentary' | 'moderation' | 'ask' | 'summary';
type GeminiCall = { contents: string; config: { systemInstruction: string } };

const app = createApp();
const events: { matchId: string; type: string }[] = [];
const eventsOf = (matchId: string, type: string) =>
  events.filter((event) => event.matchId === matchId && event.type === type);

function getRole({ config }: GeminiCall): Role {
  if (config.systemInstruction.includes('commentator')) return 'commentary';
  if (config.systemInstruction.includes('moderate')) return 'moderation';
  return config.systemInstruction.includes('highlights') ? 'summary' : 'ask';
}

/** Decides what the stand-in Gemini answers, by who is asking. */
function answerWith(answers: { [role in Role]?: (input: string) => unknown }): void {
  generateContent.mockImplementation(async (call: GeminiCall) => {
    const answer = await answers[getRole(call)]?.(call.contents);
    return { text: JSON.stringify(answer) };
  });
}

const callsBy = (role: Role): GeminiCall[] =>
  generateContent.mock.calls.map(([call]) => call as GeminiCall).filter((call) => getRole(call) === role);

const quotaError = (): ApiErrorType =>
  new ApiError({ status: 429, message: 'RESOURCE_EXHAUSTED: You exceeded your current quota' });

async function createWatchedMatch(oversLimit?: number): Promise<string> {
  const matchId = await createMatch(oversLimit);
  addViewer(matchId);
  return matchId;
}

async function getStoredCommentary(matchId: string): Promise<(string | null)[]> {
  const { body } = await request(app).get(`/api/matches/${matchId}/balls`);
  return body.balls.map((ball: { commentary: string | null }) => ball.commentary);
}

const ask = (matchId: string, question: string) =>
  request(app).post(`/api/matches/${matchId}/ask`).send({ question });

let testNumber = 0;

beforeAll(async () => {
  await initDb();
  matchBus.subscribe((matchId, event) => events.push({ matchId, ...event }));
});

beforeEach(() => {
  generateContent.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  // Each test starts two days after the one before, with a full budget and no cooldown.
  testNumber += 1;
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + testNumber * 48 * 60 * 60 * 1000 });
});

afterEach(async () => {
  await finishBackgroundWork();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await deleteTestData();
  await pool.end();
});

describe('commentary', () => {
  it('never holds up a ball, however long the AI takes', async () => {
    const matchId = await createWatchedMatch();
    let finishWriting = (_line: object): void => undefined;
    answerWith({ commentary: () => new Promise((resolve) => { finishWriting = resolve; }) });

    // The AI has not answered and will not until we say so. commitBall returns regardless,
    // and by then the fans already have the ball.
    const { seq } = await commitBall(matchId, { ...dotBall, runs: 4 });
    expect(eventsOf(matchId, 'ball')).toHaveLength(1);
    expect(eventsOf(matchId, 'commentary')).toEqual([]);

    await vi.waitFor(() => expect(callsBy('commentary')).toHaveLength(1));
    finishWriting({ commentary: 'What a way to get 4!' });
    await finishBackgroundWork();

    const commentary = 'What a way to get 4!';
    expect(eventsOf(matchId, 'commentary')).toEqual([{ type: 'commentary', matchId, seq, commentary }]);
    expect(await getStoredCommentary(matchId)).toEqual([commentary]);
  });

  it('shows the AI that one ball and nothing else', async () => {
    const matchId = await createWatchedMatch();
    answerWith({ commentary: () => ({ commentary: 'No run.' }) });
    const { ball } = await commitBall(matchId, dotBall);
    await finishBackgroundWork();

    const { seq: _seq, is_legal: _isLegal, commentary: _commentary, ...visibleFields } = ball;
    expect(JSON.parse(callsBy('commentary')[0]?.contents ?? '')).toEqual(visibleFields);
  });

  it.each([
    ['an invented number', 'He moves to 87 with that shot.'],
    ['an invented milestone', 'And that brings up his fifty!'],
    ['an invented shot', 'Driven away through the covers for 4!'],
  ])('replaces a line with %s by a template', async (_label, invented) => {
    const matchId = await createWatchedMatch();
    answerWith({ commentary: () => ({ commentary: invented }) });
    const { ball } = await commitBall(matchId, { ...dotBall, runs: 4 });
    await finishBackgroundWork();

    expect(await getStoredCommentary(matchId)).toEqual([writeTemplateLine(ball)]);
  });

  it('spends no quota on unwatched balls, unless an admin asked for the ball', async () => {
    const matchId = await createMatch();
    answerWith({ commentary: () => ({ commentary: 'From the AI.' }) });

    const simulated = await commitBallIfDue(matchId, { ...dotBall, runs: 6 }, 0);
    await commitBall(matchId, dotBall);
    await finishBackgroundWork();

    expect(callsBy('commentary')).toHaveLength(1);
    const line = simulated && writeTemplateLine(simulated.ball);
    expect(await getStoredCommentary(matchId)).toEqual([line, 'From the AI.']);
  });

  it('asks the AI at most 8 times a minute, and still gives every ball a line', async () => {
    const matchId = await createWatchedMatch();
    answerWith({ commentary: () => ({ commentary: 'From the AI.' }) });

    for (let i = 0; i < 10; i += 1) await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    expect(callsBy('commentary')).toHaveLength(8);

    vi.setSystemTime(Date.now() + 61_000);
    await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    expect(callsBy('commentary')).toHaveLength(9);
    const lines = await getStoredCommentary(matchId);
    expect(lines).toHaveLength(11);
    expect(lines.every(Boolean)).toBe(true);
  });
});

describe('when the Gemini quota is used up', () => {
  it('pauses commentary for 45 seconds, but not moderation or questions', async () => {
    const matchId = await createWatchedMatch();
    answerWith({
      commentary: () => { throw quotaError(); },
      moderation: () => ({ allowed: false, reason: 'Be kind.' }),
      ask: () => ({ answer: 'No wicket has fallen.' }),
    });

    await commitBall(matchId, dotBall);
    await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    // The first ball ran into the limit, the second did not even try. Both have a line.
    expect(callsBy('commentary')).toHaveLength(1);
    expect((await getStoredCommentary(matchId)).every(Boolean)).toBe(true);

    expect(await moderateMessage('subtle abuse')).toEqual({ allowed: false, reason: 'Be kind.' });
    expect((await ask(matchId, 'Any wickets?')).body).toEqual({ answer: 'No wicket has fallen.' });

    vi.setSystemTime(Date.now() + 46_000);
    await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    expect(callsBy('commentary')).toHaveLength(2);
  });

  it('also pauses commentary when moderation is the one that hits the limit', async () => {
    const matchId = await createWatchedMatch();
    answerWith({ moderation: () => { throw quotaError(); } });
    // The word filter decides alone and lets this harmless message through.
    expect((await moderateMessage('Great over!')).allowed).toBe(true);
    await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    expect(callsBy('commentary')).toHaveLength(0);
  });
});

describe('POST /api/matches/:id/ask', () => {
  it('gives the AI the same totals that SQL finds in the balls', async () => {
    const matchId = await createMatch();
    for (const runs of [4, 1, 6, 2, 0, 1, 4]) await commitBall(matchId, { ...dotBall, runs });
    answerWith({
      ask: (input) => {
        const { topScorer } = JSON.parse(input).MATCH_DATA;
        return { answer: `${topScorer.name} leads with ${topScorer.runs} runs.` };
      },
    });

    const res = await ask(matchId, 'Who is the top scorer?');
    const { rows } = await pool.query(
      `SELECT batsman, SUM(runs)::int AS runs FROM balls WHERE match_id = $1
       GROUP BY batsman ORDER BY runs DESC LIMIT 1`,
      [matchId],
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ answer: `${rows[0].batsman} leads with ${rows[0].runs} runs.` });
  });

  it('throws away an answer with an invented number and answers from the data', async () => {
    const matchId = await createMatch();
    const { ball } = await commitBall(matchId, { ...dotBall, runs: 6 });
    answerWith({ ask: () => ({ answer: `${ball.batsman} has 183 runs.` }) });
    const { body } = await ask(matchId, 'Who is the top scorer?');

    expect(body.answer).toBe(`${ball.batsman} is the top scorer with 6 runs from 1 ball.`);
  });

  it('still answers and still refuses when Gemini is down', async () => {
    const matchId = await createMatch();
    await commitBall(matchId, { ...dotBall, runs: 6 });
    answerWith({ ask: () => { throw new Error('This operation was aborted'); } });

    const score = await ask(matchId, 'What is the score?');
    const weather = await ask(matchId, 'Will it rain today?');

    expect(score.body.answer).toBe('India XI are 6/0 in 0.1 overs.');
    expect(weather.status).toBe(200);
    expect(weather.body.answer).toMatch(/does not include that information/);
    expect(weather.body.answer).not.toMatch(/\d/);
  });

  it('refuses an empty or oversized question and an unknown match', async () => {
    const matchId = await createMatch();
    expect((await ask(matchId, '   ')).status).toBe(400);
    expect((await ask(matchId, 'x'.repeat(401))).status).toBe(400);
    expect((await ask('nope', 'What is the score?')).status).toBe(404);
  });
});

describe('innings summary', () => {
  it('sends and stores 3 highlights when an innings ends, and not before', async () => {
    const matchId = await createWatchedMatch(1);
    const highlights = ['India XI made 13.', 'A 6 lit up the over.', 'No wicket fell.'];
    answerWith({ commentary: () => ({ commentary: 'Played.' }), summary: () => ({ highlights }) });

    await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    expect(eventsOf(matchId, 'innings_summary')).toEqual([]);
    for (const runs of [4, 1, 0, 6, 2]) await commitBall(matchId, { ...dotBall, runs });
    await finishBackgroundWork();

    const summary = { innings: 1, battingTeam: 'India XI', highlights };
    expect(eventsOf(matchId, 'innings_summary')).toEqual([{ type: 'innings_summary', matchId, ...summary }]);
    const { body } = await request(app).get('/api/matches');
    expect(body.matches.find((match: { id: string }) => match.id === matchId)).toMatchObject({
      latest_innings_summary: summary,
    });
  });

  it('writes its own 3 highlights when the AI invents a number', async () => {
    const matchId = await createWatchedMatch(1);
    answerWith({
      commentary: () => ({ commentary: 'Played.' }),
      summary: () => ({ highlights: ['A total of 987!', 'Superb.', 'Tight bowling.'] }),
    });

    for (const runs of [4, 1, 0, 6, 0, 2]) await commitBall(matchId, { ...dotBall, runs });
    await finishBackgroundWork();

    const total = 'India XI finished on 13/0 in 1.0 overs, a run rate of 13.';
    expect(eventsOf(matchId, 'innings_summary')).toMatchObject([
      { highlights: [total, expect.any(String), expect.any(String)] },
    ]);
  });
});
