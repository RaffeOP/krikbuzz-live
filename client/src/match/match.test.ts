// Checks the logic behind the screen: how messages change the state, which over is open, and
// what is kept for offline use. No browser needed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Ball, ChatMessage, MatchEvent, Scorecard } from '../api/types';
import { getOverLabel } from './ballInfo';
import { EMPTY_MATCH, matchReducer } from './matchState';
import { findOpenOver } from './openOver';
import { loadSavedMatch, saveMatch } from './savedMatch';

const makeBall = (fields: Partial<Ball> = {}): Ball => ({
  seq: 1,
  innings: 1,
  over_number: 1,
  ball_in_over: 1,
  is_legal: true,
  runs: 0,
  extras: 0,
  extra_type: null,
  wicket: false,
  wicket_type: null,
  batsman: 'Asha',
  non_striker: 'Bela',
  bowler: 'Devi',
  commentary: null,
  ...fields,
});

const makeScorecard = (fields: Partial<Scorecard> = {}): Scorecard => ({
  currentInnings: 1,
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  overs: '0.0',
  runRate: 0,
  currentOverNumber: 1,
  isInningsComplete: false,
  target: null,
  inningsScores: [],
  battingCard: [],
  bowlingCard: [],
  striker: null,
  nonStriker: null,
  currentBowler: null,
  recentBalls: [],
  ...fields,
});

const ballEvent = (seq: number): MatchEvent => ({
  type: 'ball',
  seq,
  ball: makeBall({ seq }),
  scorecard: makeScorecard({ runs: seq }),
});
const receive = (...events: MatchEvent[]) => matchReducer(EMPTY_MATCH, { type: 'events', events });
const makeMessage = (id: string, minute: number): ChatMessage => ({
  id,
  user_id: 'u',
  user_name: 'Asha',
  text: id,
  created_at: `2026-12-27T10:0${minute}:00.000Z`,
});

describe('matchReducer', () => {
  it('ignores a ball it already has', () => {
    const state = receive(ballEvent(1), ballEvent(2), ballEvent(2), ballEvent(1), ballEvent(3));

    expect(state.balls.map((ball) => ball.seq)).toEqual([1, 2, 3]);
    expect(state).toMatchObject({ lastSeq: 3, scorecard: { runs: 3 } });
  });

  it('starts a new list if balls are missing in between', () => {
    const state = receive(ballEvent(1), ballEvent(2), ballEvent(300), ballEvent(301));

    expect(state.balls.map((ball) => ball.seq)).toEqual([300, 301]);
    expect(state.lastSeq).toBe(301);
  });

  it('adds commentary to its own ball, even if newer balls came first', () => {
    const line = { type: 'commentary', matchId: 'demo', seq: 1, commentary: 'Dot ball.' } as const;
    const state = receive(ballEvent(1), ballEvent(2), line);

    expect(state.balls.map((ball) => ball.commentary)).toEqual(['Dot ball.', null]);
  });

  it('does not grow forever', () => {
    const state = receive(...Array.from({ length: 700 }, (_, index) => ballEvent(index + 1)));

    expect(state.balls).toHaveLength(650);
    expect(state.balls.at(-1)?.seq).toBe(700);
  });

  it('merges the chat history with messages that arrived before it, without doubles', () => {
    const live = receive({ type: 'chat', message: makeMessage('third', 3) });
    const chat = [makeMessage('first', 1), makeMessage('third', 3)];
    const state = matchReducer(live, { type: 'loaded', match: null, balls: [], leaderboard: [], chat });

    expect(state.chat?.map((message) => message.id)).toEqual(['first', 'third']);
  });
});

describe('loading the balls from before the page was opened', () => {
  it('fills them in, keeps the order, and leaves newer ones to the live connection', () => {
    const live = receive(ballEvent(4), ballEvent(5));
    const balls = [1, 2, 3, 4, 5, 6].map((seq) => makeBall({ seq, commentary: `Line ${seq}` }));
    const state = matchReducer(live, {
      type: 'loaded', match: null, balls, leaderboard: [], chat: [],
    });

    expect(state.balls.map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(state.balls.at(-1)?.commentary).toBe('Line 5');
    expect(state).toMatchObject({ lastSeq: 5, scorecard: { runs: 5 } });
  });
});

describe('findOpenOver', () => {
  const lastBall = (innings: number, over_number: number) => makeBall({ innings, over_number });

  it.each([
    ['before the first ball', { legalBalls: 0 }, undefined, { innings: 1, over: 1, closesInBalls: 0 }],
    ['in the middle of over 3', { currentOverNumber: 3, legalBalls: 14 }, lastBall(1, 3), { innings: 1, over: 4, closesInBalls: 4 }],
    ['after a wide that opened over 3', { currentOverNumber: 3, legalBalls: 12 }, lastBall(1, 3), { innings: 1, over: 4, closesInBalls: 6 }],
    ['between over 2 and 3', { currentOverNumber: 3, legalBalls: 12 }, lastBall(1, 2), { innings: 1, over: 3, closesInBalls: 0 }],
    ['in the last over of innings 1', { currentOverNumber: 10, legalBalls: 58 }, lastBall(1, 10), { innings: 2, over: 1, closesInBalls: 2 }],
    ['in the innings break', { currentOverNumber: 10, legalBalls: 60, isInningsComplete: true }, lastBall(1, 10), { innings: 2, over: 1, closesInBalls: 0 }],
    ['in the last over of the match', { currentInnings: 2, currentOverNumber: 10, legalBalls: 58 }, lastBall(2, 10), null],
    ['when the match is over', { currentInnings: 2, currentOverNumber: 7, isInningsComplete: true }, lastBall(2, 7), null],
  ])('%s', (_label, scorecard, ball, expected) => {
    expect(findOpenOver(makeScorecard(scorecard), ball, 10)).toEqual(expected);
  });
});

describe('ball labels', () => {
  it('writes the 3rd ball of the 15th over as 14.3', () => {
    expect(getOverLabel(makeBall({ over_number: 15, ball_in_over: 3 }))).toBe('14.3');
  });
});

describe('saved match', () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('brings back the score, its seq and the last 20 balls', () => {
    saveMatch(receive(...Array.from({ length: 30 }, (_, index) => ballEvent(index + 1))));
    const saved = loadSavedMatch();

    expect(saved).toMatchObject({ lastSeq: 30, scorecard: { runs: 30 } });
    expect(saved.balls.map((ball) => ball.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 11));
  });

  it('starts empty when the saved entry is damaged', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storage.set('krikbuzz:saved-match', '{"version":1,');

    expect(loadSavedMatch()).toEqual(EMPTY_MATCH);
  });
});
