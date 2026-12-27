// Runs several queries as one all-or-nothing step.
// initDb.ts uses it to set up the tables, and ballCommit.ts to store a ball.
// Critical rule: every query inside must go through the `client` that is passed in.
// A plain pool.query() would run on another connection, outside the transaction.
import type { PoolClient } from 'pg';

import { pool } from './pool.js';

/**
 * Commits if `work` succeeds and returns its result. If `work` throws, everything
 * it did is undone and the same error is thrown on to the caller.
 */
export async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let brokenConnection: Error | undefined;

  // Neon may cut a connection at any moment, for example when it moves the database. The query
  // that is running then fails, which is handled below. But the connection also sends an 'error'
  // event, and Node stops the whole server if nobody listens to that.
  const rememberBroken = (err: Error): void => {
    brokenConnection = err;
  };
  client.on('error', rememberBroken);

  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    // If ROLLBACK fails too, the connection itself is gone. Postgres undoes the work
    // by itself in that case, but the connection must not be used again.
    await client.query('ROLLBACK').catch((rollbackErr: Error) => {
      brokenConnection = rollbackErr;
    });
    throw err;
  } finally {
    // Gives the connection back to the pool. Passing an error makes the pool throw
    // the connection away instead of handing it to the next query.
    client.off('error', rememberBroken);
    client.release(brokenConnection);
  }
}
