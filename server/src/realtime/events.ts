// The messages a fan's WebSocket can receive. announce.ts and routes/chat.ts create them, and
// wsHub.ts sends them. These exact objects travel through Redis between servers and then to the
// browser as JSON.
// Critical rule: `type` and `seq` on a ball are part of the public API contract.
import type { BallRow } from '../cricket/matchStore.js';
import type { FinishedOver, LeaderboardEntry } from '../cricket/predictions.js';
import { computeScorecard, type Scorecard } from '../cricket/scorecard.js';

export interface BallEvent {
  type: 'ball';
  seq: number;
  ball: BallRow;
  // The scoreboard right after this ball, so the client never has to do cricket maths.
  scorecard: Scorecard;
}

// Sent after an over ends: what it produced, and the leaderboard with the new points.
export interface LeaderboardUpdateEvent extends FinishedOver {
  type: 'leaderboard_update';
  leaderboard: LeaderboardEntry[];
}

// One row of the chat_messages table.
export interface ChatMessage {
  id: string;
  user_id: string;
  user_name: string;
  text: string;
  // An ISO date by the time it reaches the browser as JSON.
  created_at: Date | string;
}

export interface ChatEvent {
  type: 'chat';
  message: ChatMessage;
}

// The line for a ball that was sent a moment ago. `seq` says which one.
export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
}

export interface InningsSummary {
  innings: number;
  battingTeam: string;
  highlights: string[];
}

export interface InningsSummaryEvent extends InningsSummary {
  type: 'innings_summary';
  matchId: string;
}

// Only balls have an order that must be kept. The hub passes the others on as they come.
export type MatchEvent =
  | BallEvent
  | CommentaryEvent
  | InningsSummaryEvent
  | LeaderboardUpdateEvent
  | ChatEvent;

/**
 * Builds the message for the last ball in `ballsSoFar`, which must hold every ball of
 * that game up to and including it. Live and replayed balls both go through here, so
 * a fan who reconnects receives the same message they would have received live.
 */
export function toBallEvent(ballsSoFar: BallRow[], oversLimit: number): BallEvent {
  const ball = ballsSoFar.at(-1);
  if (!ball) throw new Error('Cannot build a ball event without a ball');

  return {
    type: 'ball',
    seq: ball.seq,
    ball,
    scorecard: computeScorecard(ballsSoFar, ball.innings, oversLimit),
  };
}
