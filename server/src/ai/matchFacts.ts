// Turns the stored balls of a game into a sheet of facts for the AI.
// askMatch.ts hands the whole sheet to Gemini with a fan's question, and inningsSummary.ts
// uses the part about one innings.
// Critical rule: all arithmetic happens here. Language models are unreliable at adding up,
// so totals, rates, the top scorer and the runs still needed are worked out in code, and the
// AI only has to find the right line.
import type { BallRow, MatchRow } from '../cricket/matchStore.js';
import {
  type BattingLine,
  BALLS_PER_OVER,
  type BowlingLine,
  computeScorecard,
} from '../cricket/scorecard.js';
import { plural } from '../lib/plural.js';

const RECENT_BALL_COUNT = 12;
const WICKETS_PER_INNINGS = 10;

interface FallenWicket {
  batsman: string;
  wicketType: string | null;
  bowler: string;
  score: string;
  overs: string;
}

interface OverTotal {
  over: number;
  bowler: string;
  runs: number;
  wickets: number;
}

export interface InningsFacts {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  isComplete: boolean;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  topScorer: BattingLine | null;
  topWicketTaker: BowlingLine | null;
  battingCard: BattingLine[];
  bowlingCard: BowlingLine[];
  fallOfWickets: FallenWicket[];
  overByOver: OverTotal[];
}

export type MatchFacts = ReturnType<typeof buildMatchFacts>;

/** Most runs wins. With equal runs, the batter who needed fewer balls is ahead. */
function findTopScorer(battingCard: BattingLine[]): BattingLine | null {
  const [best] = battingCard.toSorted((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced);
  return best ?? null;
}

/** Most wickets wins, then fewer runs conceded. Null while nobody has taken a wicket. */
function findTopWicketTaker(bowlingCard: BowlingLine[]): BowlingLine | null {
  const [best] = bowlingCard.toSorted(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
  );
  return best && best.wickets > 0 ? best : null;
}

function listFallenWickets(inningsBalls: BallRow[], innings: number, oversLimit: number) {
  return inningsBalls.flatMap((ball, index): FallenWicket[] => {
    if (!ball.wicket) return [];
    // The score as it stood when this wicket fell.
    const { runs, wickets, overs } = computeScorecard(
      inningsBalls.slice(0, index + 1),
      innings,
      oversLimit,
    );
    const { batsman, wicket_type: wicketType, bowler } = ball;
    return [{ batsman, wicketType, bowler, score: `${runs}/${wickets}`, overs }];
  });
}

function addUpOvers(inningsBalls: BallRow[]): OverTotal[] {
  const totals = new Map<number, OverTotal>();
  for (const ball of inningsBalls) {
    const total = totals.get(ball.over_number) ?? {
      over: ball.over_number,
      bowler: ball.bowler,
      runs: 0,
      wickets: 0,
    };
    total.runs += ball.runs + ball.extras;
    if (ball.wicket) total.wickets += 1;
    totals.set(ball.over_number, total);
  }
  return [...totals.values()];
}

/** Everything we know about one innings. `gameBalls` holds the balls of the whole game. */
export function buildInningsFacts(
  match: MatchRow,
  gameBalls: BallRow[],
  innings: number,
): InningsFacts {
  const score = computeScorecard(gameBalls, innings, match.overs_limit);
  const inningsBalls = gameBalls.filter((ball) => ball.innings === innings);
  const [battingTeam, bowlingTeam] =
    innings === 1 ? [match.team_a, match.team_b] : [match.team_b, match.team_a];

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs: score.runs,
    wickets: score.wickets,
    legalBalls: score.legalBalls,
    overs: score.overs,
    runRate: score.runRate,
    isComplete: score.isInningsComplete,
    target: score.target,
    runsNeeded: score.target === null ? null : Math.max(0, score.target - score.runs),
    ballsRemaining: match.overs_limit * BALLS_PER_OVER - score.legalBalls,
    topScorer: findTopScorer(score.battingCard),
    topWicketTaker: findTopWicketTaker(score.bowlingCard),
    battingCard: score.battingCard,
    bowlingCard: score.bowlingCard,
    fallOfWickets: listFallenWickets(inningsBalls, innings, match.overs_limit),
    overByOver: addUpOvers(inningsBalls),
  };
}

/** Null while the game is still going. */
function describeResult(
  first: InningsFacts | undefined,
  second: InningsFacts | undefined,
): string | null {
  if (!first || !second?.isComplete) return null;
  if (second.runs > first.runs) {
    return `${second.battingTeam} won by ${plural(WICKETS_PER_INNINGS - second.wickets, 'wicket')}`;
  }
  if (second.runs === first.runs) return 'The match ended in a tie';
  return `${first.battingTeam} won by ${plural(first.runs - second.runs, 'run')}`;
}

/** The full sheet for one game. An innings that has not started yet is left out. */
export function buildMatchFacts(match: MatchRow, gameBalls: BallRow[]) {
  const inningsSummaries = [1, 2]
    .filter((innings) => gameBalls.some((ball) => ball.innings === innings))
    .map((innings) => buildInningsFacts(match, gameBalls, innings));
  const [first, second] = inningsSummaries;

  return {
    match: {
      id: match.id,
      title: match.title,
      team_a: match.team_a,
      team_b: match.team_b,
      status: match.status,
      current_innings: gameBalls.at(-1)?.innings ?? 1,
      overs_limit: match.overs_limit,
      result: describeResult(first, second),
    },
    // The best of both innings together, because "who is the top scorer?" usually means the
    // whole match.
    topScorer: findTopScorer(inningsSummaries.flatMap((innings) => innings.battingCard)),
    topWicketTaker: findTopWicketTaker(inningsSummaries.flatMap((innings) => innings.bowlingCard)),
    inningsSummaries,
    recentBalls: gameBalls
      .slice(-RECENT_BALL_COUNT)
      .map(
        ({ seq, innings, over_number, ball_in_over, batsman, bowler, runs, extras, ...ball }) => ({
          seq,
          innings,
          over_number,
          ball_in_over,
          batsman,
          bowler,
          runs,
          extras,
          extra_type: ball.extra_type,
          wicket: ball.wicket,
          commentary: ball.commentary,
        }),
      ),
  };
}
