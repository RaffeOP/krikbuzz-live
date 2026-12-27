// Reads matches and balls from Postgres.
// The REST routes, the WebSocket hub and ballCommit.ts all read through this file,
// so they agree on which balls exist and what a ball looks like.
// Critical rule: balls always come back ordered by seq. Everything that adds up a
// score or replays missed balls depends on that order.
//
// Field names match the database columns (is_legal, over_number...). A ball keeps
// one shape all the way from the table to the fan's phone, with no renaming step
// where a field could get lost.
import type { ClientBase, Pool } from 'pg';

import { pool } from '../db/pool.js';
import type { InningsSummary } from '../realtime/events.js';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';

export interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: string;
  current_innings: number;
  overs_limit: number;
  first_seq: number;
  latest_innings_summary: InningsSummary | null;
}

export interface BallRow {
  seq: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  is_legal: boolean;
  // Runs off the bat. Wides, no-ball penalties and byes are in `extras` instead,
  // so the total for a ball is always runs + extras.
  runs: number;
  extras: number;
  extra_type: ExtraType | null;
  wicket: boolean;
  wicket_type: WicketType | null;
  batsman: string;
  non_striker: string | null;
  bowler: string;
  commentary: string | null;
}

export const MATCH_COLUMNS =
  'id, title, team_a, team_b, status, current_innings, overs_limit, first_seq, latest_innings_summary';

export const BALL_COLUMNS = `seq, innings, over_number, ball_in_over, is_legal, runs, extras,
  extra_type, wicket, wicket_type, batsman, non_striker, bowler, commentary`;

/** All matches, oldest first. At the moment that is only the demo. */
export async function listMatches(): Promise<MatchRow[]> {
  const { rows } = await pool.query<MatchRow>(
    `SELECT ${MATCH_COLUMNS} FROM matches ORDER BY created_at, id`,
  );
  return rows;
}

/** Returns undefined when there is no match with this id. */
export async function findMatch(matchId: string): Promise<MatchRow | undefined> {
  const { rows } = await pool.query<MatchRow>(
    `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = $1`,
    [matchId],
  );
  return rows[0];
}

/**
 * Every ball after `since`, oldest first.
 *
 * `since = 0` means "I have seen nothing", which is a fan who just opened the app.
 * They get the game being played now from its first ball, not the end of the
 * previous one. Any other value is a fan catching up, and they get every ball after
 * that seq, even if a new game started while they were away.
 */
export async function loadBallsSince(matchId: string, since: number): Promise<BallRow[]> {
  const { rows } = await pool.query<BallRow>(
    `SELECT ${BALL_COLUMNS}
     FROM balls
     WHERE match_id = $1
       AND seq > $2
       AND ($2 > 0 OR seq >= (SELECT first_seq FROM matches WHERE id = $1))
     ORDER BY seq ASC`,
    [matchId, since],
  );
  return rows;
}

/**
 * Every ball of the game being played now. ballCommit.ts passes its transaction
 * client as `db`, so it reads the balls while it holds the lock on the match.
 */
export async function loadCurrentGame(
  db: Pool | ClientBase,
  match: MatchRow,
): Promise<BallRow[]> {
  const { rows } = await db.query<BallRow>(
    `SELECT ${BALL_COLUMNS} FROM balls WHERE match_id = $1 AND seq >= $2 ORDER BY seq ASC`,
    [match.id, match.first_seq],
  );
  return rows;
}

/**
 * Every ball we still have, split into games: the previous one (if any), then the
 * current one. The replay needs whole games because the score at a missed ball
 * depends on all the balls before it. One query does the split, so a game that
 * starts at this very moment cannot leave us with half of each.
 */
export async function loadStoredGames(matchId: string): Promise<BallRow[][]> {
  const { rows } = await pool.query<BallRow & { is_current_game: boolean }>(
    `SELECT ${BALL_COLUMNS},
            seq >= (SELECT first_seq FROM matches WHERE id = $1) AS is_current_game
     FROM balls
     WHERE match_id = $1
     ORDER BY seq ASC`,
    [matchId],
  );

  const previousGame: BallRow[] = [];
  const currentGame: BallRow[] = [];
  for (const { is_current_game, ...ball } of rows) {
    (is_current_game ? currentGame : previousGame).push(ball);
  }
  return [previousGame, currentGame];
}
