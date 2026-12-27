// Checks how a ball is stored: its seq, its place in the over, the players, and what
// happens when an innings or a game ends. Uses real Postgres, because the row lock that
// keeps simultaneous balls apart only exists there.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BatterAlreadyOutError, commitBall, commitBallIfDue } from '../src/cricket/ballCommit.js';
import { randomBall } from '../src/cricket/simulator.js';
import { initDb } from '../src/db/initDb.js';
import { pool } from '../src/db/pool.js';
import { bowl, createMatch, deleteTestData, dotBall, range } from './helpers.js';

beforeAll(async () => {
  await initDb();
});

afterAll(async () => {
  await deleteTestData();
  await pool.end();
});

describe('commitBall', () => {
  it('gives simultaneous balls their own seq with no gaps', async () => {
    const matchId = await createMatch();

    const events = await Promise.all(range(1, 8).map(() => commitBall(matchId, dotBall)));

    expect(events.map((event) => event.seq).sort((a, b) => a - b)).toEqual(range(1, 8));
  });

  it('numbers a wide like the ball that replaces it and starts over 2 after six legal balls', async () => {
    const matchId = await createMatch();
    await commitBall(matchId, { ...dotBall, extras: 1, extra_type: 'wide' });
    await bowl(matchId, 7);

    const { rows } = await pool.query(
      'SELECT over_number, ball_in_over FROM balls WHERE match_id = $1 ORDER BY seq',
      [matchId],
    );

    expect(rows.map((row) => `${row.over_number}.${row.ball_in_over}`)).toEqual([
      '1.1', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '2.1',
    ]);
  });

  it('brings in the next batter after a wicket and refuses the one who is out', async () => {
    const matchId = await createMatch();
    const first = await commitBall(matchId, { ...dotBall, wicket: true, wicket_type: 'bowled' });
    const second = await commitBall(matchId, dotBall);

    expect(second.ball.batsman).not.toBe(first.ball.batsman);
    expect(second.ball.batsman).not.toBe(second.ball.non_striker);
    await expect(
      commitBall(matchId, { ...dotBall, batsman: first.ball.batsman }),
    ).rejects.toThrow(BatterAlreadyOutError);
  });

  it('plays both innings, starts again, and keeps seq rising with at most two games stored', async () => {
    const matchId = await createMatch(1);
    const events = [];
    // One over per side with only dots: each game is exactly 12 balls.
    for (let i = 0; i < 25; i += 1) events.push(await commitBall(matchId, dotBall));

    expect(events.map((event) => event.seq)).toEqual(range(1, 25));
    expect(events.map((event) => event.ball.innings)).toEqual([
      ...Array(6).fill(1), ...Array(6).fill(2),
      ...Array(6).fill(1), ...Array(6).fill(2),
      1,
    ]);
    expect(events[24]?.scorecard).toMatchObject({ legalBalls: 1, currentInnings: 1 });

    const { rows } = await pool.query(
      'SELECT MIN(seq) AS oldest, COUNT(*)::int AS total FROM balls WHERE match_id = $1',
      [matchId],
    );
    // The third game has begun, so the first one (seq 1-12) is gone.
    expect(rows[0]).toEqual({ oldest: 13, total: 13 });
  });

  it('ends the innings at ten wickets and sends the other team in', async () => {
    const matchId = await createMatch();
    const wicket = { ...dotBall, wicket: true, wicket_type: 'caught' } as const;
    const wickets = [];
    for (let i = 0; i < 10; i += 1) wickets.push(await commitBall(matchId, wicket));
    const next = await commitBall(matchId, { ...dotBall, runs: 1 });

    expect(new Set(wickets.map((event) => event.ball.batsman)).size).toBe(10);
    expect(wickets[9]?.scorecard).toMatchObject({ wickets: 10, isInningsComplete: true });
    expect(next.ball).toMatchObject({ innings: 2, over_number: 1, ball_in_over: 1 });
    // The first side made 0, so a single wins the chase straight away.
    expect(next.scorecard).toMatchObject({ target: 1, isInningsComplete: true });
  });

  it('keeps every score possible over a run of random balls', async () => {
    const matchId = await createMatch(1);

    for (let i = 0; i < 40; i += 1) {
      const { scorecard } = await commitBall(matchId, randomBall());
      expect(scorecard.wickets).toBeLessThanOrEqual(10);
      expect(scorecard.legalBalls).toBeLessThanOrEqual(6);
    }
  });

  it('lets only one of two servers bowl when both think a ball is due', async () => {
    const matchId = await createMatch();

    const results = await Promise.all([
      commitBallIfDue(matchId, dotBall, 5000),
      commitBallIfDue(matchId, dotBall, 5000),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
