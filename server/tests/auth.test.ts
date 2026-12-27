// Checks the auth contract end to end: real routes, real middleware, real Postgres.
// Supertest calls the app directly, so no port is opened.
// The database is the one from .env, so every account made here uses a random
// @example.com address, and exactly those accounts are deleted at the end.
import { randomUUID } from 'node:crypto';

import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { initDb } from '../src/db/initDb.js';
import { pool } from '../src/db/pool.js';
import { requireAdmin, requireAuth } from '../src/middleware/auth.js';

const app = createApp();
const createdEmails: string[] = [];

function newFan() {
  const email = `test-${randomUUID()}@example.com`;
  createdEmails.push(email);
  return { email, password: 'Cover-drive-4', name: 'Test Fan' };
}

async function logIn(email: string, password: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.token;
}

beforeAll(async () => {
  await initDb();
});

afterAll(async () => {
  await pool.query('DELETE FROM users WHERE email = ANY($1)', [createdEmails]);
  await pool.end();
});

describe('GET /api/health', () => {
  it('answers 200 with status ok', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /api/auth/signup', () => {
  it('creates a fan and returns a token and the user', async () => {
    const fan = newFan();

    const res = await request(app).post('/api/auth/signup').send(fan);

    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    // toEqual is exact, so this also proves no password hash is sent back.
    expect(res.body.user).toEqual({
      id: expect.any(String),
      email: fan.email,
      name: fan.name,
      role: 'fan',
    });
  });

  it('stores a bcrypt hash instead of the password', async () => {
    const fan = newFan();
    await request(app).post('/api/auth/signup').send(fan);

    const { rows } = await pool.query('SELECT password_hash FROM users WHERE email = $1', [
      fan.email,
    ]);

    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$10\$/);
  });

  it('ignores a role sent by the client', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...newFan(), role: 'admin' });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
  });

  it('rejects an email that is already registered with 409, whatever its casing', async () => {
    const fan = newFan();
    await request(app).post('/api/auth/signup').send(fan);

    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...fan, email: fan.email.toUpperCase() });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('lets only one of two simultaneous signups with the same email through', async () => {
    const fan = newFan();

    const responses = await Promise.all([
      request(app).post('/api/auth/signup').send(fan),
      request(app).post('/api/auth/signup').send(fan),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it.each([
    ['a malformed email', { email: 'not-an-email' }, 'email'],
    ['a short password', { password: '12345' }, 'password'],
    ['a password longer than bcrypt can read', { password: 'x'.repeat(73) }, 'password'],
    ['a blank name', { name: '   ' }, 'name'],
  ])('rejects %s with 400 and names the field', async (_label, badField, field) => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...newFan(), ...badField });

    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ field, issue: expect.any(String) }]);
  });

  it('answers broken JSON with 400', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .set('Content-Type', 'application/json')
      .send('{"email":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('POST /api/auth/login', () => {
  it('logs a seeded fan in', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'fan@krikbuzz.live', password: 'Fan@123' });

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toEqual({
      id: expect.any(String),
      email: 'fan@krikbuzz.live',
      name: 'Demo Fan',
      role: 'fan',
    });
  });

  it('gives a wrong password and an unknown email the same 401', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'fan@krikbuzz.live', password: 'Wrong@123' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: `nobody-${randomUUID()}@example.com`, password: 'Wrong@123' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('rejects a missing password with 400', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'fan@krikbuzz.live' });

    expect(res.status).toBe(400);
  });
});

describe('requireAuth and requireAdmin', () => {
  // A tiny app with one admin-only route, so the middleware is tested by itself and
  // the real API does not need a route that exists only for tests.
  const guardedApp = express();
  guardedApp.get('/admin-only', requireAuth, requireAdmin, (req, res) => {
    res.json({ role: req.user?.role });
  });

  it('lets an admin through', async () => {
    const token = await logIn('admin@krikbuzz.live', 'Admin@123');

    const res = await request(guardedApp).get('/admin-only').auth(token, { type: 'bearer' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ role: 'admin' });
  });

  it('stops a fan with 403', async () => {
    const token = await logIn('fan@krikbuzz.live', 'Fan@123');

    const res = await request(guardedApp).get('/admin-only').auth(token, { type: 'bearer' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ADMIN_ONLY');
  });

  it('stops a request without a token with 401', async () => {
    const res = await request(guardedApp).get('/admin-only');

    expect(res.status).toBe(401);
  });

  // Each token claims to be an admin and is wrong in exactly one way.
  const adminClaims = { sub: randomUUID(), email: 'x@example.com', name: 'X', role: 'admin' };
  const issuer = 'krikbuzz-live';

  it.each([
    [
      'signed with another secret',
      jwt.sign(adminClaims, 'a-different-secret-that-is-long-enough', { issuer, expiresIn: '1h' }),
    ],
    ['already expired', jwt.sign(adminClaims, config.jwtSecret, { issuer, expiresIn: '-1s' })],
    [
      'carrying an unknown role',
      jwt.sign({ ...adminClaims, role: 'owner' }, config.jwtSecret, { issuer, expiresIn: '1h' }),
    ],
  ])('stops a token %s with 401', async (_label, token) => {
    const res = await request(guardedApp).get('/admin-only').auth(token, { type: 'bearer' });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });
});

describe('initDb', () => {
  it('can run again without duplicating the demo match or the test logins', async () => {
    await initDb();

    const matches = await pool.query("SELECT title FROM matches WHERE id = 'demo'");
    const users = await pool.query(
      "SELECT email, role FROM users WHERE email LIKE '%@krikbuzz.live' ORDER BY email",
    );

    expect(matches.rows).toEqual([{ title: 'India XI vs Australia XI' }]);
    expect(users.rows).toEqual([
      { email: 'admin@krikbuzz.live', role: 'admin' },
      { email: 'fan2@krikbuzz.live', role: 'fan' },
      { email: 'fan@krikbuzz.live', role: 'fan' },
    ]);
  });
});
