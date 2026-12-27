// The live connection to the match. App.tsx calls it once and passes the result down.
//
// How a fan who loses the network misses nothing: we remember the seq of the last ball we
// received. When we connect again we send it along (?since=57), and the server first sends
// every ball after it, in order, and then goes on live.
// Critical rule: one connection at a time. Every way of losing it leads to dropConnection(),
// which closes the old socket completely before the next one is planned.
import { useEffect, useReducer, useRef, useState } from 'react';

import { request } from '../api/client';
import type { Ball, ChatMessage, LeaderboardEntry, Match, MatchEvent } from '../api/types';
import { type MatchState, matchReducer } from '../match/matchState';
import { loadSavedMatch, saveMatch } from '../match/savedMatch';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 30_000;

// A ball is bowled every 2.5 seconds. If nothing at all arrives for this long, the connection
// is dead, even if the phone has not noticed yet (this happens when switching from Wi-Fi to
// mobile data).
const SILENCE_LIMIT_MS = 12_000;

// Messages are collected for a moment and applied together. A replay of 100 balls then draws
// the page once, not 100 times. For a single live ball the delay cannot be noticed.
const FLUSH_DELAY_MS = 30;

// Balls that arrive right after connecting are a replay, not news.
const REPLAY_PERIOD_MS = 1000;

// The server never goes back in seq. If a ball is this far behind, the match was started over
// on a new database and our saved seq no longer means anything.
const RESTART_DISTANCE = 20;

const NO_TELEMETRY: Telemetry = {
  catchUp: null,
  connectionCount: 0,
  lastBallAt: null,
  ballGapMs: null,
};

// What this browser has seen of its own connection. TelemetryDialog.tsx shows it. Everything
// in here was measured on this page; nothing is estimated.
export interface Telemetry {
  // The last time we connected: the seq we asked from, and how many balls came back at once.
  catchUp: { since: number; ballCount: number } | null;
  connectionCount: number;
  lastBallAt: number | null;
  // Time between the last two live balls.
  ballGapMs: number | null;
}

export interface MatchConnection {
  state: MatchState;
  status: ConnectionStatus;
  telemetry: Telemetry;
  // The latest ball that was seen live. Replayed balls do not count, so nobody gets a
  // "WICKET!" for something that happened ten minutes ago.
  liveBall: Ball | null;
  // True if leaderboard and chat could not be loaded.
  hasLoadError: boolean;
  reload: () => void;
}

function getSocketUrl(matchId: string, since: number): string {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

/**
 * Waits longer after each failed attempt: 1, 2, 4 seconds and so on, up to 30. The random part
 * spreads fans out. Without it, everyone who lost the server at the same moment would also
 * come back at the same moment and could bring it down again.
 */
function getRetryDelay(failedAttempts: number): number {
  const delay = Math.min(FIRST_RETRY_MS * 2 ** failedAttempts, MAX_RETRY_MS);
  return delay / 2 + Math.random() * (delay / 2);
}

/**
 * Connects when the app opens, reconnects by itself until it closes, and returns the match as it
 * stands together with the state of the connection. `reload` fetches chat and leaderboard again.
 */
export function useMatchSocket(matchId: string): MatchConnection {
  // The third argument runs once: start with what was saved on this phone, if anything.
  const [state, dispatch] = useReducer(matchReducer, undefined, loadSavedMatch);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [liveBall, setLiveBall] = useState<Ball | null>(null);
  const [telemetry, setTelemetry] = useState(NO_TELEMETRY);
  const [hasLoadError, setHasLoadError] = useState(false);

  // A ref and not state: the socket handlers need the newest value at once, and a change must
  // not make the effect below run again and reconnect.
  const lastSeqRef = useRef(state.lastSeq);

  useEffect(() => saveMatch(state), [state]);

  /**
   * Fetches what the replay does not include: chat, leaderboard, match details, and the balls
   * from before our saved seq, which the charts need.
   */
  async function loadDetails(): Promise<void> {
    try {
      const [{ matches }, { balls }, { leaderboard }, { messages }] = await Promise.all([
        request<{ matches: Match[] }>('/matches'),
        request<{ balls: Ball[] }>(`/matches/${matchId}/balls?since=0`),
        request<{ leaderboard: LeaderboardEntry[] }>(`/matches/${matchId}/leaderboard`),
        request<{ messages: ChatMessage[] }>(`/matches/${matchId}/chat`),
      ]);
      const match = matches.find(({ id }) => id === matchId) ?? null;
      dispatch({ type: 'loaded', match, balls, leaderboard, chat: messages });
      setHasLoadError(false);
    } catch {
      // The panels show a "try again" button for this.
      setHasLoadError(true);
    }
  }

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retryTimer: number | undefined;
    let silenceTimer: number | undefined;
    let flushTimer: number | undefined;
    let failedAttempts = 0;
    let openedAt = 0;
    let waiting: MatchEvent[] = [];

    function flush(): void {
      flushTimer = undefined;
      const events = waiting;
      waiting = [];
      dispatch({ type: 'events', events });

      const newBalls = events.filter((event) => event.type === 'ball');
      const lastBall = newBalls.at(-1);
      if (!lastBall) return;
      const now = Date.now();
      if (now - openedAt > REPLAY_PERIOD_MS) {
        setLiveBall(lastBall.ball);
        setTelemetry((seen) => ({
          ...seen,
          lastBallAt: now,
          ballGapMs: seen.lastBallAt ? now - seen.lastBallAt : null,
        }));
      } else {
        setTelemetry(({ catchUp, ...seen }) => ({
          ...seen,
          catchUp: catchUp && { ...catchUp, ballCount: catchUp.ballCount + newBalls.length },
          // The next gap would span the time we were away, so counting starts over.
          lastBallAt: null,
        }));
      }
    }

    function handleMessage({ data }: MessageEvent<string>): void {
      const event = JSON.parse(data) as MatchEvent;
      // Only now do we know that the connection works, so only now is the waiting time reset.
      failedAttempts = 0;
      watchForSilence();

      if (event.type === 'ball') {
        if (event.seq < lastSeqRef.current - RESTART_DISTANCE) {
          dispatch({ type: 'restart' });
          lastSeqRef.current = 0;
          dropConnection();
          connect();
          return;
        }
        lastSeqRef.current = Math.max(lastSeqRef.current, event.seq);
      }
      waiting.push(event);
      flushTimer ??= window.setTimeout(flush, FLUSH_DELAY_MS);
    }

    function watchForSilence(): void {
      window.clearTimeout(silenceTimer);
      silenceTimer = window.setTimeout(retryLater, SILENCE_LIMIT_MS);
    }

    function dropConnection(): void {
      window.clearTimeout(retryTimer);
      window.clearTimeout(silenceTimer);
      if (!socket) return;
      // Handlers go first. On a dead network the 'close' event can come a minute late, and it
      // must not disturb the connection we have by then.
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
      socket = undefined;
    }

    function retryLater(): void {
      dropConnection();
      if (!navigator.onLine) {
        // No point in trying. The browser tells us when the network is back.
        setStatus('offline');
        return;
      }
      setStatus('reconnecting');
      retryTimer = window.setTimeout(connect, getRetryDelay(failedAttempts));
      failedAttempts += 1;
    }

    function connect(): void {
      dropConnection();
      if (!navigator.onLine) {
        setStatus('offline');
        return;
      }
      socket = new WebSocket(getSocketUrl(matchId, lastSeqRef.current));
      socket.onmessage = handleMessage;
      // A failed attempt also ends in 'close', so this covers every kind of failure.
      socket.onclose = retryLater;
      socket.onopen = () => {
        openedAt = Date.now();
        setStatus('live');
        setTelemetry((seen) => ({
          ...seen,
          catchUp: { since: lastSeqRef.current, ballCount: 0 },
          connectionCount: seen.connectionCount + 1,
        }));
        watchForSilence();
        void loadDetails();
      };
    }

    function connectNow(): void {
      failedAttempts = 0;
      connect();
    }

    window.addEventListener('online', connectNow);
    window.addEventListener('offline', retryLater);
    connect();

    return () => {
      window.removeEventListener('online', connectNow);
      window.removeEventListener('offline', retryLater);
      window.clearTimeout(flushTimer);
      dropConnection();
    };
    // Reconnect only for another match. loadDetails uses nothing else that can change.
  }, [matchId]);

  return { state, status, telemetry, liveBall, hasLoadError, reload: () => void loadDetails() };
}
