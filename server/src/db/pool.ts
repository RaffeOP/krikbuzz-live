// Owns the one Postgres connection pool shared by the whole server.
// Routes call `pool.query(sql, params)`; code that needs a transaction takes a
// client with `pool.connect()` and must release it afterwards.
// Critical rule: user input is always passed in `params` ($1, $2...), never
// glued into the SQL string, which is what rules out SQL injection.
import pg from 'pg';

import { config } from '../config.js';

// Ten is plenty for one server process and stays well under Neon's connection limit even with
// two instances running.
const MAX_CONNECTIONS = 10;

// Usually a connection opens in a fraction of a second. Now and then an attempt hangs, and the
// query that asked for it waits along, even if another connection becomes free. The limit is
// below the 12 seconds after which the app gives up on a silent server and connects again.
const CONNECT_TIMEOUT_MS = 10_000;
const QUERY_TIMEOUT_MS = 15_000;

// Neon hands out URLs with sslmode=require. The pg driver currently treats that
// as "encrypt and verify the certificate", but has announced that its next major
// version will stop verifying. Asking for verify-full by name keeps the strict
// check. A local database URL without sslmode is left as it is.
function withVerifiedTls(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  if (url.searchParams.get('sslmode') === 'require') {
    url.searchParams.set('sslmode', 'verify-full');
  }
  return url.toString();
}

export const pool = new pg.Pool({
  connectionString: withVerifiedTls(config.databaseUrl),
  max: MAX_CONNECTIONS,
  // 0 = never close an idle connection. See openAllConnections().
  idleTimeoutMillis: 0,
  keepAlive: true,
  connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  query_timeout: QUERY_TIMEOUT_MS,
});

// Neon closes idle connections when it goes to sleep, and pg reports that as an
// 'error' event on the pool. Node crashes the process on an 'error' event nobody
// listens to, so this handler is what keeps the server up. The pool has already
// thrown the dead connection away and opens a new one for the next query.
pool.on('error', (err) => {
  console.warn('Idle Postgres connection dropped:', err.message);
});

/**
 * Opens all connections before the first fans arrive. index.ts calls it at startup.
 *
 * The pool would otherwise open them only when they are needed, which is exactly when hundreds
 * of fans connect at the start of a match, and some of them would have to wait for it. The pool
 * gives every query that runs at the same time a connection of its own, so ten queries are
 * enough. A failed one does not matter: the pool tries again when it needs it.
 */
export async function openAllConnections(): Promise<void> {
  await Promise.allSettled(
    Array.from({ length: MAX_CONNECTIONS }, () => pool.query('SELECT pg_sleep(0.2)')),
  );
}
