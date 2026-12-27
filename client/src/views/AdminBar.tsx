// Lets an admin bowl a ball by hand. App.tsx shows it above the feed, and only to admins.
// It is handy for showing a wicket or a six without waiting for one.
// Critical rule: hiding it is a courtesy, not protection. The server checks the role on every
// request and answers 403 to everyone else.
import { useState } from 'react';

import { getErrorMessage } from '../api/client';
import type { SessionControls } from '../hooks/useSession';
import { QUIET_BUTTON } from '../ui/buttons';
import { ErrorNote } from '../ui/Notes';

// An empty body lets the server choose what happens on the ball.
const BALLS: { label: string; body: object }[] = [
  { label: 'Random', body: {} },
  { label: 'Dot', body: { runs: 0 } },
  { label: 'Single', body: { runs: 1 } },
  { label: 'Four', body: { runs: 4 } },
  { label: 'Six', body: { runs: 6 } },
  { label: 'Wicket', body: { wicket: true } },
  { label: 'Wide', body: { extra_type: 'wide' } },
  { label: 'No-ball', body: { extra_type: 'no_ball' } },
  { label: 'Bye', body: { extra_type: 'bye' } },
  { label: 'Leg bye', body: { extra_type: 'leg_bye' } },
];

/** One button per kind of ball. They are switched off while a ball is being bowled. */
export function AdminBar({ matchId, session }: { matchId: string; session: SessionControls }) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function simulate(body: object): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      // The ball itself reaches this page over the live connection, like for every fan.
      await session.callApi(`/matches/${matchId}/simulate`, body);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section aria-label="Simulate a ball" className="pb-8">
      <h2 className="pb-2 font-semibold">Simulate a ball</h2>
      <div className="flex flex-wrap gap-1.5">
        {BALLS.map(({ label, body }) => (
          <button key={label} type="button" disabled={isBusy} onClick={() => void simulate(body)} className={QUIET_BUTTON}>
            {label}
          </button>
        ))}
      </div>
      {error ? <div className="mt-2"><ErrorNote message={error} /></div> : null}
    </section>
  );
}
