// Everything outside our own page that can carry the match: the title of the browser tab shows
// the score, and the bar at the top of the phone takes the colour of the side at bat.
// App.tsx calls it once.
// Critical rule: colours are read from the stylesheet, so each one is written down in one place.
import { useEffect } from 'react';

import type { Scorecard } from '../api/types';
import type { Kit } from '../match/teams';

const APP_NAME = 'Krikbuzz Live';

/**
 * Updates title and colour when the score or the side at bat changes. Without a scorecard the title
 * is just the name of the app.
 */
export function usePageChrome(scorecard: Scorecard | null, battingTeam: string, kit: Kit): void {
  const score = scorecard
    ? `${battingTeam} ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs}) - `
    : '';
  useEffect(() => {
    document.title = `${score}${APP_NAME}`;
  }, [score]);

  useEffect(() => {
    const color = getComputedStyle(document.documentElement).getPropertyValue(`--color-${kit}`);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color.trim());
  }, [kit]);
}
