// The fan's own guesses, for the list "Your guesses" and to know what is already locked in.
// PredictView.tsx uses it. The list is loaded again after each new guess and each finished over,
// because those are the only moments when it can change.
// Critical rule: an answer that arrives after a newer request, or after logging out, is ignored.
import { useEffect, useState } from 'react';

import type { FinishedOver, PastPrediction } from '../api/types';
import type { SessionControls } from './useSession';

/** Returns the latest guesses, newest first. Empty while loading and for visitors without a login. */
export function usePastPredictions(
  matchId: string,
  session: SessionControls,
  finishedOver: FinishedOver | null,
  savedCount: number,
): PastPrediction[] {
  const { user, callApi } = session;
  const [predictions, setPredictions] = useState<PastPrediction[]>([]);

  useEffect(() => {
    if (!user) {
      setPredictions([]);
      return;
    }
    // If another request has started meanwhile, the answer of this one is out of date.
    let isCurrent = true;
    callApi<{ predictions: PastPrediction[] }>(`/matches/${matchId}/predictions`)
      .then((result) => {
        if (isCurrent) setPredictions(result.predictions);
      })
      // The list keeps what it had and is loaded again after the next over.
      .catch((err: unknown) => console.warn('Could not load past predictions:', err));
    return () => {
      isCurrent = false;
    };
  }, [matchId, user, callApi, finishedOver, savedCount]);

  return predictions;
}
