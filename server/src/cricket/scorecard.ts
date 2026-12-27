// Turns a list of stored balls into a scoreboard.
// ballCommit.ts calls it for every new ball and wsHub.ts for every replayed one, so a
// live fan and a returning fan always see the same numbers.
// Critical rule: this is pure arithmetic. No database, no clock, no saved totals: the
// same balls always give the same score, and the score cannot drift from the balls.
import type { BallRow, ExtraType, WicketType } from './matchStore.js';

export const BALLS_PER_OVER = 6;
const WICKETS_PER_INNINGS = 10;
const RECENT_BALL_COUNT = 12;

export interface InningsScore {
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
}

export interface BattingLine {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  wicketType: WicketType | null;
  strikeRate: number;
}

export interface BowlingLine {
  name: string;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface RecentBall {
  seq: number;
  runs: number;
  extras: number;
  extra_type: ExtraType | null;
  wicket: boolean;
}

export interface Scorecard {
  currentInnings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  currentOverNumber: number;
  isInningsComplete: boolean;
  target: number | null;
  inningsScores: InningsScore[];
  battingCard: BattingLine[];
  bowlingCard: BowlingLine[];
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
  recentBalls: RecentBall[];
}

function roundToTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

// Overs are not decimals: "3.4" means 3 full overs and 4 balls. After the 6th legal
// ball the count rolls over, so 5 balls is "0.5" and 6 balls is "1.0", never "0.6".
function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

// Used for both run rate and economy. Before the first legal ball there is nothing
// to divide by, so the rate is 0.
function runsPerOver(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : roundToTwo(runs / (legalBalls / BALLS_PER_OVER));
}

function addUpInnings(balls: BallRow[], innings: number): InningsScore {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    if (ball.innings !== innings) continue;
    // Wides and no-balls add their runs here like any other ball...
    runs += ball.runs + ball.extras;
    if (ball.wicket) wickets += 1;
    // ...but they must be bowled again, so only legal balls move the over forward.
    if (ball.is_legal) legalBalls += 1;
  }

  return { innings, runs, wickets, legalBalls, overs: formatOvers(legalBalls) };
}

function buildBattingCard(inningsBalls: BallRow[]): BattingLine[] {
  // A Map remembers the order in which names were added, which gives us the batting
  // order without storing it anywhere.
  const lines = new Map<string, BattingLine>();

  const lineFor = (name: string): BattingLine => {
    let line = lines.get(name);
    if (!line) {
      line = {
        name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        wicketType: null,
        strikeRate: 0,
      };
      lines.set(name, line);
    }
    return line;
  };

  for (const ball of inningsBalls) {
    const batter = lineFor(ball.batsman);
    // Someone waiting at the other end is batting too, even before facing a ball.
    if (ball.non_striker) lineFor(ball.non_striker);

    batter.runs += ball.runs;
    // A batter cannot be expected to hit a wide, so it is not a ball faced. A no-ball
    // can be hit, so it is.
    if (ball.extra_type !== 'wide') batter.ballsFaced += 1;
    if (ball.runs === 4) batter.fours += 1;
    if (ball.runs === 6) batter.sixes += 1;
    if (ball.wicket) {
      batter.isOut = true;
      batter.wicketType = ball.wicket_type;
    }
  }

  return [...lines.values()].map((line) => ({
    ...line,
    strikeRate: line.ballsFaced === 0 ? 0 : roundToTwo((line.runs / line.ballsFaced) * 100),
  }));
}

function buildBowlingCard(inningsBalls: BallRow[]): BowlingLine[] {
  const totals = new Map<string, { legalBalls: number; runsConceded: number; wickets: number }>();

  for (const ball of inningsBalls) {
    const bowler = totals.get(ball.bowler) ?? { legalBalls: 0, runsConceded: 0, wickets: 0 };

    // Wides and no-balls are the bowler's fault and count against them. Byes and
    // leg-byes are not, so only the team total includes those.
    const isBowlersExtra = ball.extra_type === 'wide' || ball.extra_type === 'no_ball';
    bowler.runsConceded += ball.runs + (isBowlersExtra ? ball.extras : 0);
    if (ball.is_legal) bowler.legalBalls += 1;
    // A run out is credited to the fielders, not the bowler.
    if (ball.wicket && ball.wicket_type !== 'run_out') bowler.wickets += 1;

    totals.set(ball.bowler, bowler);
  }

  return [...totals].map(([name, { legalBalls, runsConceded, wickets }]) => ({
    name,
    overs: formatOvers(legalBalls),
    runsConceded,
    wickets,
    economy: runsPerOver(runsConceded, legalBalls),
  }));
}

/**
 * Works out who faces the next ball from what happened on the last one. A null name
 * means a new batter is on the way in and has not been announced yet.
 */
function findBattersAtCrease(
  inningsBalls: BallRow[],
  legalBalls: number,
): { striker: string | null; nonStriker: string | null } {
  const lastBall = inningsBalls.at(-1);
  if (!lastBall) return { striker: null, nonStriker: null };

  // In this app the batter on strike is always the one who gets out.
  let striker = lastBall.wicket ? null : lastBall.batsman;
  let nonStriker = lastBall.non_striker;

  // Batters change ends when they run an odd number. The 1 run penalty for a wide or
  // a no-ball is awarded without running, so it is taken off first.
  const penalty = lastBall.is_legal ? 0 : 1;
  const runsRun = lastBall.runs + lastBall.extras - penalty;
  if (runsRun % 2 === 1) [striker, nonStriker] = [nonStriker, striker];

  // After an over the next one is bowled from the other end, which swaps who is
  // facing. A single off the last ball therefore keeps the same batter on strike.
  const isOverComplete = lastBall.is_legal && legalBalls % BALLS_PER_OVER === 0;
  if (isOverComplete) [striker, nonStriker] = [nonStriker, striker];

  return { striker, nonStriker };
}

/**
 * Builds the full scoreboard for one game.
 *
 * `balls` must be the balls of a single game in seq order; both innings can be in it.
 * `currentInnings` picks the innings shown in detail. `oversLimit` is the number of
 * overs each side gets. An empty list is fine and gives a 0/0 scoreboard.
 */
export function computeScorecard(
  balls: BallRow[],
  currentInnings: number,
  oversLimit: number,
): Scorecard {
  const firstInnings = addUpInnings(balls, 1);
  const secondInnings = addUpInnings(balls, 2);
  const current = currentInnings === 1 ? firstInnings : secondInnings;
  const inningsBalls = balls.filter((ball) => ball.innings === currentInnings);

  // The chasing side needs one more than the first side made, and stops batting the
  // moment they get there.
  const target = currentInnings === 1 ? null : firstInnings.runs + 1;
  const isInningsComplete =
    current.wickets >= WICKETS_PER_INNINGS ||
    current.legalBalls >= oversLimit * BALLS_PER_OVER ||
    (target !== null && current.runs >= target);

  return {
    currentInnings,
    runs: current.runs,
    wickets: current.wickets,
    legalBalls: current.legalBalls,
    overs: current.overs,
    runRate: runsPerOver(current.runs, current.legalBalls),
    // Overs are numbered from 1. After the 6th legal ball this already points at the
    // next over; the limit stops it announcing an 11th over in a 10-over innings.
    currentOverNumber: Math.min(
      Math.floor(current.legalBalls / BALLS_PER_OVER) + 1,
      oversLimit,
    ),
    isInningsComplete,
    target,
    inningsScores: [firstInnings, secondInnings],
    battingCard: buildBattingCard(inningsBalls),
    bowlingCard: buildBowlingCard(inningsBalls),
    ...findBattersAtCrease(inningsBalls, current.legalBalls),
    currentBowler: inningsBalls.at(-1)?.bowler ?? null,
    recentBalls: inningsBalls
      .slice(-RECENT_BALL_COUNT)
      .map(({ seq, runs, extras, extra_type, wicket }) => ({
        seq,
        runs,
        extras,
        extra_type,
        wicket,
      })),
  };
}
