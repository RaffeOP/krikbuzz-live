// Tells everyone about a ball that was just stored: the ball itself, then the commentary, the
// innings summary, wicket alerts and the new leaderboard.
// ballCommit.ts calls announce() for every ball, after its transaction has been saved.
// Critical rule: the ball goes out first and waits for nothing. Everything slow, like the AI
// or a push service, runs in the background and follows in a message of its own.
import { addCommentary } from '../ai/commentary.js';
import { summariseInnings } from '../ai/inningsSummary.js';
import { runInBackground } from '../lib/background.js';
import { sendWicketAlerts } from '../push/wicketAlerts.js';
import type { BallEvent } from '../realtime/events.js';
import { matchBus } from '../realtime/redisBus.js';
import type { BallRow, MatchRow } from './matchStore.js';
import { type FinishedOver, loadLeaderboard } from './predictions.js';

export interface StoredBall {
  event: BallEvent;
  match: MatchRow;
  ballsSoFar: BallRow[];
  // Set only when this ball was the last of its over.
  finishedOver: FinishedOver | null;
}

/**
 * Tells the fans. Runs only after the transaction is saved: fans must never see a ball
 * that is later undone, and a server that spots a gap must be able to find it in Postgres.
 */
export async function announce(
  { event, match, ballsSoFar, finishedOver }: StoredBall,
  isRequested: boolean,
): Promise<void> {
  const matchId = match.id;
  const { ball, scorecard } = event;

  // The ball goes out first, so nobody waits for anything else to see the score.
  matchBus.publish(matchId, event);

  // These can take seconds, so they are started here but not waited for. Their results reach
  // the fans as separate messages.
  runInBackground(`Commentary for ball ${ball.seq}`, () =>
    addCommentary(matchId, ball, isRequested),
  );
  if (ball.wicket) {
    runInBackground(`Alerts for wicket ${ball.seq}`, () => sendWicketAlerts(ball, scorecard));
  }
  if (scorecard.isInningsComplete) {
    runInBackground(`Summary of innings ${ball.innings}`, () =>
      summariseInnings(match, ballsSoFar, ball.innings),
    );
  }

  if (!finishedOver) return;

  try {
    const leaderboard = await loadLeaderboard(matchId);
    matchBus.publish(matchId, { type: 'leaderboard_update', ...finishedOver, leaderboard });
  } catch (err) {
    // The points are already saved, so the next update or page load will show them. That
    // is no reason to report the ball itself as failed.
    console.error(`Could not announce the leaderboard for match ${matchId}:`, err);
  }
}
