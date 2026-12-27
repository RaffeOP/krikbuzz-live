// Says in one sentence how the match stands, for example "31 more to win from 18 balls".
// Stage.tsx prints it under the score.
// Critical rule: every number in it is either from the server's scorecard or one simple calculation
// from it. Nothing is guessed, and there is no projection before the first full over.
import type { Match, Scorecard } from '../api/types';
import { getSides, plural } from './teams';

const BALLS_PER_OVER = 6;
const WICKETS_PER_INNINGS = 10;

function describeFirstInnings({ runs, legalBalls, runRate, isInningsComplete }: Scorecard, oversLimit: number): string {
  if (isInningsComplete) return `The chase is on next. The target is ${runs + 1}`;
  // After only a few balls a projection would jump wildly, so it waits for the first full over.
  if (legalBalls < BALLS_PER_OVER) return 'The innings has just begun';
  const projected = Math.round((runs / legalBalls) * oversLimit * BALLS_PER_OVER);
  return `Going at ${runRate.toFixed(1)} an over, which makes ${projected} by the end`;
}

function describeChase(scorecard: Scorecard, target: number, match: Match): string {
  const { runs, wickets, legalBalls, isInningsComplete } = scorecard;
  const [batting, bowling] = getSides(match.team_a, match.team_b, 2);
  if (runs >= target) return `${batting} won by ${plural(WICKETS_PER_INNINGS - wickets, 'wicket')}`;
  if (isInningsComplete) {
    return runs === target - 1 ? 'The match is tied' : `${bowling} won by ${plural(target - 1 - runs, 'run')}`;
  }
  const runsNeeded = target - runs;
  const ballsLeft = match.overs_limit * BALLS_PER_OVER - legalBalls;
  const rate = ((runsNeeded / ballsLeft) * BALLS_PER_OVER).toFixed(1);
  return `${runsNeeded} more to win from ${plural(ballsLeft, 'ball')}, ${rate} an over`;
}

/** The sentence for the innings being played: a projection in the first, the chase in the second. */
export function describeSituation(scorecard: Scorecard, match: Match): string {
  return scorecard.target === null
    ? describeFirstInnings(scorecard, match.overs_limit)
    : describeChase(scorecard, scorecard.target, match);
}
