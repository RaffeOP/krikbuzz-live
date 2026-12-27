// The WebSocket hub: sends every ball of a match to every fan watching it.
// index.ts attaches it to the HTTP server, so /ws shares a port with the API. It
// listens to the bus for new events and reads Postgres for the ones a fan missed.
// Critical rule: each fan gets every ball exactly once, in seq order, including the
// balls bowled while they were offline or while we were still looking those up.
import type { Server } from 'node:http';

import { type WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';

import { findMatch, loadStoredGames } from '../cricket/matchStore.js';
import { type BallEvent, type MatchEvent, toBallEvent } from './events.js';
import type { MatchBus } from './redisBus.js';
import { addViewer, removeViewer } from './viewers.js';

const HEARTBEAT_MS = 25_000;

// Fans never need to send us anything, so any large message is junk.
const MAX_INCOMING_BYTES = 1024;

// How much unsent data one slow phone may pile up in our memory before we drop it.
const MAX_BACKLOG_BYTES = 4 * 1024 * 1024;

// Close codes 4000-4999 are free for apps to define. The client uses these to tell
// "do not retry" apart from "connection lost, try again".
const CLOSE_BAD_REQUEST = 4400;
const CLOSE_MATCH_NOT_FOUND = 4404;
const CLOSE_SERVER_ERROR = 1011;

const querySchema = z.object({
  // Only the characters our ids are made of. The id also ends up in our log, where a line break
  // would let anyone write lines that look like ours.
  matchId: z.string().regex(/^[\w-]{1,64}$/).default('demo'),
  since: z.coerce.number().int().min(0).default(0),
});

// The JSON text is made once per event and shared by all fans. Turning the same ball
// into text again for each of them would be the most expensive part of a broadcast.
interface OutgoingEvent {
  event: MatchEvent;
  json: string;
}

interface Fan {
  socket: WebSocket;
  matchId: string;
  mode: 'replaying' | 'live';
  liveBuffer: OutgoingEvent[];
  lastSentSeq: number;
  // Set to false when we ping, and back to true when the phone answers.
  isAlive: boolean;
}

/**
 * The balls a fan has missed, each with the score as it stood at that ball, plus the
 * newest seq we have. Returns undefined if the match does not exist.
 */
async function loadMissedBalls(
  matchId: string,
  since: number,
): Promise<{ missed: BallEvent[]; newestSeq: number } | undefined> {
  const match = await findMatch(matchId);
  if (!match) return undefined;

  const [previousGame = [], currentGame = []] = await loadStoredGames(matchId);
  // Someone who has seen nothing starts with the current game. A returning fan also
  // gets whatever they missed at the end of the previous one.
  const games = since === 0 ? [currentGame] : [previousGame, currentGame];

  const missed = games.flatMap((game) =>
    game.flatMap((ball, index) =>
      ball.seq > since ? [toBallEvent(game.slice(0, index + 1), match.overs_limit)] : [],
    ),
  );
  return { missed, newestSeq: currentGame.at(-1)?.seq ?? 0 };
}

function send(fan: Fan, json: string): void {
  // A phone on a bad connection can fall far behind while unsent data fills our
  // memory. Dropping it is safe: it reconnects with its last seq and catches up.
  if (fan.socket.bufferedAmount > MAX_BACKLOG_BYTES) {
    fan.socket.terminate();
    return;
  }
  fan.socket.send(json);
}

/** Hands one event to one fan, deciding whether to send, hold or skip it. */
function deliver(fan: Fan, outgoing: OutgoingEvent): void {
  // Still sending older balls: hold this one back so it cannot jump the queue.
  if (fan.mode === 'replaying') {
    fan.liveBuffer.push(outgoing);
    return;
  }

  const { event, json } = outgoing;
  if (event.type !== 'ball') {
    send(fan, json);
    return;
  }

  // Already sent, usually because the replay query picked it up as well.
  if (event.seq <= fan.lastSentSeq) return;

  // A seq was skipped. This happens when two servers bowl in quick succession and
  // Redis delivers ball 6 before ball 5, or when Redis was briefly down. Balls are
  // stored before they are announced, so both are in Postgres: catch up from there.
  if (event.seq > fan.lastSentSeq + 1) {
    void catchUp(fan);
    return;
  }

  send(fan, json);
  fan.lastSentSeq = event.seq;
}

/**
 * Sends a fan everything after their last seq, then switches them to live. Runs when a
 * fan connects, and again if a gap shows up later.
 *
 * The danger is a ball bowled while we wait for Postgres: too late for the query and too
 * early for a fan who is not live yet, so nobody would send it. Going into "replaying"
 * mode before the query closes that hole, because deliver() then keeps every new ball in
 * liveBuffer until we are ready for it.
 */
async function catchUp(fan: Fan): Promise<void> {
  fan.mode = 'replaying';

  try {
    const result = await loadMissedBalls(fan.matchId, fan.lastSentSeq);
    if (!result) {
      fan.socket.close(CLOSE_MATCH_NOT_FOUND, 'Match not found');
      return;
    }

    // From here to the end nothing is awaited. Node runs it in one go, so no new ball
    // can arrive halfway through and end up in the wrong place.
    for (const ballEvent of result.missed) {
      send(fan, JSON.stringify(ballEvent));
    }
    // Normally this is the last ball we just sent. It also repairs a `since` from the
    // future, which would otherwise make us skip live balls until seq got that far.
    fan.lastSentSeq = result.newestSeq;

    // Now the balls that arrived during the query. deliver() skips those the query had
    // already found, which is what prevents duplicates.
    const heldBack = fan.liveBuffer;
    fan.liveBuffer = [];
    fan.mode = 'live';
    for (const outgoing of heldBack) deliver(fan, outgoing);
  } catch (err) {
    console.error(`Replay for match ${fan.matchId} failed:`, err);
    // The client reconnects with the same seq and tries again, so nothing is lost.
    fan.socket.close(CLOSE_SERVER_ERROR, 'Could not load missed balls');
  }
}

/**
 * Starts the hub on an existing HTTP server. Fans connect to
 * /ws?matchId=<id>&since=<seq>. No login is needed, because the score is public.
 * Call close() on shutdown. Tests pass a short `heartbeatMs` so they need not wait.
 */
export function attachWsHub(
  server: Server,
  bus: MatchBus,
  heartbeatMs = HEARTBEAT_MS,
): { close: () => void } {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_INCOMING_BYTES });

  // Grouping fans by match means a ball only loops over the people watching it.
  const fansByMatch = new Map<string, Set<Fan>>();

  function addFan(fan: Fan): void {
    const fans = fansByMatch.get(fan.matchId) ?? new Set<Fan>();
    fans.add(fan);
    fansByMatch.set(fan.matchId, fans);
    addViewer(fan.matchId);
  }

  function removeFan(fan: Fan): void {
    const fans = fansByMatch.get(fan.matchId);
    if (fans?.delete(fan)) removeViewer(fan.matchId);
    // Forget empty matches, or made-up match ids would slowly fill the map.
    if (fans?.size === 0) fansByMatch.delete(fan.matchId);
  }

  wss.on('connection', (socket, request) => {
    // A broken connection is followed by 'close', which does the cleaning up. This
    // listener only stops Node from treating the error as fatal.
    socket.on('error', (err) => console.warn('WebSocket error:', err.message));

    const { searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const query = querySchema.safeParse(Object.fromEntries(searchParams));
    if (!query.success) {
      socket.close(CLOSE_BAD_REQUEST, 'matchId or since is not valid');
      return;
    }

    const fan: Fan = {
      socket,
      matchId: query.data.matchId,
      mode: 'replaying',
      liveBuffer: [],
      lastSentSeq: query.data.since,
      isAlive: true,
    };
    socket.on('pong', () => {
      fan.isAlive = true;
    });
    socket.on('close', () => removeFan(fan));

    // The order of these two lines is the whole trick: first make sure new balls reach
    // this fan's buffer, only then go and look up the old ones.
    addFan(fan);
    void catchUp(fan);
  });

  bus.subscribe((matchId, event) => {
    const fans = fansByMatch.get(matchId);
    if (!fans) return;
    const outgoing = { event, json: JSON.stringify(event) };
    for (const fan of fans) deliver(fan, outgoing);
  });

  // A phone that loses signal does not say goodbye, so its socket would look open
  // forever. We ping everyone regularly; whoever did not answer the previous ping by
  // now is gone. terminate() triggers 'close' above, which frees the memory.
  const heartbeat = setInterval(() => {
    for (const fans of fansByMatch.values()) {
      for (const fan of fans) {
        if (!fan.isAlive) {
          fan.socket.terminate();
          continue;
        }
        fan.isAlive = false;
        fan.socket.ping();
      }
    }
  }, heartbeatMs);

  return {
    close() {
      clearInterval(heartbeat);
      // An open socket would keep the HTTP server from closing. Fans reconnect to the
      // new version on their own and miss nothing.
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    },
  };
}
