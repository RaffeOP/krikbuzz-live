// Checks the scoreboard arithmetic on small hand-made innings, where the right answer can
// be worked out on paper. No database or network involved.
import { describe, expect, it } from 'vitest';

import type { BallRow } from '../src/cricket/matchStore.js';
import { computeScorecard } from '../src/cricket/scorecard.js';
import { makeBalls } from './makeBalls.js';

const OVERS_LIMIT = 10;

const dots = (count: number): Partial<BallRow>[] => Array.from({ length: count }, () => ({}));
const wide = { extras: 1, extra_type: 'wide' } as const;
const noBall = { extras: 1, extra_type: 'no_ball' } as const;

const scoreOf = (...balls: Partial<BallRow>[]) =>
  computeScorecard(makeBalls(...balls), 1, OVERS_LIMIT);

describe('overs and run rate', () => {
  it('starts at 0/0 with a run rate of 0', () => {
    expect(scoreOf()).toMatchObject({
      runs: 0,
      wickets: 0,
      overs: '0.0',
      runRate: 0,
      currentOverNumber: 1,
      striker: null,
      currentBowler: null,
      isInningsComplete: false,
    });
  });

  it.each([
    [5, '0.5', 1],
    [6, '1.0', 2],
    [7, '1.1', 2],
    [12, '2.0', 3],
  ])('shows %i legal balls as %s overs, in over %i', (count, overs, currentOverNumber) => {
    expect(scoreOf(...dots(count))).toMatchObject({ overs, currentOverNumber });
  });

  it('adds the run for a wide without moving the over forward', () => {
    expect(scoreOf(...dots(5), wide)).toMatchObject({ runs: 1, legalBalls: 5, overs: '0.5' });
  });

  it('adds bat runs and penalty for a no-ball without moving the over forward', () => {
    expect(scoreOf(...dots(5), { ...noBall, runs: 4 })).toMatchObject({
      runs: 5,
      legalBalls: 5,
      overs: '0.5',
    });
  });

  it('completes the over with the sixth legal ball, however many extras came before', () => {
    expect(scoreOf(wide, ...dots(3), noBall, wide, ...dots(3)).overs).toBe('1.0');
  });

  it('counts byes as legal balls', () => {
    expect(scoreOf({ extras: 4, extra_type: 'bye' })).toMatchObject({ runs: 4, overs: '0.1' });
  });

  it('divides runs by real overs, so 10 runs in 1.3 overs is 6.67 and not 7.69', () => {
    const score = scoreOf({ runs: 6 }, { runs: 4 }, ...dots(7));

    expect(score.overs).toBe('1.3');
    expect(score.runRate).toBe(6.67);
  });

  it('keeps the run rate at 0 while no legal ball has been bowled', () => {
    expect(scoreOf(wide)).toMatchObject({ runs: 1, runRate: 0 });
  });
});

describe('batting card', () => {
  it('counts a no-ball as a ball faced but not a wide', () => {
    const [asha] = scoreOf({ runs: 4 }, wide, { ...noBall, runs: 6 }).battingCard;

    expect(asha).toEqual({
      name: 'Asha',
      runs: 10,
      ballsFaced: 2,
      fours: 1,
      sixes: 1,
      isOut: false,
      wicketType: null,
      strikeRate: 500,
    });
  });

  it('lists the batter at the other end before they have faced a ball', () => {
    expect(scoreOf({}).battingCard.map((line) => line.name)).toEqual(['Asha', 'Bela']);
  });

  it('marks a dismissed batter as out', () => {
    const score = scoreOf({ wicket: true, wicket_type: 'caught' });

    expect(score.wickets).toBe(1);
    expect(score.battingCard[0]).toMatchObject({ isOut: true, wicketType: 'caught' });
  });
});

describe('bowling card', () => {
  it('charges wides and no-balls to the bowler but not byes', () => {
    const score = scoreOf(
      ...dots(5),
      wide,
      { ...noBall, runs: 4 },
      { extras: 4, extra_type: 'bye' },
    );

    expect(score.runs).toBe(10);
    expect(score.bowlingCard).toEqual([
      { name: 'Devi', overs: '1.0', runsConceded: 6, wickets: 0, economy: 6 },
    ]);
  });

  it('does not credit the bowler with a run out', () => {
    const score = scoreOf(
      { wicket: true, wicket_type: 'run_out' },
      { batsman: 'Chitra', wicket: true, wicket_type: 'bowled' },
    );

    expect(score.wickets).toBe(2);
    expect(score.bowlingCard[0]?.wickets).toBe(1);
  });
});

describe('who is on strike', () => {
  it.each<[string, Partial<BallRow>[], string | null, string | null]>([
    ['stays after a dot', [{}], 'Asha', 'Bela'],
    ['changes after a single', [{ runs: 1 }], 'Bela', 'Asha'],
    ['stays after a four', [{ runs: 4 }], 'Asha', 'Bela'],
    ['stays after a plain wide, because nobody ran', [wide], 'Asha', 'Bela'],
    ['changes when they run one more on a wide', [{ ...wide, extras: 2 }], 'Bela', 'Asha'],
    ['changes after one leg bye', [{ extras: 1, extra_type: 'leg_bye' }], 'Bela', 'Asha'],
    ['changes at the end of an over', dots(6), 'Bela', 'Asha'],
    ['stays with a single off the last ball', [...dots(5), { runs: 1 }], 'Asha', 'Bela'],
    ['waits for a new batter after a wicket', [{ wicket: true }], null, 'Bela'],
    ['goes to the partner if the over ends too', [...dots(5), { wicket: true }], 'Bela', null],
  ])('%s', (_label, balls, striker, nonStriker) => {
    expect(scoreOf(...balls)).toMatchObject({ striker, nonStriker });
  });
});

describe('innings', () => {
  it('keeps the two innings apart and shows both totals', () => {
    const balls = makeBalls({ runs: 6 }, { runs: 2 }, { innings: 2, runs: 4, batsman: 'Zara' });

    const score = computeScorecard(balls, 2, OVERS_LIMIT);

    expect(score).toMatchObject({ currentInnings: 2, runs: 4, overs: '0.1', target: 9 });
    expect(score.inningsScores).toEqual([
      { innings: 1, runs: 8, wickets: 0, legalBalls: 2, overs: '0.2' },
      { innings: 2, runs: 4, wickets: 0, legalBalls: 1, overs: '0.1' },
    ]);
    expect(score.battingCard.map((line) => line.name)).not.toContain('Asha');
  });

  it('is complete after all overs, without announcing an extra one', () => {
    expect(computeScorecard(makeBalls(...dots(12)), 1, 2)).toMatchObject({
      overs: '2.0',
      isInningsComplete: true,
      currentOverNumber: 2,
    });
  });

  it('is complete at ten wickets', () => {
    const nineDown = Array.from({ length: 9 }, () => ({ wicket: true }));

    expect(scoreOf(...nineDown).isInningsComplete).toBe(false);
    expect(scoreOf(...nineDown, { wicket: true }).isInningsComplete).toBe(true);
  });

  it('ends the chase only when the target is passed, not when scores are level', () => {
    const level = [{ runs: 4 }, { innings: 2, runs: 4 }];

    expect(computeScorecard(makeBalls(...level), 2, OVERS_LIMIT).isInningsComplete).toBe(false);
    expect(
      computeScorecard(makeBalls(...level, { innings: 2, runs: 1 }), 2, OVERS_LIMIT)
        .isInningsComplete,
    ).toBe(true);
  });

  it('keeps only the last 12 balls as recent balls', () => {
    const { recentBalls } = scoreOf(...dots(15));

    expect(recentBalls.map((ball) => ball.seq)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });
});
