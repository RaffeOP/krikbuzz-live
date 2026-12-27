// Keeps the latest score on the phone. It does two jobs: someone who opens the app without a
// connection still sees the last scorecard, and someone who reloads the page only needs the
// balls they missed.
// Critical rule: the seq and the score are saved together, as one entry. If they were separate
// and only one got saved, we would ask for balls after 80 while showing the score of ball 75.
import { EMPTY_MATCH, type MatchState } from './matchState';

const STORAGE_KEY = 'krikbuzz:saved-match';

// Raise this when the saved shape changes. Entries from an older version are then ignored
// instead of breaking the page.
const SAVED_VERSION = 1;
const SAVED_BALL_COUNT = 20;

type SavedMatch = Pick<MatchState, 'match' | 'lastSeq' | 'scorecard' | 'balls' | 'summary'>;

/** Runs after every change. Does nothing before the first score has arrived. */
export function saveMatch({ match, lastSeq, scorecard, balls, summary }: MatchState): void {
  if (!scorecard) return;
  const saved: SavedMatch = {
    match,
    lastSeq,
    scorecard,
    balls: balls.slice(-SAVED_BALL_COUNT),
    summary,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: SAVED_VERSION, ...saved }));
  } catch (err) {
    // Storage can be full or switched off in private mode. The live score works without it.
    console.warn('Could not save the scorecard for offline use:', err);
  }
}

/** Forgets the saved scorecard. ErrorBoundary.tsx uses it when the page could not be drawn. */
export function clearSavedMatch(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    console.warn('Could not delete the saved scorecard:', err);
  }
}

/** The state to start with: what was saved last time, or an empty match. */
export function loadSavedMatch(): MatchState {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved?.version !== SAVED_VERSION) return EMPTY_MATCH;
    const { match, lastSeq, scorecard, balls, summary }: SavedMatch = saved;
    return { ...EMPTY_MATCH, match, lastSeq, scorecard, balls, summary };
  } catch (err) {
    console.warn('Ignored a damaged saved scorecard:', err);
    return EMPTY_MATCH;
  }
}
