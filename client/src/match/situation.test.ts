// Checks the sentence under the score for every way a match can stand.
import { describe, expect, it } from 'vitest';

import type { Match, Scorecard } from '../api/types';
import { describeSituation } from './situation';

const match = { team_a: 'India XI', team_b: 'Australia XI', overs_limit: 10 } as Match;
const score = (fields: Partial<Scorecard>) =>
  ({ runs: 0, wickets: 0, legalBalls: 0, runRate: 0, target: null, isInningsComplete: false, ...fields }) as Scorecard;

describe('describeSituation', () => {
  it.each([
    [{ legalBalls: 3, runs: 9 }, 'The innings has just begun'],
    [{ legalBalls: 30, runs: 45, runRate: 9 }, 'Going at 9.0 an over, which makes 90 by the end'],
    [{ legalBalls: 60, runs: 81, isInningsComplete: true }, 'The chase is on next. The target is 82'],
    [{ target: 82, runs: 72, legalBalls: 44 }, '10 more to win from 16 balls, 3.8 an over'],
    [{ target: 82, runs: 81, legalBalls: 59 }, '1 more to win from 1 ball, 6.0 an over'],
    [{ target: 82, runs: 84, wickets: 9, isInningsComplete: true }, 'Australia XI won by 1 wicket'],
    [{ target: 82, runs: 81, legalBalls: 60, isInningsComplete: true }, 'The match is tied'],
    [{ target: 82, runs: 70, legalBalls: 60, isInningsComplete: true }, 'India XI won by 11 runs'],
  ])('%o', (fields, sentence) => {
    expect(describeSituation(score(fields), match)).toBe(sentence);
  });
});
