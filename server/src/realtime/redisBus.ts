// Carries match events to every running server, so it does not matter which one a fan
// is connected to. announce.ts and routes/chat.ts publish here, and wsHub.ts listens.
//
// An event takes two paths. Fans on this server get it directly from memory. Redis
// carries it to the other servers, and we ignore our own copy when it comes back.
// Critical rule: Redis must never be able to stop the live feed. If it is down or over
// its monthly quota, fans on the server that bowled the ball still see it, and other
// servers spot the missing seq and read it from Postgres (see wsHub.ts).
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { Redis, type RedisOptions } from 'ioredis';
import { z } from 'zod';

import { config } from '../config.js';
import type { MatchEvent } from './events.js';

const ALL_MATCH_CHANNELS = 'match:*:events';

// Redis normally answers in a few milliseconds. If it accepts a command but then goes
// quiet, we stop waiting after this and carry on without it.
const COMMAND_TIMEOUT_MS = 1000;

const messageSchema = z.object({
  sender: z.string(),
  event: z.custom<MatchEvent>(
    (value) => z.looseObject({ type: z.string() }).safeParse(value).success,
  ),
});

type MatchEventListener = (matchId: string, event: MatchEvent) => void;

export interface MatchBus {
  connect(): Promise<void>;
  publish(matchId: string, event: MatchEvent): void;
  subscribe(listener: MatchEventListener): void;
  getRedis(): Redis | undefined;
  close(): Promise<void>;
}

function createRedisClient(redisUrl: string, options: RedisOptions): Redis {
  const client = new Redis(redisUrl, {
    ...options,
    // Upstash only accepts encrypted connections, which rediss:// (double s) stands for.
    ...(redisUrl.startsWith('rediss://') ? { tls: {} } : {}),
  });
  // ioredis reconnects by itself. Without a listener, though, Node would treat each
  // dropped connection as a fatal error and stop the server.
  client.on('error', (err) => console.warn('Redis connection problem:', err.message));
  return client;
}

/**
 * Creates one server's end of the bus. Nothing connects until connect() is called, so
 * importing this file in a test opens no connections. With no `redisUrl` the bus works
 * in memory only, which is all a single server needs.
 */
export function createMatchBus(redisUrl: string | undefined): MatchBus {
  // Marks our own messages, so we can recognise them when Redis sends them back.
  const serverId = randomUUID();
  const localEvents = new EventEmitter<{ event: [matchId: string, event: MatchEvent] }>();

  // Redis does not allow normal commands on a connection that is subscribed, so
  // publishing and listening each need their own.
  let pubClient: Redis | undefined;
  let subClient: Redis | undefined;
  let isPublishFailing = false;

  function receiveFromRedis(channel: string, message: string): void {
    try {
      const { sender, event } = messageSchema.parse(JSON.parse(message));
      if (sender === serverId) return;
      // "match:demo:events" -> "demo"
      const matchId = channel.slice('match:'.length, -':events'.length);
      localEvents.emit('event', matchId, event);
    } catch (err) {
      // One unreadable message, for example from an older version still running during
      // a deploy, must not take this server down.
      console.warn(`Ignored an unreadable message on ${channel}:`, err);
    }
  }

  return {
    /** Resolves once we are listening. Rejects if Redis cannot be reached right now. */
    async connect() {
      if (!redisUrl) return;

      // The subscriber waits as long as it takes (null = no retry limit), so even if
      // Redis is down when we start, it begins listening once Redis is back.
      subClient = createRedisClient(redisUrl, { maxRetriesPerRequest: null });
      subClient.on('pmessage', (_pattern, channel, message) => {
        receiveFromRedis(channel, message);
      });

      // The publisher gives up quickly instead. A live ball is worthless a minute
      // later, so there is no point in piling them up during an outage.
      pubClient = createRedisClient(redisUrl, {
        maxRetriesPerRequest: 1,
        lazyConnect: true,
        commandTimeout: COMMAND_TIMEOUT_MS,
      });

      // connect() has ten seconds of its own. An ordinary command such as PING would have to fit
      // the whole TLS handshake into COMMAND_TIMEOUT_MS and could fail although all is well.
      await Promise.all([subClient.psubscribe(ALL_MATCH_CHANNELS), pubClient.connect()]);
    },

    /** Never throws and never waits, so a slow Redis cannot delay the next ball. */
    publish(matchId, event) {
      localEvents.emit('event', matchId, event);

      pubClient
        ?.publish(`match:${matchId}:events`, JSON.stringify({ sender: serverId, event }))
        .then(() => {
          isPublishFailing = false;
        })
        .catch((err: Error) => {
          // Log when an outage begins, not again for every ball during it.
          if (!isPublishFailing) {
            console.warn('Redis publish failed, other servers will catch up:', err.message);
          }
          isPublishFailing = true;
        });
    },

    subscribe(listener) {
      localEvents.on('event', listener);
    },

    /**
     * The connection for ordinary commands, so the chat limiter does not have to open its
     * own. Undefined when this server runs without Redis.
     */
    getRedis() {
      return pubClient;
    },

    async close() {
      localEvents.removeAllListeners();
      subClient?.disconnect();
      // quit() lets a publish that is still on its way finish before closing.
      await pubClient?.quit().catch((err: Error) => {
        console.warn('Redis did not close cleanly:', err.message);
      });
    },
  };
}

// The bus this server uses.
export const matchBus = createMatchBus(config.redisUrl);
