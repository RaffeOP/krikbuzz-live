// Checks the sheet of facts behind "Ask the match", the answers given without AI, and the
// check for invented numbers. Pure functions on a small hand-made game.
import { describe, expect, it } from 'vitest';

import { answerFromFacts, REFUSAL } from '../src/ai/fallbackAnswers.js';
import { findInventedNumbers } from '../src/ai/grounding.js';
import { buildMatchFacts } from '../src/ai/matchFacts.js';
import type { BallRow, MatchRow } from '../src/cricket/matchStore.js';
import { makeBalls } from './makeBalls.js';

const match: MatchRow = {
  id: 'test-907',
  title: 'India XI vs Australia XI',
  team_a: 'India XI',
  team_b: 'Australia XI',
  status: 'live',
  current_innings: 1,
  overs_limit: 1,
  first_seq: 1,
  latest_innings_summary: null,
};

const chase = { innings: 2, batsman: 'Zara Khan', non_striker: 'Yana Roy', bowler: 'Asha Rao' };
const firstInnings: Partial<BallRow>[] = [
  { batsman: 'Asha Rao', runs: 4 },
  { batsman: 'Asha Rao', runs: 6 },
  { batsman: 'Asha Rao', wicket: true, wicket_type: 'caught' },
  { batsman: 'Bela Sen', extras: 1, extra_type: 'wide' },
  { batsman: 'Bela Sen', runs: 2 },
  { batsman: 'Bela Sen' },
  { batsman: 'Bela Sen' },
];
// India XI make 13/1. Australia XI are 8/0 after 2 balls and need 6 more from 4.
const facts = buildMatchFacts(
  match,
  makeBalls(...firstInnings, { ...chase, runs: 6 }, { ...chase, runs: 2 }),
);

describe('buildMatchFacts', () => {
  it('works out everything a fan could ask for', () => {
    expect(facts.topScorer).toMatchObject({ name: 'Asha Rao', runs: 10, ballsFaced: 3 });
    expect(facts.topWicketTaker).toMatchObject({ name: 'Devi', wickets: 1 });
    expect(facts.inningsSummaries[0]).toMatchObject({
      battingTeam: 'India XI',
      runs: 13,
      wickets: 1,
      overs: '1.0',
      isComplete: true,
      fallOfWickets: [{ batsman: 'Asha Rao', wicketType: 'caught', score: '10/1', overs: '0.3' }],
      overByOver: [{ over: 1, runs: 13, wickets: 1 }],
    });
    expect(facts.inningsSummaries[1]).toMatchObject({
      target: 14,
      runsNeeded: 6,
      ballsRemaining: 4,
      topScorer: { name: 'Zara Khan', runs: 8 },
    });
    expect(facts.match.result).toBeNull();
  });

  it.each<[string, Partial<BallRow>[], string]>([
    ['a chase', [{ ...chase, runs: 6 }, { ...chase, runs: 6 }, { ...chase, runs: 4 }], 'Australia XI won by 10 wickets'],
    ['a defended total', Array.from({ length: 6 }, () => ({ ...chase, runs: 2 })), 'India XI won by 1 run'],
    ['level scores', [...Array.from({ length: 5 }, () => ({ ...chase, runs: 2 })), { ...chase, runs: 3 }], 'The match ended in a tie'],
  ])('names the result of %s', (_label, balls, result) => {
    expect(buildMatchFacts(match, makeBalls(...firstInnings, ...balls)).match.result).toBe(result);
  });
});

describe('answerFromFacts', () => {
  it.each([
    ['Who is the top scorer?', 'Asha Rao is the top scorer with 10 runs from 3 balls.'],
    ['who scored the most', 'Asha Rao is the top scorer with 10 runs from 3 balls.'],
    ['Who is the best bowler?', 'Devi is the top bowler with 1 wicket for 13 runs.'],
    ['How many runs has Zara scored?', 'Zara Khan has scored 8 runs from 2 balls and is not out.'],
    ['What is the run rate?', 'Australia XI are scoring at 24 runs per over.'],
    ['How many wickets have fallen?', 'Australia XI have lost 0 wickets.'],
    [
      'What is the score?',
      'India XI finished on 13/1 in 1.0 overs. Australia XI are 8/0 in 0.2 overs and need 6 more runs from 4 balls.',
    ],
  ])('answers "%s"', (question, answer) => {
    expect(answerFromFacts(question, facts)).toBe(answer);
  });

  it.each([
    'What is the weather like?',
    'Who won the toss?',
    'What will the final score be?',
    'How much are tickets?',
    'Which over was the most expensive?',
    'How old is Asha?',
    'Tell me a joke',
  ])('refuses "%s"', (question) => {
    expect(answerFromFacts(question, facts)).toBe(REFUSAL);
  });

  it('says so when no ball has been bowled', () => {
    expect(answerFromFacts('What is the score?', buildMatchFacts(match, []))).toMatch(/No ball/);
  });
});

describe('findInventedNumbers', () => {
  it.each([
    ['Asha Rao has 10 runs from 3 balls.', []],
    ['India XI made 13/1 at a run rate of 13.00.', []],
    ['Asha Rao has 87 runs.', [87]],
    // 907 is only in the match id, which is not a cricket fact.
    ['She has 907 career runs.', [907]],
  ])('checks "%s"', (text, invented) => {
    expect(findInventedNumbers(text, facts)).toEqual(invented);
  });
});
