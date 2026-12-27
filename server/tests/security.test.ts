// Checks what an attacker would try: guessing passwords, using up our quota, forged tokens, and
// hiding made-up numbers or insults behind an unusual spelling.
import { randomUUID } from 'node:crypto';

import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findBlockedContent } from '../src/ai/blocklist.js';
import { findInventedNumbers } from '../src/ai/grounding.js';
import { createApp } from '../src/app.js';
import { initDb } from '../src/db/initDb.js';
import { pool } from '../src/db/pool.js';
import { createAttemptLimit } from '../src/lib/attemptLimit.js';
import { signToken } from '../src/lib/tokens.js';
import { createMatch, deleteTestData } from './helpers.js';

const app = createApp();

beforeAll(async () => {
  await initDb();
});

afterAll(async () => {
  await deleteTestData();
  await pool.end();
});

describe('guessing a password', () => {
  const guess = (email: string) =>
    request(app).post('/api/auth/login').send({ email, password: 'wrong' });

  it('is stopped after 10 wrong ones, even if they all arrive together', async () => {
    const email = `test-${randomUUID()}@example.com`;
    const replies = await Promise.all(Array.from({ length: 15 }, () => guess(email)));

    const statuses = replies.map(({ status }) => status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(5);
  });

  it('for one account does not lock another', async () => {
    expect((await guess(`test-${randomUUID()}@example.com`)).status).toBe(401);
  });
});

describe('createAttemptLimit', () => {
  it('counts each key on its own and forgets after the window', async () => {
    const limit = createAttemptLimit(2, 40);
    limit.add('a');
    expect(limit.getWaitMs('a')).toBe(0);
    limit.add('a');
    expect(limit.getWaitMs('a')).toBeGreaterThan(0);
    expect(limit.getWaitMs('b')).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(limit.getWaitMs('a')).toBe(0);
  });
});

describe('security headers', () => {
  it.each(['/api/health', '/api/nothing-here'])('are on %s', async (url) => {
    const { headers } = await request(app).get(url);
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-powered-by']).toBeUndefined();
  });
});

describe('forged admin tokens', () => {
  const claims = { sub: randomUUID(), email: 'a@example.com', name: 'A', role: 'admin', iss: 'krikbuzz-live' };
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const fanToken = signToken({ id: claims.sub, email: claims.email, name: 'A', role: 'fan' });
  const [header, , signature] = fanToken.split('.');

  it.each([
    ['without a signature', `${encode({ alg: 'none' })}.${encode(claims)}.`],
    ['with a changed role', `${header}.${encode(claims)}.${signature}`],
    ['signed with another secret', jwt.sign(claims, 'some-other-secret')],
  ])('%s get 401', async (_name, token) => {
    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .auth(token, { type: 'bearer' })
      .send({});
    expect(res.status).toBe(401);
  });
});

describe('impossible wickets', () => {
  const admin = signToken({ id: randomUUID(), email: 'a@example.com', name: 'A', role: 'admin' });
  const bowl = async (extraType: string, wicketType: string) =>
    request(app)
      .post(`/api/matches/${await createMatch()}/simulate`)
      .auth(admin, { type: 'bearer' })
      .send({ extra_type: extraType, wicket: true, wicket_type: wicketType });

  it.each([['wide', 'bowled'], ['no_ball', 'caught'], ['leg_bye', 'lbw']])('refuses %s and %s', async (extra, wicket) => {
    expect((await bowl(extra, wicket)).status).toBe(400);
  });

  it.each([['wide', 'stumped'], ['no_ball', 'run_out']])('accepts %s and %s', async (extra, wicket) => {
    expect((await bowl(extra, wicket)).status).toBe(201);
  });
});

describe('findInventedNumbers', () => {
  const facts = { runs: 45, wickets: 2, target: 120 };

  it.each([
    ['He has 45 runs and 2 wickets', []],
    ['He has forty-five runs and Two wickets', []],
    ['उसने ४५ रन बनाए', []],
    ['The only one left', []],
    ['He has fifty-two runs', [52]],
    ['He has fifty two runs', [52]],
    ['A ninety from him', [90]],
    ['उसने ५२ रन बनाए', [52]],
    ['৪৫ রান', [Number.NaN]],
  ])('in "%s" finds %j', (text, invented) => {
    expect(findInventedNumbers(text, facts)).toEqual(invented);
  });
});

describe('the word filter', () => {
  it.each(['fck you', 'your an idiot', 'ur a total loser', 'shut up idiot'])('blocks "%s"', (text) => {
    expect(findBlockedContent(text)).toEqual(expect.any(String));
  });

  it.each(['your dog is cute', 'your useless team lost again', 'what a stupid shot', 'shut up and take my money'])(
    'lets "%s" through',
    (text) => {
      expect(findBlockedContent(text)).toBeUndefined();
    },
  );
});
