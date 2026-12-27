// Checks the numbers behind the charts and the over tracker on small made-up games.
import { describe, expect, it } from 'vitest';

import type { Ball, Scorecard } from '../api/types';
import { isWrittenByAi } from './commentarySource';
import {
  getCurrentGame,
  getFinishedOvers,
  getOutcomes,
  getOversBowled,
  getOverTotals,
  getRunningTotal,
  getThisOver,
  hasWholeGame,
} from './gameStats';

/** Only what is special about each ball; the rest is a legal dot ball in over 1. */
const makeBalls = (...balls: Partial<Ball>[]): Ball[] =>
  balls.map((ball, index) => ({
    seq: index + 1,
    innings: 1,
    over_number: 1,
    ball_in_over: 1,
    is_legal: !ball.extra_type,
    runs: 0,
    extras: 0,
    extra_type: null,
    wicket: false,
    wicket_type: null,
    batsman: 'Asha Rao',
    non_striker: 'Bela Sen',
    bowler: 'Devi Nair',
    commentary: null,
    ...ball,
  }));

const wide = { extras: 1, extra_type: 'wide' } as const;

describe('getCurrentGame', () => {
  it('leaves out the match before', () => {
    const balls = makeBalls({ innings: 2 }, { innings: 2 }, { innings: 1 }, { innings: 1 }, { innings: 2 });
    expect(getCurrentGame(balls).map((ball) => ball.seq)).toEqual([3, 4, 5]);
  });

  it('returns everything when there is only one match', () => {
    expect(getCurrentGame(makeBalls({}, { innings: 2 }))).toHaveLength(2);
    expect(getCurrentGame([])).toEqual([]);
  });
});

describe('hasWholeGame', () => {
  const scorecard = {
    inningsScores: [
      { innings: 1, runs: 5, wickets: 0, legalBalls: 2, overs: '0.2' },
      { innings: 2, runs: 0, wickets: 0, legalBalls: 0, overs: '0.0' },
    ],
  } as Scorecard;

  it('is true only if runs and legal balls both match the score', () => {
    expect(hasWholeGame(makeBalls({ runs: 4 }, wide, {}), scorecard)).toBe(true);
    expect(hasWholeGame(makeBalls({ runs: 4 }, wide), scorecard)).toBe(false);
    expect(hasWholeGame(makeBalls({}, {}), scorecard)).toBe(false);
  });
});

describe('overs', () => {
  const balls = makeBalls(
    { runs: 4 },
    wide,
    { over_number: 2, wicket: true },
    { over_number: 2, runs: 6 },
    { innings: 2, runs: 1 },
  );

  it('adds up each over, extras included, and keeps the innings apart', () => {
    expect(getOverTotals(balls)).toEqual([
      { innings: 1, over: 1, runs: 5, wickets: 0, legalBalls: 1 },
      { innings: 1, over: 2, runs: 6, wickets: 1, legalBalls: 2 },
      { innings: 2, over: 1, runs: 1, wickets: 0, legalBalls: 1 },
    ]);
  });

  it('leaves out an over that is still going on, and only that one', () => {
    const over = (over_number: number, count: number) =>
      Array.from({ length: count }, () => ({ over_number, runs: 1 }));

    expect(getFinishedOvers(makeBalls(...over(1, 6), ...over(2, 5))).map(({ over }) => over)).toEqual([1]);
    expect(getFinishedOvers(makeBalls(...over(1, 6), ...over(2, 6))).map(({ over }) => over)).toEqual([1, 2]);
    expect(getFinishedOvers([])).toEqual([]);
  });

  it('knows how long the innings has lasted, without counting wides', () => {
    const sixBalls = Array.from({ length: 6 }, () => ({ runs: 1 }));
    const threeMore = Array.from({ length: 3 }, () => ({ over_number: 2 }));
    const wideInOver2 = { ...wide, over_number: 2 };

    expect(getOversBowled(getOverTotals(makeBalls(...sixBalls, ...threeMore, wideInOver2)))).toBe(1.5);
  });

  it('turns them into a running total that starts at 0', () => {
    expect(getRunningTotal(getOverTotals(balls).slice(0, 2))).toEqual([0, 5, 11]);
  });

  it('counts the legal balls left in this over, so a wide does not use one up', () => {
    const over = getThisOver(makeBalls({ runs: 2 }, { over_number: 2 }, { ...wide, over_number: 2 }));
    expect(over).toMatchObject({ runs: 1, ballsLeft: 5 });
    expect(over.balls).toHaveLength(2);
  });
});

it('counts every ball in exactly one outcome', () => {
  const balls = makeBalls({}, { runs: 1 }, wide, { runs: 4 }, { runs: 6 }, { wicket: true, runs: 1 });
  expect(getOutcomes(balls)).toEqual({ dots: 1, runs: 2, boundaries: 2, wickets: 1 });
});

describe('isWrittenByAi', () => {
  it.each([
    'OUT! Asha Rao is caught off the bowling of Devi Nair.',
    'OUT! Devi Nair traps Asha Rao lbw.',
    'OUT! Asha Rao is run out.',
    'OUT! Asha Rao is stumped off Devi Nair.',
    'OUT! Devi Nair bowls Asha Rao.',
    'Wide from Devi Nair, 1 extra to the total.',
    'No-ball from Devi Nair, and Asha Rao takes 4 runs off the bat.',
    '1 leg bye off Devi Nair.',
    '2 byes off Devi Nair.',
    'SIX! Asha Rao launches Devi Nair.',
    'SIX! Asha Rao takes on Devi Nair.',
    'FOUR! Asha Rao finds the rope off Devi Nair.',
    'FOUR to Asha Rao off Devi Nair.',
    'Devi Nair to Asha Rao, no run.',
    'Dot ball from Devi Nair to Asha Rao.',
    'Asha Rao takes 1 run off Devi Nair.',
    '2 runs to Asha Rao.',
  ])('knows the template "%s"', (line) => {
    expect(isWrittenByAi(line)).toBe(false);
  });

  it.each([
    'Devi Nair bowls to Asha Rao, and they quickly run 1.',
    'Devi Nair delivers the final ball of the over, and no run is scored.',
  ])('marks "%s" as AI', (line) => {
    expect(isWrittenByAi(line)).toBe(true);
  });
});
