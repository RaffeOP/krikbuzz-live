// Starts the server. `npm run dev` and `npm start` both run this file.
// Critical rule: the order. The database is ready before the port opens, so no request
// arrives before the tables exist. On shutdown everything stops in reverse: no new
// balls, then no more fans, then the Redis and database connections they relied on.
import { createServer } from 'node:http';

import { createApp } from './app.js';
import { config } from './config.js';
import { startSimulator } from './cricket/simulator.js';
import { initDb } from './db/initDb.js';
import { openAllConnections, pool } from './db/pool.js';
import { finishBackgroundWork } from './lib/background.js';
import { matchBus } from './realtime/redisBus.js';
import { attachWsHub } from './realtime/wsHub.js';

// How long open requests get to finish after we are told to stop.
const SHUTDOWN_GRACE_MS = 10_000;

async function start(): Promise<void> {
  await initDb();
  await openAllConnections();

  // We do not wait for Redis. It only links several servers together, and this one can
  // serve its own fans without it. The bus keeps retrying in the background.
  matchBus.connect().then(
    () => console.log(config.redisUrl ? 'Redis pub/sub connected' : 'Running without Redis'),
    (err: Error) => console.warn('Redis is not reachable yet, will keep trying:', err.message),
  );

  // We create the HTTP server ourselves instead of calling app.listen() because the
  // WebSocket hub has to share this same server, and so the same port.
  const server = createServer(createApp());
  const wsHub = attachWsHub(server, matchBus);

  // Without this, a port that is already in use would surface as a bare stack trace.
  server.on('error', (err) => {
    console.error(`HTTP server error on port ${config.port}:`, err.message);
    process.exit(1);
  });

  server.listen(config.port, () => {
    console.log(`Krikbuzz Live is running on http://localhost:${config.port}`);
  });

  const simulator = startSimulator();

  async function shutDown(): Promise<void> {
    // If something hangs, leave anyway. unref() means this timer alone does not keep the
    // process alive when everything closed in time.
    setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();

    await simulator.stop();
    wsHub.close();
    // Stops taking new requests and waits for the open ones to finish.
    await new Promise((resolve) => server.close(resolve));
    // The last commentary line still needs Redis and the database.
    await finishBackgroundWork();
    await matchBus.close();
    // With nothing left to do after this, Node exits by itself.
    await pool.end();
  }

  // Hosts send SIGTERM before replacing a running version; Ctrl+C sends SIGINT.
  const onStopSignal = (): void => {
    shutDown().catch((err: unknown) => {
      console.error('Shutdown did not finish cleanly:', err);
      process.exit(1);
    });
  };
  process.once('SIGTERM', onStopSignal);
  process.once('SIGINT', onStopSignal);
}

start().catch((err: unknown) => {
  console.error('Krikbuzz Live could not start:', err);
  process.exit(1);
});
