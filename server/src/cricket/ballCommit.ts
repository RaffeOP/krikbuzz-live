// The only place that adds a ball to a match. The simulator and the admin route both
// come through here, so both follow the same rules.
// It works out where the ball belongs (which over, who is batting, who is bowling),
// stores it and awards prediction points if it ended an over. announce.ts then tells the fans.
// Critical rule: the match row stays locked from reading the score until the ball is
// saved. Two balls bowled at the same instant are handled one after the other, so they
// can never share a seq or both count as the last ball of an over.
import type { PoolClient } from 'pg';

import { inTransaction } from '../db/transaction.js';
import { type BallEvent, toBallEvent } from '../realtime/events.js';
import { announce, type StoredBall } from './announce.js';
import { getBattingOrder, getBowlerForOver } from './lineups.js';
import {
  BALL_COLUMNS,
  type BallRow,
  loadCurrentGame,
  MATCH_COLUMNS,
  type MatchRow,
} from './matchStore.js';
import { findFinishedOver, scoreOver } from './predictions.js';
import { BALLS_PER_OVER, computeScorecard, type Scorecard } from './scorecard.js';

// What happened on the ball. Everything else (over, ball number, players) follows from
// the state of the match. An admin may name the players; the simulator leaves them out.
export type BallInput = Pick<
  BallRow,
  'runs' | 'extras' | 'extra_type' | 'wicket' | 'wicket_type'
> & { batsman?: string | undefined; bowler?: string | undefined };

/** There is no match with this id. The route turns it into a 404. */
export class MatchNotFoundError extends Error {}
/** An admin named a batter who is out. The route turns it into a 409. */
export class BatterAlreadyOutError extends Error {}

// Where the next ball goes: the innings, the score before it, and the earlier balls of
// the same game.
interface NextBallPosition {
  innings: number;
  isNewGame: boolean;
  gameBalls: BallRow[];
  scoreBefore: Scorecard;
}

/**
 * FOR UPDATE makes any other transaction that wants this row wait here until ours is
 * finished. It is the queue that puts simultaneous balls one behind the other.
 */
async function lockMatch(client: PoolClient, matchId: string): Promise<MatchRow> {
  const { rows } = await client.query<MatchRow>(
    `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = $1 FOR UPDATE`,
    [matchId],
  );
  const match = rows[0];
  if (!match) throw new MatchNotFoundError(`Match "${matchId}" does not exist`);
  return match;
}

/** Moves on to the next innings, or to a new game, if the last ball ended the current one. */
function findNextPosition(match: MatchRow, gameBalls: BallRow[]): NextBallPosition {
  const innings = match.current_innings;
  const score = computeScorecard(gameBalls, innings, match.overs_limit);

  if (!score.isInningsComplete) {
    return { innings, isNewGame: false, gameBalls, scoreBefore: score };
  }
  if (innings === 1) {
    const scoreBefore = computeScorecard(gameBalls, 2, match.overs_limit);
    return { innings: 2, isNewGame: false, gameBalls, scoreBefore };
  }
  const scoreBefore = computeScorecard([], 1, match.overs_limit);
  return { innings: 1, isNewGame: true, gameBalls: [], scoreBefore };
}

function choosePlayers(match: MatchRow, position: NextBallPosition, input: BallInput) {
  const { innings, scoreBefore, gameBalls } = position;
  // team_a bats first, and the other side bowls.
  const [battingTeam, bowlingTeam] =
    innings === 1 ? [match.team_a, match.team_b] : [match.team_b, match.team_a];

  const outBatters = new Set(
    scoreBefore.battingCard.filter((line) => line.isOut).map((line) => line.name),
  );
  if (input.batsman && outBatters.has(input.batsman)) {
    throw new BatterAlreadyOutError(`${input.batsman} is already out`);
  }

  // The next player in the batting order who is not out and not already in the middle.
  const nextBatterIn = (partner: string | null): string => {
    const next = getBattingOrder(battingTeam).find(
      (name) => !outBatters.has(name) && name !== partner,
    );
    if (!next) throw new Error(`${battingTeam} has no batters left`);
    return next;
  };

  // The score knows who is in, unless a wicket just fell or the innings is starting.
  const batsman = input.batsman ?? scoreBefore.striker ?? nextBatterIn(scoreBefore.nonStriker);

  // If an admin puts the other batter on strike, the two have simply swapped ends.
  const partner =
    scoreBefore.nonStriker === batsman ? scoreBefore.striker : scoreBefore.nonStriker;
  const nonStriker = partner ?? nextBatterIn(batsman);

  // A bowler finishes the over they started. A new over goes to the next in the rota.
  const lastBall = gameBalls.at(-1);
  const isOverUnderway =
    lastBall?.innings === innings && lastBall.over_number === scoreBefore.currentOverNumber;
  const bowler =
    input.bowler ??
    (isOverUnderway
      ? lastBall.bowler
      : getBowlerForOver(bowlingTeam, scoreBefore.currentOverNumber));

  return { batsman, nonStriker, bowler };
}

async function insertBall(
  client: PoolClient,
  match: MatchRow,
  position: NextBallPosition,
  input: BallInput,
): Promise<BallRow> {
  const { innings, scoreBefore } = position;
  const { batsman, nonStriker, bowler } = choosePlayers(match, position, input);
  const isLegal = input.extra_type !== 'wide' && input.extra_type !== 'no_ball';

  // Counting on from the highest seq is only safe because we hold the match lock:
  // nobody else can insert between reading MAX(seq) and using it.
  // ball_in_over is the ball being attempted, so a wide and the ball bowled again in its
  // place carry the same number, just as commentators count them.
  const { rows } = await client.query<BallRow>(
    `INSERT INTO balls (match_id, seq, innings, over_number, ball_in_over, is_legal, runs,
                        extras, extra_type, wicket, wicket_type, batsman, non_striker, bowler)
     VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM balls WHERE match_id = $1),
             $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING ${BALL_COLUMNS}`,
    [
      match.id,
      innings,
      scoreBefore.currentOverNumber,
      (scoreBefore.legalBalls % BALLS_PER_OVER) + 1,
      isLegal,
      input.runs,
      input.extras,
      input.extra_type,
      input.wicket,
      input.wicket_type,
      batsman,
      nonStriker,
      bowler,
    ],
  );
  const ball = rows[0];
  if (!ball) throw new Error('Ball insert returned no row');
  return ball;
}

async function storeNextBall(
  client: PoolClient,
  match: MatchRow,
  input: BallInput,
): Promise<StoredBall> {
  const position = findNextPosition(match, await loadCurrentGame(client, match));
  const ball = await insertBall(client, match, position, input);

  if (position.isNewGame) {
    // seq carries on from the old game, so a fan who was offline during the switch can
    // still ask for "everything after 118" and get an unbroken run of balls. For the
    // same reason the game that just ended stays for one more round. Only the game
    // before it is deleted, so the table never holds more than two.
    await client.query('DELETE FROM balls WHERE match_id = $1 AND seq < $2', [
      match.id,
      match.first_seq,
    ]);
    await client.query('UPDATE matches SET current_innings = 1, first_seq = $2 WHERE id = $1', [
      match.id,
      ball.seq,
    ]);
  } else if (position.innings !== match.current_innings) {
    await client.query('UPDATE matches SET current_innings = $2 WHERE id = $1', [
      match.id,
      position.innings,
    ]);
  }

  const ballsSoFar = [...position.gameBalls, ball];
  const event = toBallEvent(ballsSoFar, match.overs_limit);

  // Points are awarded in the same transaction as the ball. Either both are saved or
  // neither is, so a crash at this moment cannot leave an over finished but unscored.
  const finishedOver = findFinishedOver(ballsSoFar, event.scorecard);
  if (finishedOver) {
    const firstSeq = position.isNewGame ? ball.seq : match.first_seq;
    await scoreOver(client, match.id, firstSeq, finishedOver);
  }

  return { event, match, ballsSoFar, finishedOver };
}

/**
 * Bowls one ball on request (this is what the admin route calls) and returns the message
 * that was sent to the fans. Throws MatchNotFoundError for an unknown match and
 * BatterAlreadyOutError if the named batter is out; in both cases nothing is stored.
 */
export async function commitBall(matchId: string, input: BallInput): Promise<BallEvent> {
  const stored = await inTransaction(async (client) =>
    storeNextBall(client, await lockMatch(client, matchId), input),
  );
  await announce(stored, true);
  return stored.event;
}

/**
 * Like commitBall, but does nothing and returns null if a ball was bowled less than
 * `minGapMs` ago. Every running server has its own simulator; this check keeps two
 * servers from bowling the demo at double speed. It runs while the match is locked, so
 * two servers cannot both decide that it is their turn.
 */
export async function commitBallIfDue(
  matchId: string,
  input: BallInput,
  minGapMs: number,
): Promise<BallEvent | null> {
  const stored = await inTransaction(async (client) => {
    const match = await lockMatch(client, matchId);

    // Postgres does the time comparison, so servers whose clocks disagree still agree on
    // this. clock_timestamp() is the real current time; now() would be the moment our
    // transaction began, before we waited for the lock.
    const { rows } = await client.query<{ is_too_soon: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM balls
         WHERE match_id = $1
           AND created_at > clock_timestamp() - $2 * interval '1 millisecond'
       ) AS is_too_soon`,
      [matchId, minGapMs],
    );
    if (rows[0]?.is_too_soon) return null;

    return storeNextBall(client, match, input);
  });

  if (!stored) return null;
  await announce(stored, false);
  return stored.event;
}
