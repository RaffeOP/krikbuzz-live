// "Behind the score": what this browser measures about its live connection, and how the parts it
// cannot see are built. The connection status on the scoreboard opens it.
// Critical rule: measured values and explanations are kept apart. A number appears only if this
// page measured it. How the servers talk to each other through Redis cannot be seen from here,
// so that is described and not dressed up as a reading.
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { request } from '../api/client';
import type { ConnectionStatus, Telemetry } from '../hooks/useMatchSocket';
import { plural } from '../match/teams';
import { Dialog } from './Dialog';

const REFRESH_MS = 250;
// Every version of the app has a cache of its own (public/sw.js). They all start like this.
const APP_CACHE_PREFIX = 'krikbuzz-app';

interface TelemetryDialogProps {
  status: ConnectionStatus;
  lastSeq: number;
  telemetry: Telemetry;
  onClose: () => void;
}

/** Time for one small request to the server and back. Undefined while waiting, null if it failed. */
function useRoundTrip(): number | null | undefined {
  const [ms, setMs] = useState<number | null>();
  useEffect(() => {
    const startedAt = performance.now();
    request('/health').then(
      () => setMs(Math.round(performance.now() - startedAt)),
      () => setMs(null),
    );
  }, []);
  return ms;
}

/** How many files of the app are stored for offline use. 0 in development. */
function useStoredFileCount(): number | undefined {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    // `caches` only exists on https and localhost.
    if (!('caches' in window)) {
      setCount(0);
      return;
    }
    async function countFiles(): Promise<number> {
      const name = (await caches.keys()).find((key) => key.startsWith(APP_CACHE_PREFIX));
      if (!name) return 0;
      const cache = await caches.open(name);
      return (await cache.keys()).length;
    }
    countFiles().then(setCount, () => setCount(0));
  }, []);
  return count;
}

function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function Reading({ label, value, note }: { label: string; value: ReactNode; note: string }) {
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-4 border-t border-rule py-2.5">
      <dt className="font-medium">{label}</dt>
      <dd className="figures text-right font-semibold">{value}</dd>
      <dd className="col-span-2 text-base text-ink-soft">{note}</dd>
    </div>
  );
}

function Explanation({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="font-semibold">{title}</h4>
      <p className="text-ink-soft">{children}</p>
    </div>
  );
}

const inSeconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Readings that count up while the dialog is open, and below them three short explanations. */
export function TelemetryDialog({ status, lastSeq, telemetry, onClose }: TelemetryDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const roundTrip = useRoundTrip();
  const storedFiles = useStoredFileCount();
  const now = useNow();
  const { catchUp, connectionCount, lastBallAt, ballGapMs } = telemetry;

  let roundTripText = 'Measuring';
  if (roundTrip === null) roundTripText = 'No answer';
  else if (roundTrip !== undefined) roundTripText = `${roundTrip} ms`;

  return (
    <Dialog title="Behind the score" dialogRef={dialogRef} onClose={onClose}>
      <h3 className="mt-5 pb-2 text-xl font-semibold">Measured in this browser</h3>
      <dl>
        <Reading
          label="Newest ball"
          value={`number ${lastSeq}`}
          note="Goes up by 1 with every ball and never starts again"
        />
        <Reading
          label="It arrived"
          value={lastBallAt ? `${inSeconds(Math.max(0, now - lastBallAt))} ago` : 'Waiting'}
          note={ballGapMs ? `${inSeconds(ballGapMs)} after the one before` : 'The gap shows after two live balls'}
        />
        <Reading
          label="Caught up on connecting"
          value={catchUp ? plural(catchUp.ballCount, 'ball') : 'Not yet'}
          note={catchUp ? `Asked for everything after number ${catchUp.since}` : 'Happens on every connect'}
        />
        <Reading
          label="Connection"
          value={status === 'live' ? 'WebSocket open' : 'Not connected'}
          note={`Opened ${plural(connectionCount, 'time')} since you came to this page`}
        />
        <Reading
          label="To the server and back"
          value={roundTripText}
          note="One request to /api/health when you opened this"
        />
        <Reading
          label="Stored for offline use"
          value={storedFiles ? plural(storedFiles, 'file') : 'Not stored'}
          note={storedFiles ? 'The app and the last score are on this device' : 'Only the last score is on this device'}
        />
      </dl>

      <h3 className="mt-6 pb-2 text-xl font-semibold">How it is built</h3>
      <div className="space-y-4">
        <Explanation title="Catching up without a gap">
          The server marks a returning fan as &quot;replaying&quot; before it reads the missed balls
          from Postgres. Balls bowled in that moment wait in a buffer, so none is lost and none
          arrives twice.
        </Explanation>
        <Explanation title="Several servers, one match">
          Each server sends a new ball straight to its own fans and passes it to the other servers
          through Redis. If Redis is down, a server that notices a missing number reads that ball
          from Postgres.
        </Explanation>
        <Explanation title="Answers without invented numbers">
          Totals are worked out in code before the AI sees them. Afterwards every number in its
          answer is looked up in the match data. If one is not there, the answer is thrown away.
        </Explanation>
      </div>
    </Dialog>
  );
}
