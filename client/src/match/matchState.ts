// Everything the app knows about the match, and how each message from the server changes it.
// hooks/useMatchSocket.ts feeds it; the components only read it.
// Critical rule: these are pure functions. The same messages always lead to the same screen,
// no matter whether they came live or were replayed after a reconnect.
import type {
  Ball,
  ChatMessage,
  FinishedOver,
  InningsSummary,
  LeaderboardEntry,
  Match,
  MatchEvent,
  Scorecard,
} from '../api/types';

// Room for both innings of a 50-over match with extras, which the charts need. Older balls are
// dropped, because the demo match never ends and the page may stay open for hours.
const MAX_BALLS = 650;
const MAX_CHAT_MESSAGES = 100;

export interface MatchState {
  match: Match | null;
  // The newest ball we have. It is sent to the server when reconnecting.
  lastSeq: number;
  scorecard: Scorecard | null;
  // Oldest first, like the server sends them.
  balls: Ball[];
  summary: InningsSummary | null;
  finishedOver: FinishedOver | null;
  // Null until loaded, which is different from an empty list.
  leaderboard: LeaderboardEntry[] | null;
  chat: ChatMessage[] | null;
}

export const EMPTY_MATCH: MatchState = {
  match: null,
  lastSeq: 0,
  scorecard: null,
  balls: [],
  summary: null,
  finishedOver: null,
  leaderboard: null,
  chat: null,
};

export type MatchAction =
  | { type: 'events'; events: MatchEvent[] }
  | {
      type: 'loaded';
      match: Match | null;
      balls: Ball[];
      leaderboard: LeaderboardEntry[];
      chat: ChatMessage[];
    }
  | { type: 'restart' };

/** Adds messages we do not have yet. Our own message can arrive twice: as reply and live. */
function mergeChat(known: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const knownIds = new Set(known.map((message) => message.id));
  const added = incoming.filter((message) => !knownIds.has(message.id));
  if (added.length === 0) return known;
  return [...known, ...added]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(-MAX_CHAT_MESSAGES);
}

/**
 * Fills in the balls from before the page was opened. The loaded copy wins, because it can have
 * commentary that we missed while offline. Balls that are newer than our lastSeq are left out:
 * the live connection is about to deliver them, together with the score that belongs to them.
 */
function mergeBalls(known: Ball[], loaded: Ball[], lastSeq: number): Ball[] {
  const bySeq = new Map(known.map((ball) => [ball.seq, ball]));
  for (const ball of loaded) if (ball.seq <= lastSeq) bySeq.set(ball.seq, ball);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-MAX_BALLS);
}

function applyEvent(state: MatchState, event: MatchEvent): MatchState {
  switch (event.type) {
    case 'ball':
      // After a reconnect the same ball could reach us twice. The first one counts.
      if (event.seq <= state.lastSeq) return state;
      return {
        ...state,
        lastSeq: event.seq,
        scorecard: event.scorecard,
        // The seq always goes up by one. If numbers are missing, we were away for longer than
        // the server keeps balls. Our old ones then belong to a match from long ago, and adding
        // to them would mix two matches in one feed.
        balls:
          event.seq === state.lastSeq + 1
            ? [...state.balls, event.ball].slice(-MAX_BALLS)
            : [event.ball],
      };
    case 'commentary':
      // The line arrives about a second after its ball and is added to it.
      return {
        ...state,
        balls: state.balls.map((ball) =>
          ball.seq === event.seq ? { ...ball, commentary: event.commentary } : ball,
        ),
      };
    case 'innings_summary': {
      const { innings, battingTeam, highlights } = event;
      return { ...state, summary: { innings, battingTeam, highlights } };
    }
    case 'leaderboard_update': {
      const { innings, over, actualRuns, actualBucket, leaderboard } = event;
      return { ...state, leaderboard, finishedOver: { innings, over, actualRuns, actualBucket } };
    }
    case 'chat':
      return { ...state, chat: mergeChat(state.chat ?? [], [event.message]) };
  }
}

/**
 * Takes the current state and one action, and returns the next state. "events" are messages from
 * the WebSocket, "loaded" is the answer of the REST API, and "restart" throws away a match that no
 * longer exists on the server.
 */
export function matchReducer(state: MatchState, action: MatchAction): MatchState {
  switch (action.type) {
    case 'events':
      return action.events.reduce(applyEvent, state);
    case 'loaded':
      return {
        ...state,
        match: action.match ?? state.match,
        balls: mergeBalls(state.balls, action.balls, state.lastSeq),
        summary: action.match?.latest_innings_summary ?? state.summary,
        leaderboard: action.leaderboard,
        // A live message can get here before the history does, so the two are merged.
        chat: mergeChat(action.chat, state.chat ?? []),
      };
    case 'restart':
      return { ...EMPTY_MATCH, match: state.match, leaderboard: state.leaderboard, chat: state.chat };
  }
}
