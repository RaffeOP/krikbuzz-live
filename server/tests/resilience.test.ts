// Checks what happens when things go wrong around us: the database cuts a connection, a login
// outlives its account, too many people arrive at once, or a request makes no sense.
import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';
import { initDb } from '../src/db/initDb.js';
import { pool } from '../src/db/pool.js';
import { inTransaction } from '../src/db/transaction.js';
import { signToken } from '../src/lib/tokens.js';
import { createTurnQueue, QueueFullError } from '../src/lib/turnQueue.js';
import { createMatch, deleteTestData } from './helpers.js';

const app = createApp();

beforeAll(async () => {
  await initDb();
});

afterAll(async () => {
  await deleteTestData();
  await pool.end();
});

describe('a database connection that is cut during a transaction', () => {
  it('fails that transaction only, and the next one works', async () => {
    const broken = inTransaction(async (client) => {
      const { rows } = await client.query('SELECT pg_backend_pid() AS id');
      // Cuts our own connection from outside, which is what a restart of the database does.
      await pool.query('SELECT pg_terminate_backend($1)', [rows[0].id]);
      await client.query('SELECT pg_sleep(1)');
    });

    // Without a listener for the 'error' event this would not reject but end the process.
    await expect(broken).rejects.toThrow();
    const result = await inTransaction((client) => client.query('SELECT 1 AS one'));
    expect(result.rows).toEqual([{ one: 1 }]);
  });
});

describe('a valid login whose account is gone', () => {
  const token = signToken({ id: randomUUID(), email: 'gone@example.com', name: 'Gone', role: 'fan' });

  it.each([
    ['chat', { text: 'Hello' }],
    ['predictions', { innings: 1, over: 2, bucket: '0-5' }],
  ])('gets 401 from %s, so the app asks for a new login', async (route, body) => {
    const matchId = await createMatch();
    const res = await request(app)
      .post(`/api/matches/${matchId}/${route}`)
      .auth(token, { type: 'bearer' })
      .send(body);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ACCOUNT_GONE');
  });
});

describe('requests that make no sense', () => {
  it.each([
    '/api/matches/demo/balls?since=99999999999',
    '/api/matches/demo/balls?since=-1',
    '/api/matches/demo/balls?since=1.5',
    '/api/matches/de%00mo/balls',
    '/api/matches/%E0%A4%A/balls',
  ])('answers %s with 400', async (url) => {
    expect((await request(app).get(url)).status).toBe(400);
  });
});

describe('names that others will see', () => {
  const signUp = (name: string) =>
    request(app)
      .post('/api/auth/signup')
      // The password is too short on purpose, so that no account is ever created here.
      .send({ email: `test-${randomUUID()}@example.com`, password: 'x', name });
  const nameProblem = async (name: string) => {
    const { body } = await signUp(name);
    return body.error.details.find((detail: { field: string }) => detail.field === 'name')?.issue;
  };

  it.each(['You Fucking Idiot', 'f u c k you', 'चूतिया', 'abc\u202Edef'])('refuses "%s"', async (name) => {
    expect(await nameProblem(name)).toEqual(expect.any(String));
  });

  it.each(['Asha', 'रोहन देशमुख', "Mary-Jane O'Neil", 'test_user+1', '李雷'])('accepts "%s"', async (name) => {
    expect(await nameProblem(name)).toBeUndefined();
  });
});

describe('createTurnQueue', () => {
  it('runs one job at a time, in order, and goes on after a failure', async () => {
    const runInTurn = createTurnQueue(10);
    const log: string[] = [];
    const job = (name: string) => async () => {
      log.push(`${name} starts`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      log.push(`${name} ends`);
      if (name === 'b') throw new Error('b failed');
      return name;
    };

    const results = await Promise.allSettled(['a', 'b', 'c'].map((name) => runInTurn(job(name))));

    expect(log).toEqual(['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });

  it('refuses more jobs than it may hold and has room again afterwards', async () => {
    const runInTurn = createTurnQueue(2);
    const accepted = [runInTurn(async () => 1), runInTurn(async () => 2)];

    await expect(runInTurn(async () => 3)).rejects.toThrow(QueueFullError);
    await Promise.all(accepted);
    await expect(runInTurn(async () => 4)).resolves.toBe(4);
  });
});
