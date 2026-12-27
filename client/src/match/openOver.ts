// Works out which over a fan can predict right now. App.tsx asks for every new score, and
// PredictView.tsx shows the question.
// Critical rule: this is only for the screen. The server has the final word and refuses a guess that
// arrives a moment too late (server/src/cricket/predictions.ts).
import type { Ball, Scorecard } from '../api/types';

const BALLS_PER_OVER = 6;

export interface OpenOver {
  innings: number;
  over: number;
  // Legal balls left until this over begins and the prediction closes. 0 means the next ball.
  closesInBalls: number;
}

/**
 * The next over that has not started, or null when there is none.
 *
 * An over is closed by its first ball, even a wide. So if a ball of the current over has been
 * bowled, the next over is the open one. Between two overs, the current one is still open.
 * After the last over of the first innings, that is over 1 of the second. After the last over
 * of the game there is nothing to predict until the next game is under way.
 */
export function findOpenOver(
  scorecard: Scorecard,
  lastBall: Ball | undefined,
  oversLimit: number,
): OpenOver | null {
  const { currentInnings, currentOverNumber, legalBalls, isInningsComplete } = scorecard;
  const secondInningsStart = { innings: 2, over: 1 };

  if (isInningsComplete) {
    return currentInnings === 1 ? { ...secondInningsStart, closesInBalls: 0 } : null;
  }

  const hasOverStarted =
    lastBall?.innings === currentInnings && lastBall.over_number === currentOverNumber;
  if (!hasOverStarted) {
    return { innings: currentInnings, over: currentOverNumber, closesInBalls: 0 };
  }

  const closesInBalls = BALLS_PER_OVER - (legalBalls % BALLS_PER_OVER);
  if (currentOverNumber < oversLimit) {
    return { innings: currentInnings, over: currentOverNumber + 1, closesInBalls };
  }
  return currentInnings === 1 ? { ...secondInningsStart, closesInBalls } : null;
}
