// Works out what the charts, the over tracker and the feed dividers need from the balls:
// runs per over, the running total, and how the balls of an innings turned out.
// Critical rule: a chart must never be drawn from half a game. After a reload the app first
// has only the last 20 balls, so hasWholeGame() compares our balls with the official score.
import type { Ball, Scorecard } from '../api/types';

const BALLS_PER_OVER = 6;

export interface OverTotal {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  // 6 when the over is done. Wides and no-balls are not counted.
  legalBalls: number;
}

export interface Outcomes {
  dots: number;
  runs: number;
  boundaries: number;
  wickets: number;
}

/**
 * The balls of the match being played now. The list can also hold the end of the match before
 * it. Going backwards, that match begins where the innings jumps from 1 up to 2 again.
 */
export function getCurrentGame(balls: Ball[]): Ball[] {
  const lastBallBefore = balls.findLastIndex(
    (ball, index) => ball.innings > (balls[index + 1]?.innings ?? ball.innings),
  );
  return balls.slice(lastBallBefore + 1);
}

/** True if our balls add up to exactly the score the server reports, in both innings. */
export function hasWholeGame(game: Ball[], scorecard: Scorecard): boolean {
  return scorecard.inningsScores.every(({ innings, runs, legalBalls }) => {
    const ours = game.filter((ball) => ball.innings === innings);
    const ourRuns = ours.reduce((sum, ball) => sum + ball.runs + ball.extras, 0);
    return ourRuns === runs && ours.filter((ball) => ball.is_legal).length === legalBalls;
  });
}

/** Runs and wickets of every over, in the order they were bowled. */
export function getOverTotals(balls: Ball[]): OverTotal[] {
  const totals: OverTotal[] = [];
  for (const ball of balls) {
    let current = totals.at(-1);
    if (current?.innings !== ball.innings || current.over !== ball.over_number) {
      current = { innings: ball.innings, over: ball.over_number, runs: 0, wickets: 0, legalBalls: 0 };
      totals.push(current);
    }
    current.runs += ball.runs + ball.extras;
    if (ball.wicket) current.wickets += 1;
    if (ball.is_legal) current.legalBalls += 1;
  }
  return totals;
}

/** The overs that are done. The last one may still be going on, and its sum would be too low. */
export function getFinishedOvers(balls: Ball[]): OverTotal[] {
  const totals = getOverTotals(balls);
  return getThisOver(balls).ballsLeft > 0 ? totals.slice(0, -1) : totals;
}

/** How long an innings has lasted, in overs: 3.5 is three overs and three balls of the fourth. */
export function getOversBowled(overs: OverTotal[]): number {
  return overs.reduce((sum, { legalBalls }) => sum + legalBalls, 0) / BALLS_PER_OVER;
}

/** The total after each over, starting at 0: [0, 7, 15, 21...]. This is the "worm". */
export function getRunningTotal(overs: OverTotal[]): number[] {
  const totals = [0];
  for (const { runs } of overs) totals.push((totals.at(-1) ?? 0) + runs);
  return totals;
}

/** Every ball is counted once. A wicket comes before anything that was scored on it. */
export function getOutcomes(balls: Ball[]): Outcomes {
  const outcomes: Outcomes = { dots: 0, runs: 0, boundaries: 0, wickets: 0 };
  for (const ball of balls) {
    if (ball.wicket) outcomes.wickets += 1;
    else if (ball.runs === 4 || ball.runs === 6) outcomes.boundaries += 1;
    else if (ball.runs + ball.extras > 0) outcomes.runs += 1;
    else outcomes.dots += 1;
  }
  return outcomes;
}

/**
 * The over the last ball belongs to, and how many legal balls it still has. A finished over
 * stays until the next one begins, so its last ball can be seen as well.
 */
export function getThisOver(balls: Ball[]): { balls: Ball[]; runs: number; ballsLeft: number } {
  const last = balls.at(-1);
  const overBalls = balls
    // Wides and no-balls make an over longer than six, but never by this much.
    .slice(-4 * BALLS_PER_OVER)
    .filter((ball) => ball.innings === last?.innings && ball.over_number === last.over_number);
  return {
    balls: overBalls,
    runs: overBalls.reduce((sum, ball) => sum + ball.runs + ball.extras, 0),
    ballsLeft: BALLS_PER_OVER - overBalls.filter((ball) => ball.is_legal).length,
  };
}
