// The shapes of everything the server sends. They mirror the types in server/src, mainly
// cricket/matchStore.ts, cricket/scorecard.ts and realtime/events.ts.
// Critical rule: names are copied exactly. Balls and chat messages are database rows and keep
// their snake_case names; everything the server calculates is camelCase.

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';
export type Bucket = '0-5' | '6-10' | '11+';

export interface Ball {
  seq: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  is_legal: boolean;
  runs: number;
  extras: number;
  extra_type: ExtraType | null;
  wicket: boolean;
  wicket_type: WicketType | null;
  batsman: string;
  non_striker: string | null;
  bowler: string;
  commentary: string | null;
}

export type RecentBall = Pick<Ball, 'seq' | 'runs' | 'extras' | 'extra_type' | 'wicket'>;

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

export interface InningsScore {
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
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

export interface InningsSummary {
  innings: number;
  battingTeam: string;
  highlights: string[];
}

export interface Match {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  overs_limit: number;
  latest_innings_summary: InningsSummary | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  gamePoints: number;
  exactHits: number;
  predictions: number;
}

export interface PastPrediction {
  innings: number;
  over: number;
  bucket: Bucket;
  isScored: boolean;
  points: number;
  isCurrentGame: boolean;
}

export interface FinishedOver {
  innings: number;
  over: number;
  actualRuns: number;
  actualBucket: Bucket;
}

export interface ChatMessage {
  id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface Session {
  token: string;
  user: User;
}

// Everything that can arrive over the WebSocket.
export type MatchEvent =
  | { type: 'ball'; seq: number; ball: Ball; scorecard: Scorecard }
  | { type: 'commentary'; matchId: string; seq: number; commentary: string }
  | ({ type: 'innings_summary'; matchId: string } & InningsSummary)
  | ({ type: 'leaderboard_update'; leaderboard: LeaderboardEntry[] } & FinishedOver)
  | { type: 'chat'; message: ChatMessage };
