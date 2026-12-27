// Checks wicket alerts: who may subscribe, who gets an alert, and what happens to devices
// that are gone. Only the web-push library is replaced, so nothing reaches a real phone.
import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs before the imports below, so config.ts already sees the keys.
const { sendNotification } = vi.hoisted(() => {
  process.env.VAPID_PUBLIC_KEY = 'public-key-for-tests';
  process.env.VAPID_PRIVATE_KEY = 'private-key-for-tests';
  return { sendNotification: vi.fn() };
});

vi.mock('web-push', async (importActual) => ({
  ...(await importActual<typeof import('web-push')>()),
  sendNotification,
}));

const { WebPushError } = await import('web-push');
const { createApp } = await import('../src/app.js');
const { commitBall } = await import('../src/cricket/ballCommit.js');
const { initDb } = await import('../src/db/initDb.js');
const { pool } = await import('../src/db/pool.js');
const { finishBackgroundWork } = await import('../src/lib/background.js');
const { createMatch, deleteTestData, dotBall } = await import('./helpers.js');

const app = createApp();
const prefix = `https://fcm.googleapis.com/fcm/send/test-${randomUUID()}`;
const subscribe = (endpoint: string) =>
  request(app).post('/api/push/subscribe').send({ endpoint, keys: { p256dh: 'key', auth: 'auth' } });

// Real devices may be subscribed in this database too, so we only look at our own.
const alertedDevices = (): string[] =>
  sendNotification.mock.calls.map(([device]) => device.endpoint).filter((url) => url.startsWith(prefix));

beforeAll(async () => {
  await initDb();
});

beforeEach(() => {
  sendNotification.mockReset().mockResolvedValue(undefined);
});

afterAll(async () => {
  await deleteTestData();
  await pool.query('DELETE FROM push_subscriptions WHERE starts_with(endpoint, $1)', [prefix]);
  await pool.end();
});

describe('subscribing', () => {
  it('hands out the public key', async () => {
    const res = await request(app).get('/api/push/vapid-key');
    expect(res.body).toEqual({ publicKey: 'public-key-for-tests' });
  });

  it.each([
    'http://fcm.googleapis.com/insecure',
    'https://localhost:5432/internal',
    'https://push.apple.com.example.org/fake',
    'not a url',
  ])('refuses the endpoint %s', async (endpoint) => {
    expect((await subscribe(endpoint)).status).toBe(400);
  });
});

describe('alerts', () => {
  const wicket = { ...dotBall, wicket: true, wicket_type: 'bowled' } as const;

  it('goes out on a wicket and not on other balls', async () => {
    const matchId = await createMatch();
    expect((await subscribe(`${prefix}-a`)).status).toBe(201);
    // The app subscribes again each time it opens. That must not double the alerts.
    await subscribe(`${prefix}-a`);

    await commitBall(matchId, dotBall);
    await finishBackgroundWork();
    expect(alertedDevices()).toEqual([]);

    const { ball } = await commitBall(matchId, wicket);
    await finishBackgroundWork();
    expect(alertedDevices()).toEqual([`${prefix}-a`]);
    expect(JSON.parse(sendNotification.mock.calls[0]?.[1])).toEqual({
      title: `Wicket! ${ball.batsman} is out`,
      body: `0/1 after 0.2 overs. Bowler: ${ball.bowler}.`,
    });
  });

  it('forgets devices that are gone and skips ones not opened for 3 hours', async () => {
    const matchId = await createMatch();
    await subscribe(`${prefix}-gone`);
    await subscribe(`${prefix}-old`);
    await pool.query(
      "UPDATE push_subscriptions SET created_at = now() - interval '4 hours' WHERE endpoint = $1",
      [`${prefix}-old`],
    );
    sendNotification.mockImplementation(async ({ endpoint }: { endpoint: string }) => {
      if (endpoint.endsWith('-gone')) throw new WebPushError('Gone', 410, {}, '', endpoint);
    });

    await commitBall(matchId, wicket);
    await finishBackgroundWork();
    expect(alertedDevices()).toContain(`${prefix}-gone`);
    expect(alertedDevices()).not.toContain(`${prefix}-old`);

    const { rows } = await pool.query('SELECT 1 FROM push_subscriptions WHERE endpoint = $1', [
      `${prefix}-gone`,
    ]);
    expect(rows).toEqual([]);
  });
});
