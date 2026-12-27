// Guessing how many runs the next over brings, how earlier guesses turned out, and the ranking.
// App.tsx shows it as the "Predict" view.
// Critical rule: the view always asks about the over that is really still open (openOver.ts). If
// the first ball lands while the fan is choosing, the server refuses the guess and says so.
import { useState } from 'react';

import type { Ball, FinishedOver, LeaderboardEntry, PastPrediction, Scorecard } from '../api/types';
import { usePastPredictions } from '../hooks/usePastPredictions';
import type { SessionControls } from '../hooks/useSession';
import { getCurrentGame, getFinishedOvers, hasWholeGame } from '../match/gameStats';
import type { OpenOver } from '../match/openOver';
import { plural } from '../match/teams';
import { LoadingLines } from '../ui/Notes';
import { Leaderboard } from './Leaderboard';
import { PredictForm } from './PredictForm';

const EXACT_POINTS = 10;

interface PredictViewProps {
  matchId: string;
  scorecard: Scorecard | null;
  balls: Ball[];
  openOver: OpenOver | null;
  finishedOver: FinishedOver | null;
  leaderboard: LeaderboardEntry[] | null;
  hasLoadError: boolean;
  onRetryLoad: () => void;
  session: SessionControls;
  onLogIn: () => void;
}

function describeResult({ isScored, isCurrentGame, points }: PastPrediction): string {
  // A side can be all out before the over was bowled. Such a guess is never scored.
  if (!isScored) return isCurrentGame ? 'waiting' : 'not bowled';
  if (points === EXACT_POINTS) return 'exact, 10 points';
  return points > 0 ? 'close, 3 points' : 'missed';
}

function PastPredictions({ predictions }: { predictions: PastPrediction[] }) {
  return (
    <section aria-label="Your predictions">
      <h2 className="pb-1.5 text-2xl font-semibold">Your guesses</h2>
      <ul>
        {predictions.map((guess, index) => (
          <li key={index} className="figures flex items-baseline gap-4 border-t border-rule py-2">
            <span className="min-w-0 flex-1">
              Over {guess.over}, {guess.innings === 1 ? 'first' : 'second'} innings
            </span>
            <span className="font-semibold">{guess.bucket}</span>
            <span className={`w-32 text-right ${guess.points > 0 ? 'font-semibold' : 'text-ink-soft'}`}>
              {describeResult(guess)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** In the last over of a match there is nothing left to guess, and the view says so. */
export function PredictView(props: PredictViewProps) {
  const { matchId, scorecard, balls, openOver, finishedOver, leaderboard, session } = props;
  const [savedCount, setSavedCount] = useState(0);
  const predictions = usePastPredictions(matchId, session, finishedOver, savedCount);

  if (!scorecard) return <LoadingLines count={6} label="Loading the predictions" />;

  const lockedGuess = predictions.find(
    (guess) =>
      guess.isCurrentGame && guess.innings === openOver?.innings && guess.over === openOver.over,
  );
  // With only a part of the match, the first over we have could be cut off and its sum too low.
  // Then the ruler stays empty until the rest has been loaded.
  const game = getCurrentGame(balls);
  const finishedOvers = hasWholeGame(game, scorecard) ? getFinishedOvers(game) : [];

  return (
    <div className="space-y-12">
      {openOver ? (
        <PredictForm
          key={`${openOver.innings}-${openOver.over}`}
          matchId={matchId}
          openOver={openOver}
          finishedOvers={finishedOvers}
          lockedBucket={lockedGuess?.bucket ?? null}
          onSaved={() => setSavedCount((count) => count + 1)}
          session={session}
          onLogIn={props.onLogIn}
        />
      ) : (
        <div>
          <h2 className="text-3xl leading-tight font-semibold">This match is almost over</h2>
          <p className="mt-1.5 text-ink-soft">
            No over is left to guess. It goes on with the first ball of the next match.
          </p>
        </div>
      )}

      {finishedOver ? (
        <p role="status">
          Over {finishedOver.over} brought {plural(finishedOver.actualRuns, 'run')}, so{' '}
          <strong className="font-semibold">{finishedOver.actualBucket}</strong> was right.
        </p>
      ) : null}
      {predictions.length > 0 ? <PastPredictions predictions={predictions} /> : null}
      <Leaderboard entries={leaderboard} ownUserId={session.user?.id} hasError={props.hasLoadError} onRetry={props.onRetryLoad} />
    </div>
  );
}
