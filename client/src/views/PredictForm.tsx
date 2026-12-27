// The question about the next over. PredictView.tsx shows it as long as an over is open.
// Critical rule: PredictView gives this form a new `key` for every over. Without that, a range
// that was picked for over 7 would still be selected when the question has moved on to over 8,
// and a fan could lock in a guess they never made.
import { type FormEvent, useState } from 'react';

import { getErrorMessage } from '../api/client';
import type { Bucket } from '../api/types';
import type { SessionControls } from '../hooks/useSession';
import type { OverTotal } from '../match/gameStats';
import type { OpenOver } from '../match/openOver';
import { plural } from '../match/teams';
import { MAIN_BUTTON } from '../ui/buttons';
import { ErrorNote } from '../ui/Notes';
import { RunsRuler } from './RunsRuler';

interface PredictFormProps {
  matchId: string;
  openOver: OpenOver;
  finishedOvers: OverTotal[];
  // What the fan has already locked in for this over.
  lockedBucket: Bucket | null;
  onSaved: () => void;
  session: SessionControls;
  onLogIn: () => void;
}

function describeClosing({ over, closesInBalls }: OpenOver): string {
  if (closesInBalls === 0) return 'Closes with the next ball.';
  const balls = plural(closesInBalls, 'more ball');
  return over === 1 ? `Open for ${balls}.` : `Over ${over - 1} is under way and locked. This one is open for ${balls}.`;
}

/** Three states: choose a range and lock it in, locked in, or log in first. */
export function PredictForm(props: PredictFormProps) {
  const { matchId, openOver, finishedOvers, lockedBucket, onSaved, session, onLogIn } = props;
  const [bucket, setBucket] = useState<Bucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  async function savePrediction(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!bucket) return;
    const { innings, over } = openOver;
    setIsSaving(true);
    setError(null);
    try {
      await session.callApi(`/matches/${matchId}/predictions`, { innings, over, bucket });
      onSaved();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form onSubmit={savePrediction} className="space-y-4">
      <fieldset>
        <legend className="text-3xl leading-tight font-semibold">
          How many runs in over {openOver.over}
          {openOver.over === 1 && openOver.innings === 2 ? ' of the chase' : ''}?
        </legend>
        <p className="mt-1.5 text-ink-soft">
          {describeClosing(openOver)} Right range: 10 points. The one next to it: 3.
        </p>
        <RunsRuler
          overs={finishedOvers}
          selected={lockedBucket ?? bucket}
          isDisabled={isSaving || lockedBucket !== null}
          onSelect={setBucket}
        />
      </fieldset>
      {error ? <ErrorNote message={error} /> : null}
      {lockedBucket ? (
        <p className="text-xl font-semibold" role="status">
          Your guess of {lockedBucket} is locked in.
        </p>
      ) : null}
      {!lockedBucket && session.user ? (
        <button type="submit" disabled={!bucket || isSaving} className={`${MAIN_BUTTON} w-full sm:w-auto`}>
          {bucket ? `Lock in ${bucket} runs` : 'Choose a range first'}
        </button>
      ) : null}
      {session.user ? null : (
        <button type="button" onClick={onLogIn} className={`${MAIN_BUTTON} w-full sm:w-auto`}>
          Log in to predict
        </button>
      )}
    </form>
  );
}
