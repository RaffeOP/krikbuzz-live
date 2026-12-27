// Checks predictions from guess to points: when an over closes, one guess per fan, how
// points are awarded, and how the leaderboard ranks. Uses real Postgres, because the rules
// live in the SQL statements.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';
import { commitBall } from '../src/cricket/ballCommit.js';
import { getBucketForRuns, getPoints } from '../src/cricket/predictions.js';
import { initDb } from '../src/db/initDb.js';
import { pool } from '../src/db/pool.js';
import type { LeaderboardUpdateEvent } from '../src/realtime/events.js';
import { matchBus } from '../src/realtime/redisBus.js';
import { bowl, createFan, createMatch, deleteTestData, dotBall } from './helpers.js';

const app = createApp();
const updates: { matchId: string; event: LeaderboardUpdateEvent }[] = [];

const predict = (matchId: string, token: string, body: object) =>
  request(app).post(`/api/matches/${matchId}/predictions`).auth(token, { type: 'bearer' }).send(body);

async function getLeaderboard(matchId: string) {
  const res = await request(app).get(`/api/matches/${matchId}/leaderboard`);
  expect(res.status).toBe(200);
  return res.body.leaderboard;
}

beforeAll(async () => {
  await initDb();
  matchBus.subscribe((matchId, event) => {
    if (event.type === 'leaderboard_update') updates.push({ matchId, event });
  });
});

afterAll(async () => {
  await deleteTestData();
  await pool.end();
});

describe('buckets and points', () => {
  it.each([
    [0, '0-5'],
    [5, '0-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
    [36, '11+'],
  ])('puts %i runs in bucket %s', (runs, bucket) => {
    expect(getBucketForRuns(runs)).toBe(bucket);
  });

  it.each([
    ['0-5', '0-5', 10],
    ['0-5', '6-10', 3],
    ['6-10', '0-5', 3],
    ['6-10', '11+', 3],
    ['11+', '6-10', 3],
    ['0-5', '11+', 0],
    ['11+', '0-5', 0],
  ] as const)('gives a guess of %s with an actual %s %i points', (guess, actual, points) => {
    expect(getPoints(guess, actual)).toBe(points);
  });
});

describe('POST /api/matches/:id/predictions', () => {
  it('accepts a guess for the next over', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    await bowl(matchId, 1);

    const res = await predict(matchId, fan.token, { innings: 1, over: 2, bucket: '6-10' });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ prediction: { innings: 1, over: 2, bucket: '6-10' } });
  });

  it('closes an over with its first ball, even if that ball is a wide', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    const overTwo = { innings: 1, over: 2, bucket: '0-5' };
    await bowl(matchId, 6);
    const other = await createFan();
    const beforeFirstBall = await predict(matchId, other.token, overTwo);

    await commitBall(matchId, { ...dotBall, extras: 1, extra_type: 'wide' });
    const running = await predict(matchId, fan.token, overTwo);
    const finished = await predict(matchId, fan.token, { ...overTwo, over: 1 });

    expect(beforeFirstBall.status).toBe(201);
    expect(running.status).toBe(409);
    expect(running.body.error.code).toBe('OVER_LOCKED');
    expect(finished.status).toBe(409);
  });

  it('closes every over of an innings that has ended', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    for (let i = 0; i < 10; i += 1) {
      await commitBall(matchId, { ...dotBall, wicket: true, wicket_type: 'bowled' });
    }
    await bowl(matchId, 1);

    const firstInnings = await predict(matchId, fan.token, { innings: 1, over: 9, bucket: '0-5' });
    const secondInnings = await predict(matchId, fan.token, { innings: 2, over: 2, bucket: '0-5' });

    expect(firstInnings.status).toBe(409);
    expect(secondInnings.status).toBe(201);
  });

  it('accepts only one guess per fan and over, even when two are sent at once', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);

    const responses = await Promise.all([
      predict(matchId, fan.token, { innings: 1, over: 3, bucket: '0-5' }),
      predict(matchId, fan.token, { innings: 1, over: 3, bucket: '11+' }),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([201, 409]);
    const refused = responses.find((res) => res.status === 409);
    expect(refused?.body.error.code).toBe('ALREADY_PREDICTED');
  });

  it('lets a fan guess the same over again in the next game', async () => {
    const [matchId, fan] = await Promise.all([createMatch(2), createFan()]);
    const overTwo = { innings: 1, over: 2, bucket: '0-5' };
    const firstGame = await predict(matchId, fan.token, overTwo);
    // Two overs a side is 24 balls, so ball 25 starts the second game.
    await bowl(matchId, 25);

    const secondGame = await predict(matchId, fan.token, overTwo);

    expect(firstGame.status).toBe(201);
    expect(secondGame.status).toBe(201);
    expect(await getLeaderboard(matchId)).toMatchObject([{ points: 10, gamePoints: 0 }]);
  });

  it('refuses bad input, unknown matches and visitors with the right status', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    const valid = { innings: 1, over: 2, bucket: '0-5' };

    const statusFor = async (body: object, id = matchId) =>
      (await predict(id, fan.token, body)).status;

    expect(await statusFor({ ...valid, bucket: '5-10' })).toBe(400);
    expect(await statusFor({ ...valid, innings: 3 })).toBe(400);
    expect(await statusFor({ ...valid, over: 0 })).toBe(400);
    expect(await statusFor({ ...valid, over: 11 })).toBe(400);
    expect(await statusFor(valid, 'nope')).toBe(404);
    const visitor = await request(app).post(`/api/matches/${matchId}/predictions`).send(valid);
    expect(visitor.status).toBe(401);
  });
});

describe('scoring', () => {
  it('pays 10, 3 and 0 when the over ends, and tells the fans', async () => {
    const matchId = await createMatch();
    const [low, middle, high] = await Promise.all([
      createFan('Low'),
      createFan('Middle'),
      createFan('High'),
    ]);
    await predict(matchId, low.token, { innings: 1, over: 1, bucket: '0-5' });
    await predict(matchId, middle.token, { innings: 1, over: 1, bucket: '6-10' });
    await predict(matchId, high.token, { innings: 1, over: 1, bucket: '11+' });

    // 6 + 4 off the bat and 1 wide make 11. The wide has to be bowled again, so this over
    // takes seven balls.
    await commitBall(matchId, { ...dotBall, runs: 6 });
    await commitBall(matchId, { ...dotBall, runs: 4 });
    await commitBall(matchId, { ...dotBall, extras: 1, extra_type: 'wide' });
    await bowl(matchId, 3);
    expect(updates.filter((update) => update.matchId === matchId)).toEqual([]);
    await bowl(matchId, 1);

    const leaderboard = await getLeaderboard(matchId);
    expect(leaderboard).toEqual([
      { rank: 1, userId: high.id, name: 'High', points: 10, gamePoints: 10, exactHits: 1, predictions: 1 },
      { rank: 2, userId: middle.id, name: 'Middle', points: 3, gamePoints: 3, exactHits: 0, predictions: 1 },
      { rank: 3, userId: low.id, name: 'Low', points: 0, gamePoints: 0, exactHits: 0, predictions: 1 },
    ]);
    expect(updates.filter((update) => update.matchId === matchId)).toEqual([
      {
        matchId,
        event: {
          type: 'leaderboard_update',
          innings: 1,
          over: 1,
          actualRuns: 11,
          actualBucket: '11+',
          leaderboard,
        },
      },
    ]);
  });

  it('scores an over that was cut short because the side was all out', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    await predict(matchId, fan.token, { innings: 1, over: 2, bucket: '0-5' });

    // The tenth wicket falls on the 4th ball of over 2.
    for (let i = 0; i < 10; i += 1) {
      await commitBall(matchId, { ...dotBall, wicket: true, wicket_type: 'bowled' });
    }

    expect(await getLeaderboard(matchId)).toMatchObject([{ points: 10, predictions: 1 }]);
  });
});

describe('GET /api/matches/:id/predictions', () => {
  it('returns only the guesses of the fan who asks, newest first', async () => {
    const [matchId, fan, other] = await Promise.all([createMatch(), createFan(), createFan()]);
    await predict(matchId, fan.token, { innings: 1, over: 1, bucket: '0-5' });
    await predict(matchId, fan.token, { innings: 1, over: 2, bucket: '11+' });
    await predict(matchId, other.token, { innings: 1, over: 1, bucket: '11+' });
    await bowl(matchId, 6);

    const url = `/api/matches/${matchId}/predictions`;
    const res = await request(app).get(url).auth(fan.token, { type: 'bearer' });

    expect(res.body.predictions).toEqual([
      { innings: 1, over: 2, bucket: '11+', isScored: false, points: 0, isCurrentGame: true },
      { innings: 1, over: 1, bucket: '0-5', isScored: true, points: 10, isCurrentGame: true },
    ]);
    expect((await request(app).get(url)).status).toBe(401);
  });
});

describe('GET /api/matches/:id/leaderboard', () => {
  it('ranks by points, then exact hits, then fewer guesses, and shares a rank on a tie', async () => {
    const matchId = await createMatch();
    // Points awarded per fan. Written straight to the table, because playing out enough
    // overs for these totals would take minutes.
    const history: [string, number[]][] = [
      ['Same as Ria', [10, 3]],
      ['Thirty in ten', [3, 3, 3, 3, 3, 3, 3, 3, 3, 3]],
      ['Thirty in three', [10, 10, 10]],
      ['Thirty in four', [10, 10, 10, 0]],
      ['Ria', [10, 3]],
    ];
    for (const [name, awarded] of history) {
      const fan = await createFan(name);
      await pool.query(
        `INSERT INTO predictions
           (match_id, user_id, innings, over_number, bucket, points_awarded, scored)
         SELECT $1, $2, 1, row_number() OVER (), '0-5', points, true
         FROM unnest($3::int[]) AS points`,
        [matchId, fan.id, awarded],
      );
    }

    const leaderboard = await getLeaderboard(matchId);

    expect(
      leaderboard.map((entry: { rank: number; name: string }) => [entry.rank, entry.name]),
    ).toEqual([
      [1, 'Thirty in three'],
      [2, 'Thirty in four'],
      [3, 'Thirty in ten'],
      [4, 'Ria'],
      [4, 'Same as Ria'],
    ]);
  });

  it('is empty before anyone has guessed and 404 for an unknown match', async () => {
    const unknown = await request(app).get('/api/matches/nope/leaderboard');

    expect(await getLeaderboard(await createMatch())).toEqual([]);
    expect(unknown.status).toBe(404);
  });
});
