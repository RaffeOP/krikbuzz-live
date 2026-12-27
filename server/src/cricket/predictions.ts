// Fans guess how many runs the next over will bring. This file saves the guesses, awards
// the points and ranks the fans.
// routes/predictions.ts calls it when a fan guesses or opens the leaderboard, and
// ballCommit.ts calls it when an over ends.
// Critical rule: no guessing after the fact. Once the first ball of an over is visible to
// anyone, that over is closed.
import type { PoolClient } from 'pg';

import { pool } from '../db/pool.js';
import type { BallRow } from './matchStore.js';
import { BALLS_PER_OVER, type Scorecard } from './scorecard.js';

// From low to high. The order matters: neighbours in this list are "one bucket off".
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

const EXACT_POINTS = 10;
const NEIGHBOUR_POINTS = 3;

// More than any phone screen shows, and it keeps the update after each over small.
const LEADERBOARD_SIZE = 100;
const HISTORY_SIZE = 20;

export interface Prediction {
  innings: number;
  over: number;
  bucket: Bucket;
}

// A guess as its owner sees it later on.
export interface PastPrediction extends Prediction {
  isScored: boolean;
  points: number;
  isCurrentGame: boolean;
}

export interface FinishedOver {
  innings: number;
  over: number;
  actualRuns: number;
  actualBucket: Bucket;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  gamePoints: number;
  exactHits: number;
  predictions: number;
}

/** Which range an over with this many runs belongs to. Extras count, so there is no upper end. */
export function getBucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 for the right bucket, 3 for the one next to it, 0 for "0-5" against "11+". */
export function getPoints(guess: Bucket, actual: Bucket): number {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(actual));
  if (distance === 0) return EXACT_POINTS;
  return distance === 1 ? NEIGHBOUR_POINTS : 0;
}

/**
 * Adds up the over that the last ball in `ballsSoFar` belongs to, or returns null if that
 * over is still going. `scorecard` is the score right after that ball.
 *
 * Normally an over ends with its 6th legal ball. When a side is all out or wins the chase
 * in the middle of an over, the rest of it will never be bowled. We count that over as
 * finished with the runs it had, so nobody's guess is left waiting forever.
 */
export function findFinishedOver(
  ballsSoFar: BallRow[],
  scorecard: Scorecard,
): FinishedOver | null {
  const lastBall = ballsSoFar.at(-1);
  if (!lastBall) return null;

  const isSixthLegalBall = lastBall.is_legal && lastBall.ball_in_over === BALLS_PER_OVER;
  if (!isSixthLegalBall && !scorecard.isInningsComplete) return null;

  const { innings, over_number: over } = lastBall;
  const actualRuns = ballsSoFar
    .filter((ball) => ball.innings === innings && ball.over_number === over)
    .reduce((sum, ball) => sum + ball.runs + ball.extras, 0);

  return { innings, over, actualRuns, actualBucket: getBucketForRuns(actualRuns) };
}

/**
 * Saves a guess for the game being played now. Returns undefined if the over is closed,
 * because it has started, is finished, or belongs to an earlier innings. A second guess
 * for the same over fails with a duplicate error from Postgres (see isDuplicateRow).
 *
 * The check and the insert are one SQL statement on purpose. With "look first, save
 * later", a ball could be bowled in between, and the fan would get in a guess after
 * seeing it. One statement works on a single snapshot of the database: if it cannot see a
 * ball of this over, that ball had not been announced to anybody yet.
 */
export async function savePrediction(
  matchId: string,
  userId: string,
  { innings, over, bucket }: Prediction,
): Promise<Prediction | undefined> {
  const { rows } = await pool.query<Prediction>(
    `INSERT INTO predictions (match_id, first_seq, user_id, innings, over_number, bucket)
     SELECT m.id, m.first_seq, $2::uuid, $3::int, $4::int, $5::text
     FROM matches m
     WHERE m.id = $1
       AND m.current_innings <= $3::int
       AND NOT EXISTS (
         SELECT 1 FROM balls b
         WHERE b.match_id = m.id
           AND b.seq >= m.first_seq
           AND b.innings = $3::int
           AND b.over_number >= $4::int
       )
     RETURNING innings, over_number AS over, bucket`,
    [matchId, userId, innings, over, bucket],
  );
  return rows[0];
}

/** One fan's latest guesses, newest first. */
export async function loadPastPredictions(
  matchId: string,
  userId: string,
): Promise<PastPrediction[]> {
  const { rows } = await pool.query<PastPrediction>(
    `SELECT p.innings,
            p.over_number AS over,
            p.bucket,
            p.scored AS "isScored",
            p.points_awarded AS points,
            p.first_seq = m.first_seq AS "isCurrentGame"
     FROM predictions p
     JOIN matches m ON m.id = p.match_id
     WHERE p.match_id = $1 AND p.user_id = $2
     ORDER BY p.id DESC
     LIMIT $3`,
    [matchId, userId, HISTORY_SIZE],
  );
  return rows;
}

/**
 * Awards points to everyone who guessed this over. ballCommit.ts passes the client of the
 * transaction that stores the last ball. Only rows with scored = false are touched, so
 * even if this ran twice for one over, nobody would be paid twice.
 */
export async function scoreOver(
  client: PoolClient,
  matchId: string,
  firstSeq: number,
  { innings, over, actualBucket }: FinishedOver,
): Promise<void> {
  // There are only three possible guesses, so we work out their points here and let one
  // UPDATE apply them to all fans. Going through the fans one by one would mean a query
  // per fan while the match is locked.
  // unnest() turns the two lists into a small table: bucket | points.
  await client.query(
    `UPDATE predictions p
     SET scored = true, points_awarded = award.points
     FROM unnest($5::text[], $6::int[]) AS award (bucket, points)
     WHERE p.match_id = $1
       AND p.first_seq = $2
       AND p.innings = $3
       AND p.over_number = $4
       AND p.scored = false
       AND p.bucket = award.bucket`,
    [
      matchId,
      firstSeq,
      innings,
      over,
      BUCKETS,
      BUCKETS.map((guess) => getPoints(guess, actualBucket)),
    ],
  );
}

/**
 * The best fans of a match, best first. `points` counts every game played under this
 * match id and decides the rank; `gamePoints` is the share from the game being played now.
 *
 * With equal points, more exact hits wins, then fewer guesses needed. Only scored guesses
 * count as "needed", otherwise a fan would drop a place just by joining the next over.
 * Fans still tied after that share a rank.
 */
export async function loadLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  // COUNT and SUM return bigint, which the driver hands over as text because it could be
  // too large for a JavaScript number. ::int makes them plain numbers.
  const { rows } = await pool.query<LeaderboardEntry>(
    `WITH totals AS (
       SELECT p.user_id,
              SUM(p.points_awarded)::int AS points,
              COALESCE(SUM(p.points_awarded) FILTER (WHERE p.first_seq = m.first_seq), 0)::int
                AS game_points,
              COUNT(*) FILTER (WHERE p.points_awarded = $2)::int AS exact_hits,
              COUNT(*) FILTER (WHERE p.scored)::int AS predictions
       FROM predictions p
       JOIN matches m ON m.id = p.match_id
       WHERE p.match_id = $1
       GROUP BY p.user_id
     )
     SELECT RANK() OVER (ORDER BY t.points DESC, t.exact_hits DESC, t.predictions ASC)::int
              AS rank,
            u.id AS "userId",
            u.name,
            t.points,
            t.game_points AS "gamePoints",
            t.exact_hits AS "exactHits",
            t.predictions
     FROM totals t
     JOIN users u ON u.id = t.user_id
     ORDER BY rank, u.name, u.id
     LIMIT $3`,
    [matchId, EXACT_POINTS, LEADERBOARD_SIZE],
  );
  return rows;
}
