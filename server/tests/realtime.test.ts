// Checks the live feed end to end: real Postgres, real WebSockets and, when REDIS_URL is
// set, real Redis. Two hubs on two ports stand in for two running servers.
import { once } from 'node:events';
import type { Server } from 'node:http';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { config } from '../src/config.js';
import { commitBall } from '../src/cricket/ballCommit.js';
import { initDb } from '../src/db/initDb.js';
import { openAllConnections, pool } from '../src/db/pool.js';
import type { ChatEvent } from '../src/realtime/events.js';
import { createMatchBus, matchBus } from '../src/realtime/redisBus.js';
import { attachWsHub } from '../src/realtime/wsHub.js';
import {
  bowl,
  connectFan,
  createMatch,
  deleteTestData,
  dotBall,
  listen,
  range,
  waitFor,
} from './helpers.js';

const chatEvent = (text: string): ChatEvent => ({
  type: 'chat',
  message: { id: '1', user_id: 'someone', user_name: 'Test Fan', text, created_at: '2026-12-27' },
});

let server: Server;
let port: number;
let hub: { close: () => void };

beforeAll(async () => {
  await initDb();
  // The real server does this as well before it takes the first fan.
  await openAllConnections();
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

describe('GET /api/matches', () => {
  it('lists the demo match', async () => {
    const res = await request(server).get('/api/matches');

    expect(res.status).toBe(200);
    expect(res.body.matches).toContainEqual(
      expect.objectContaining({ id: 'demo', title: 'India XI vs Australia XI' }),
    );
  });
});

describe('GET /api/matches/:id/balls', () => {
  it('returns every ball after since, in order', async () => {
    const matchId = await createMatch();
    await bowl(matchId, 5);
    const seqsSince = async (query: string) => {
      const res = await request(server).get(`/api/matches/${matchId}/balls${query}`);
      return res.body.balls.map((ball: { seq: number }) => ball.seq);
    };

    expect(await seqsSince('')).toEqual([1, 2, 3, 4, 5]);
    expect(await seqsSince('?since=2')).toEqual([3, 4, 5]);
    expect(await seqsSince('?since=5')).toEqual([]);
  });

  it('answers 404 for an unknown match and 400 for a since that is not a number', async () => {
    const unknown = await request(server).get('/api/matches/nope/balls');
    const invalid = await request(server).get('/api/matches/demo/balls?since=abc');

    expect(unknown.status).toBe(404);
    expect(invalid.status).toBe(400);
  });
});

describe('POST /api/matches/:id/simulate', () => {
  const tokenFor = async (email: string, password: string): Promise<string> => {
    const res = await request(server).post('/api/auth/login').send({ email, password });
    return res.body.token;
  };

  it('stops visitors with 401 and fans with 403, and stores nothing', async () => {
    const matchId = await createMatch();
    const url = `/api/matches/${matchId}/simulate`;
    const fanToken = await tokenFor('fan@krikbuzz.live', 'Fan@123');

    const visitor = await request(server).post(url);
    const fan = await request(server).post(url).auth(fanToken, { type: 'bearer' });
    const { body } = await request(server).get(`/api/matches/${matchId}/balls`);

    expect(visitor.status).toBe(401);
    expect(fan.status).toBe(403);
    expect(body.balls).toEqual([]);
  });

  it('lets an admin bowl a random or a chosen ball', async () => {
    const matchId = await createMatch();
    const url = `/api/matches/${matchId}/simulate`;
    const adminToken = await tokenFor('admin@krikbuzz.live', 'Admin@123');
    const send = (body?: object) =>
      request(server).post(url).auth(adminToken, { type: 'bearer' }).send(body);

    const random = await send();
    const chosen = await send({ runs: 6, batsman: 'Guest Star' });
    const impossible = await send({ runs: 4, extra_type: 'wide' });

    expect(random.status).toBe(201);
    expect(random.body).toMatchObject({ type: 'ball', seq: 1 });
    expect(chosen.status).toBe(201);
    expect(chosen.body.ball).toMatchObject({ seq: 2, runs: 6, batsman: 'Guest Star' });
    expect(impossible.status).toBe(400);
  });
});

describe('WebSocket /ws', () => {
  it('delivers a ball to 50 fans within a second', async () => {
    const matchId = await createMatch();
    await bowl(matchId, 1);
    const fans = await Promise.all(range(1, 50).map(() => connectFan(port, `matchId=${matchId}`)));
    // Everyone has received the replay, so from here on they are live.
    await waitFor(() => fans.every((fan) => fan.balls().length === 1));

    await commitBall(matchId, { ...dotBall, runs: 4 });
    // commitBall returns once the ball is saved and announced, so this limit covers only
    // the time it takes to reach the fans.
    await waitFor(() => fans.every((fan) => fan.balls().length === 2), 1000);

    expect(fans[0]?.balls()[1]).toMatchObject({ type: 'ball', seq: 2, scorecard: { runs: 4 } });
    fans.forEach((fan) => fan.socket.close());
  });

  it('gives a reconnecting fan the missed balls first, then live ones, without duplicates', async () => {
    const matchId = await createMatch();
    await bowl(matchId, 3);
    const beforeDrop = await connectFan(port, `matchId=${matchId}&since=0`);
    await waitFor(() => beforeDrop.balls().length === 3);
    beforeDrop.socket.close();

    await commitBall(matchId, { ...dotBall, runs: 4 });
    await commitBall(matchId, { ...dotBall, runs: 6 });
    const afterDrop = await connectFan(port, `matchId=${matchId}&since=3`);
    await waitFor(() => afterDrop.balls().length === 2);
    await commitBall(matchId, { ...dotBall, runs: 2 });
    await waitFor(() => afterDrop.balls().length === 3);

    expect(afterDrop.seqs()).toEqual([4, 5, 6]);
    // Every replayed ball carries the score as it was at that ball.
    expect(afterDrop.balls().map((ball) => ball.scorecard.runs)).toEqual([4, 10, 12]);
    afterDrop.socket.close();
  });

  it('misses and repeats nothing for fans who join while balls are being bowled', async () => {
    const matchId = await createMatch();
    await bowl(matchId, 5);

    // Balls and connections overlap in every possible way here.
    const bowling = bowl(matchId, 15);
    const fans: Awaited<ReturnType<typeof connectFan>>[] = [];
    for (let i = 0; i < 20; i += 1) {
      fans.push(await connectFan(port, `matchId=${matchId}&since=2`));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await bowling;
    await waitFor(() => fans.every((fan) => fan.seqs().at(-1) === 20));

    for (const fan of fans) {
      expect(fan.seqs()).toEqual(range(3, 20));
      fan.socket.close();
    }
  });

  it('replays the end of the old game to a fan who was away when a new one began', async () => {
    const matchId = await createMatch(1);
    await bowl(matchId, 14);

    const returning = await connectFan(port, `matchId=${matchId}&since=10`);
    const newcomer = await connectFan(port, `matchId=${matchId}`);
    await waitFor(() => returning.balls().length >= 4 && newcomer.balls().length >= 2);

    expect(returning.seqs()).toEqual([11, 12, 13, 14]);
    expect(returning.balls().map((ball) => ball.scorecard.legalBalls)).toEqual([5, 6, 1, 2]);
    expect(newcomer.seqs()).toEqual([13, 14]);
    returning.socket.close();
    newcomer.socket.close();
  });

  it('closes with a clear code for an unknown match or a bad since', async () => {
    const unknown = await connectFan(port, 'matchId=nope');
    const [unknownCode] = await once(unknown.socket, 'close');
    const invalid = await connectFan(port, 'matchId=demo&since=abc');
    const [invalidCode] = await once(invalid.socket, 'close');

    expect(unknownCode).toBe(4404);
    expect(invalidCode).toBe(4400);
  });
});

describe('a second server', () => {
  it('reads missed balls from Postgres when they arrive out of order', async () => {
    const matchId = await createMatch();
    // This bus has no Redis, so its hub only hears what we publish by hand.
    const isolatedBus = createMatchBus(undefined);
    const second = await listen();
    const secondHub = attachWsHub(second.server, isolatedBus);
    await bowl(matchId, 1);
    const fan = await connectFan(second.port, `matchId=${matchId}`);
    await waitFor(() => fan.balls().length === 1);

    const ball2 = await commitBall(matchId, dotBall);
    const ball3 = await commitBall(matchId, dotBall);
    isolatedBus.publish(matchId, ball3);
    isolatedBus.publish(matchId, chatEvent('What a match'));
    isolatedBus.publish(matchId, ball2);
    await waitFor(() => fan.messages.length === 4);

    expect(fan.seqs()).toEqual([1, 2, 3]);
    expect(fan.messages[3]).toEqual(chatEvent('What a match'));
    fan.socket.close();
    secondHub.close();
    second.server.close();
  });

  it('drops a fan who stops answering pings', async () => {
    const matchId = await createMatch();
    const second = await listen();
    const secondHub = attachWsHub(second.server, createMatchBus(undefined), 200);
    const alive = await connectFan(second.port, `matchId=${matchId}`);
    // autoPong: false behaves like a phone that lost its signal.
    const silent = await connectFan(second.port, `matchId=${matchId}`, { autoPong: false });

    await once(silent.socket, 'close');

    expect(alive.socket.readyState).toBe(alive.socket.OPEN);
    alive.socket.close();
    secondHub.close();
    second.server.close();
  });

  it.skipIf(!config.redisUrl)('gets balls and chat through the real Redis', async () => {
    const matchId = await createMatch();
    const secondBus = createMatchBus(config.redisUrl);
    await secondBus.connect();
    const second = await listen();
    const secondHub = attachWsHub(second.server, secondBus);
    const fanOnFirst = await connectFan(port, `matchId=${matchId}`);
    const fanOnSecond = await connectFan(second.port, `matchId=${matchId}`);

    // Both are bowled on the first server. The second can only hear of them through Redis.
    await bowl(matchId, 2);
    matchBus.publish(matchId, chatEvent('Hello from the first server'));
    const chatCount = (messages: { type: string }[]) =>
      messages.filter((message) => message.type === 'chat').length;
    await waitFor(() => chatCount(fanOnSecond.messages) === 1);

    expect(fanOnSecond.seqs()).toEqual([1, 2]);
    // Redis also sends the first server its own messages back; its fans see them once.
    expect(fanOnFirst.seqs()).toEqual([1, 2]);
    expect(chatCount(fanOnFirst.messages)).toBe(1);

    fanOnFirst.socket.close();
    fanOnSecond.socket.close();
    secondHub.close();
    second.server.close();
    await secondBus.close();
  });
});
