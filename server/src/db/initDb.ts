// Prepares the database: creates the tables, then adds the demo match and the
// three test logins. index.ts calls initDb() on every start, before the server
// accepts requests, and the tests call it before they run.
// Critical rule: it must be safe to run any number of times. A restart must
// never wipe data, duplicate a row or overwrite something already there.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { PoolClient } from 'pg';

import { config } from '../config.js';
import { hashPassword } from '../lib/passwords.js';
import { inTransaction } from './transaction.js';

// Any fixed number works, as long as every copy of this server uses the same one.
const INIT_LOCK_ID = 20261227;

// These logins are published in the README so anyone can try the app. They are
// demo accounts on purpose, which is why the passwords are in source code.
const SEED_USERS = [
  { email: 'admin@krikbuzz.live', name: 'Match Admin', password: 'Admin@123', role: 'admin' },
  { email: 'fan@krikbuzz.live', name: 'Demo Fan', password: 'Fan@123', role: 'fan' },
  { email: 'fan2@krikbuzz.live', name: 'Second Fan', password: 'Fan@123', role: 'fan' },
];

/**
 * Runs schema.sql, but only if this exact version of the file has not been run before.
 *
 * Every statement in it is safe to repeat, yet repeating it on each start is not harmless:
 * ALTER TABLE locks the whole table even when there is nothing to change. During a deploy
 * the old server is still serving fans, and those locks can deadlock with its queries. So
 * we store a fingerprint of the file and skip it on every later start.
 */
async function applySchema(client: PoolClient, schemaSql: string): Promise<void> {
  const fingerprint = createHash('sha256').update(schemaSql).digest('hex');

  await client.query(
    `CREATE TABLE IF NOT EXISTS applied_schemas (
       fingerprint text PRIMARY KEY,
       applied_at  timestamptz DEFAULT now()
     )`,
  );
  const { rowCount } = await client.query('SELECT 1 FROM applied_schemas WHERE fingerprint = $1', [
    fingerprint,
  ]);
  if (rowCount) return;

  await client.query(schemaSql);
  await client.query('INSERT INTO applied_schemas (fingerprint) VALUES ($1)', [fingerprint]);
}

async function seedDemoMatch(client: PoolClient): Promise<void> {
  // ON CONFLICT DO NOTHING: if the match is already there, leave it untouched so
  // a restart does not reset its innings.
  await client.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs_limit)
     VALUES ('demo', 'India XI vs Australia XI', 'India XI', 'Australia XI', $1)
     ON CONFLICT (id) DO NOTHING`,
    [config.demoOversPerInnings],
  );
}

async function seedUsers(client: PoolClient): Promise<void> {
  // Hashing a password is slow by design. Checking who already exists first means
  // only the very first start pays for it, and later starts stay quick.
  const existing = await client.query<{ email: string }>(
    'SELECT email FROM users WHERE email = ANY($1)',
    [SEED_USERS.map((user) => user.email)],
  );
  const existingEmails = new Set(existing.rows.map((row) => row.email));

  for (const user of SEED_USERS) {
    if (existingEmails.has(user.email)) continue;

    await client.query(
      `INSERT INTO users (email, name, password_hash, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING`,
      [user.email, user.name, await hashPassword(user.password), user.role],
    );
  }
}

/**
 * Creates any missing tables and seed rows, all in one transaction, so a failure
 * halfway leaves the database exactly as it was. Throws if the database cannot be
 * reached; the caller decides what to do, and index.ts refuses to start.
 */
export async function initDb(): Promise<void> {
  // The build copies schema.sql next to the compiled file, so this path works
  // from both src/db and dist/db.
  const schemaSql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');

  try {
    await inTransaction(async (client) => {
      // If two servers start together, both could see "no table yet" and both try
      // to create it, and Postgres would fail one of them. This lock makes the
      // second server wait for the first to finish. It is released automatically
      // when the transaction ends, even if the server crashes.
      await client.query('SELECT pg_advisory_xact_lock($1)', [INIT_LOCK_ID]);

      await applySchema(client, schemaSql);
      await seedDemoMatch(client);
      await seedUsers(client);
    });
  } catch (err) {
    throw new Error('Database setup failed', { cause: err });
  }
}
