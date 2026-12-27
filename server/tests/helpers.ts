// Shared helpers for tests that need a match or a WebSocket fan.
// Every test uses its own throwaway match, never `demo`: a running server bowls the demo
// match in the same database, and its balls would get mixed up with ours.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import WebSocket from 'ws';

import { createApp } from '../src/app.js';
import { type BallInput, commitBall } from '../src/cricket/ballCommit.js';
import { pool } from '../src/db/pool.js';
import { finishBackgroundWork } from '../src/lib/background.js';
import { signToken } from '../src/lib/tokens.js';
import type { BallEvent, MatchEvent } from '../src/realtime/events.js';

const POLL_MS = 10;
const DEFAULT_WAIT_MS = 10_000;

const createdMatchIds: string[] = [];
const createdUserIds: string[] = [];

export const dotBall: BallInput = {
  runs: 0,
  extras: 0,
  extra_type: null,
  wicket: false,
  wicket_type: null,
};

export async function createMatch(oversLimit = 10): Promise<string> {
  const id = `test-${randomUUID()}`;
  createdMatchIds.push(id);
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs_limit)
     VALUES ($1, 'Test match', 'India XI', 'Australia XI', $2)`,
    [id, oversLimit],
  );
  return id;
}

/**
 * Adds a fan straight to the database and logs them in. Skips the signup route, which has
 * its own tests and spends most of its time hashing the password.
 */
export async function createFan(name = 'Test Fan') {
  const id = randomUUID();
  const email = `test-${id}@example.com`;
  createdUserIds.push(id);
  await pool.query(
    `INSERT INTO users (id, email, name, password_hash, role)
     VALUES ($1, $2, $3, 'cannot-log-in', 'fan')`,
    [id, email, name],
  );
  return { id, name, token: signToken({ id, email, name, role: 'fan' }) };
}

/** Deletes what createMatch and createFan made. Balls, guesses and messages go with them. */
export async function deleteTestData(): Promise<void> {
  await finishBackgroundWork();
  await pool.query('DELETE FROM matches WHERE id = ANY($1)', [createdMatchIds]);
  await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
}

/** Whole numbers from `from` up to and including `to`. */
export function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

/** Bowls dot balls one after the other. */
export async function bowl(matchId: string, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await commitBall(matchId, dotBall);
}

/** Starts the app on any free port. */
export async function listen(): Promise<{ server: Server; port: number }> {
  const server = createServer(createApp());
  server.listen(0);
  await once(server, 'listening');
  return { server, port: (server.address() as AddressInfo).port };
}

export async function waitFor(isDone: () => boolean, timeoutMs = DEFAULT_WAIT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for a condition');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Connects like the app would and records every message in the order it arrives. */
export async function connectFan(port: number, query: string, options?: WebSocket.ClientOptions) {
  const socket = new WebSocket(`ws://localhost:${port}/ws?${query}`, options);
  const messages: MatchEvent[] = [];
  socket.on('message', (data) => messages.push(JSON.parse(data.toString())));
  await once(socket, 'open');

  const balls = () => messages.filter((message): message is BallEvent => message.type === 'ball');
  return { socket, messages, balls, seqs: () => balls().map((ball) => ball.seq) };
}
