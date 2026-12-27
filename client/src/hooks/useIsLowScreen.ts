// Tells whether the window is as low as a phone held sideways. The full scoreboard would then
// leave no room for the feed below it, so App.tsx switches to the small one.
// Critical rule: this is only about height. A wide screen has the scoreboard at the side, and
// Stage.tsx ignores the small version there.
import { useSyncExternalStore } from 'react';

// Phones held sideways have at most about 440 pixels, those held upright at least 550.
const lowScreen = window.matchMedia('(max-height: 480px)');

function onChange(callback: () => void): () => void {
  lowScreen.addEventListener('change', callback);
  return () => lowScreen.removeEventListener('change', callback);
}

/** True on a low screen, and updated when the phone is turned. */
export const useIsLowScreen = (): boolean =>
  useSyncExternalStore(onChange, () => lowScreen.matches);
