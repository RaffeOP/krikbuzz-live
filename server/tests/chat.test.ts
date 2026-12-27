// Checks the fan chat: history, live delivery, the rate limit with and without Redis, and
// moderation. vitest.config.ts blanks the Gemini key, so the routes run on the word filter;
// the AI layer is tested by handing moderateMessage a stand-in for Gemini.
import type { Server } from 'node:http';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { moderateMessage } from '../src/ai/moderate.js';
import { config } from '../src/config.js';
import { initDb } from '../src/db/initDb.js';
import { pool } from '../src/db/pool.js';
import { takeChatSlot } from '../src/lib/chatRateLimit.js';
import { matchBus } from '../src/realtime/redisBus.js';
import { attachWsHub } from '../src/realtime/wsHub.js';
import {
  connectFan,
  createFan,
  createMatch,
  deleteTestData,
  listen,
  range,
  waitFor,
} from './helpers.js';

let server: Server;
let port: number;
let hub: { close: () => void };

const say = (matchId: string, token: string, text: string) =>
  request(server).post(`/api/matches/${matchId}/chat`).auth(token, { type: 'bearer' }).send({ text });

async function getTexts(matchId: string): Promise<string[]> {
  const res = await request(server).get(`/api/matches/${matchId}/chat`);
  return res.body.messages.map((message: { text: string }) => message.text);
}

beforeAll(async () => {
  await initDb();
  await matchBus.connect();
  ({ server, port } = await listen());
  hub = attachWsHub(server, matchBus);
});

afterAll(async () => {
  hub.close();
  server.close();
  await matchBus.close();
  await deleteTestData();
  await pool.end();
});

describe('posting and reading', () => {
  it('saves a message and sends it to everyone watching the match', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan('Asha')]);
    const viewer = await connectFan(port, `matchId=${matchId}`);

    const res = await say(matchId, fan.token, '  What a shot!  ');
    await waitFor(() => viewer.messages.length === 1);

    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({
      user_id: fan.id,
      user_name: 'Asha',
      text: 'What a shot!',
    });
    expect(viewer.messages).toEqual([{ type: 'chat', message: res.body.message }]);
    expect(await getTexts(matchId)).toEqual(['What a shot!']);
    viewer.socket.close();
  });

  it('returns the newest 50 messages, oldest of them first', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    await pool.query(
      `INSERT INTO chat_messages (match_id, user_id, user_name, text, created_at)
       SELECT $1, $2, 'Test Fan', n::text, now() + n * interval '1 second'
       FROM generate_series(1, 55) AS n`,
      [matchId, fan.id],
    );

    expect(await getTexts(matchId)).toEqual(range(6, 55).map(String));
  });

  it('refuses empty and oversized messages, visitors and unknown matches', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);

    expect((await say(matchId, fan.token, '   ')).status).toBe(400);
    expect((await say(matchId, fan.token, 'x'.repeat(301))).status).toBe(400);
    expect((await say(matchId, fan.token, 'x'.repeat(300))).status).toBe(201);
    expect((await say('nope', fan.token, 'hello')).status).toBe(404);
    const visitor = await request(server).post(`/api/matches/${matchId}/chat`).send({ text: 'hi' });
    expect(visitor.status).toBe(401);
  });
});

describe('rate limit', () => {
  it('answers the 6th message within 10 seconds with 429 and does not save it', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);

    const responses = await Promise.all(
      range(1, 6).map((n) => say(matchId, fan.token, `message ${n}`)),
    );

    const refused = responses.filter((res) => res.status === 429);
    expect(responses.filter((res) => res.status === 201)).toHaveLength(5);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.body.retryAfterMs).toBeGreaterThan(0);
    expect(refused[0]?.body.retryAfterMs).toBeLessThanOrEqual(10_000);
    expect(refused[0]?.headers['retry-after']).toMatch(/^\d+$/);
    expect(await getTexts(matchId)).toHaveLength(5);
  });

  // The same rules must hold for the shared Redis list and for the in-memory fallback.
  const stores = [
    { name: 'in memory', getRedis: () => undefined },
    ...(config.redisUrl ? [{ name: 'in Redis', getRedis: () => matchBus.getRedis() }] : []),
  ];

  it.each(stores)('slides the window instead of resetting it ($name)', async ({ name, getRedis }) => {
    const [matchId, fanId] = [`test-window-${name}-${Date.now()}`, 'fan'];
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const sendAt = (ms: number) => {
      clock.mockReturnValue(start + ms);
      return takeChatSlot(getRedis(), matchId, fanId);
    };

    try {
      expect((await sendAt(0)).isAllowed).toBe(true);
      for (const ms of [6000, 6001, 6002, 6003]) expect((await sendAt(ms)).isAllowed).toBe(true);

      expect(await sendAt(9000)).toEqual({ isAllowed: false, retryAfterMs: 1000 });
      // Only the message from 0 ms has left the window, so exactly one slot is free. The
      // refused attempt above did not use it up.
      expect((await sendAt(10_000)).isAllowed).toBe(true);
      expect(await sendAt(10_001)).toEqual({ isAllowed: false, retryAfterMs: 5999 });
    } finally {
      clock.mockRestore();
    }
  });

  it('counts each fan and each match separately', async () => {
    const matchId = `test-separate-${Date.now()}`;
    for (let i = 0; i < 5; i += 1) await takeChatSlot(undefined, matchId, 'busy');

    expect((await takeChatSlot(undefined, matchId, 'busy')).isAllowed).toBe(false);
    expect((await takeChatSlot(undefined, matchId, 'quiet')).isAllowed).toBe(true);
    expect((await takeChatSlot(undefined, `${matchId}-b`, 'busy')).isAllowed).toBe(true);
  });

  it.skipIf(!config.redisUrl)('keeps limiting when Redis fails', async () => {
    const redis = matchBus.getRedis();
    if (!redis) throw new Error('Expected a Redis connection');
    const failure = vi.spyOn(redis, 'eval').mockRejectedValue(new Error('max requests limit exceeded'));
    const matchId = `test-outage-${Date.now()}`;

    const results = [];
    for (let i = 0; i < 6; i += 1) results.push(await takeChatSlot(redis, matchId, 'fan'));
    failure.mockRestore();

    expect(results.map((result) => result.isAllowed)).toEqual([true, true, true, true, true, false]);
  });
});

describe('moderation', () => {
  it('blocks abuse with 422 and neither saves nor sends it', async () => {
    const [matchId, fan] = await Promise.all([createMatch(), createFan()]);
    const viewer = await connectFan(port, `matchId=${matchId}`);

    const blocked = await say(matchId, fan.token, 'You idiot, I will kill you');
    const fine = await say(matchId, fan.token, 'Sorry, got carried away');
    await waitFor(() => viewer.messages.length > 0);

    expect(blocked.status).toBe(422);
    expect(blocked.body).toEqual({
      error: 'Message blocked by moderation',
      reason: 'Threats are not allowed.',
    });
    expect(viewer.messages).toEqual([{ type: 'chat', message: fine.body.message }]);
    expect(await getTexts(matchId)).toEqual(['Sorry, got carried away']);
    viewer.socket.close();
  });

  const noAi = async () => undefined;

  it.each([
    'fuck off',
    'FUUUUCK this',
    'f u c k',
    'sh1t umpire',
    'chutiya umpire',
    'चूतिया अंपायर',
    'kill yourself',
    'you are a complete idiot',
    'tu ekdum nikamma hai',
    'tum jaise log bas gandagi failate ho',
    'tum jaise log is desh pe bojh ho',
  ])('stops "%s" without the AI', async (text) => {
    expect((await moderateMessage(text, noAi)).allowed).toBe(false);
  });

  it.each([
    'Everard is killing it',
    'smashed him for six, what a bomb',
    'This suspense will kill you',
    'did you see that stupid shot',
    'Scunthorpe is a class act',
    'tum jaise fans hi cricket ko zinda rakhte hain',
    'India 150/5 after 17.3 overs',
    'if u c the replay it was out',
    'क्या शॉट है',
  ])('lets "%s" through', async (text) => {
    expect((await moderateMessage(text, noAi)).allowed).toBe(true);
  });

  it('follows the AI on what the word filter cannot see', async () => {
    const verdict = { allowed: false, reason: 'Please do not threaten people.' };

    expect(await moderateMessage('I know where you live', async () => verdict)).toEqual(verdict);
  });

  it('does not let the AI overrule the word filter', async () => {
    const generousAi = async () => ({ allowed: true, reason: '' });

    expect((await moderateMessage('kill yourself', generousAi)).allowed).toBe(false);
  });

  it('falls back to the word filter when the AI fails', async () => {
    const brokenAi = async () => {
      throw new Error('This operation was aborted');
    };

    expect((await moderateMessage('Great over!', brokenAi)).allowed).toBe(true);
    expect((await moderateMessage('kill yourself', brokenAi)).allowed).toBe(false);
  });
});
