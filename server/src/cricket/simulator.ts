// Plays the demo match forever, one ball at a time.
// index.ts starts it when the server boots. The admin route also uses randomBall() when
// asked for a ball without details.
// Critical rule: this file only decides what happens on a ball. Overs, players, innings
// and starting a new game are all handled in ballCommit.ts, under the match lock.
import { config } from '../config.js';
import { type BallInput, commitBallIfDue } from './ballCommit.js';
import type { WicketType } from './matchStore.js';

const DEMO_MATCH_ID = 'demo';

// Our own previous ball is about one interval old when the next is due. Leaving some
// room for timers that fire slightly early stops a server from skipping its own turn.
const MIN_GAP_SHARE = 0.8;

type Outcome = number | 'wicket' | 'wide' | 'no_ball' | 'leg_bye';

// Out of 100 balls, how many go which way. Roughly a 10-over game: around 8 to 9 runs an
// over and a wicket every three overs or so.
const OUTCOME_WEIGHTS: [Outcome, number][] = [
  [0, 31],
  [1, 34],
  [2, 8],
  [3, 1],
  [4, 11],
  [6, 5],
  ['wicket', 5],
  ['wide', 3],
  ['no_ball', 1],
  ['leg_bye', 1],
];

const WICKET_WEIGHTS: [WicketType, number][] = [
  ['caught', 60],
  ['bowled', 20],
  ['lbw', 10],
  ['run_out', 7],
  ['stumped', 3],
];

/**
 * Picks an entry at random, with heavier entries coming up more often. Picture the
 * weights laid end to end on a ruler: we choose a random point and walk along until we
 * reach the entry that covers it.
 */
function pickWeighted<T>(entries: [T, number][]): T {
  const totalWeight = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let point = Math.random() * totalWeight;
  for (const [value, weight] of entries) {
    point -= weight;
    if (point < 0) return value;
  }
  throw new Error('pickWeighted needs at least one entry with a positive weight');
}

/** One ball by chance, with the weights above. Names no players; ballCommit.ts picks them. */
export function randomBall(): BallInput {
  const ball: BallInput = {
    runs: 0,
    extras: 0,
    extra_type: null,
    wicket: false,
    wicket_type: null,
  };

  const outcome = pickWeighted(OUTCOME_WEIGHTS);
  if (typeof outcome === 'number') return { ...ball, runs: outcome };
  if (outcome === 'wicket') {
    return { ...ball, wicket: true, wicket_type: pickWeighted(WICKET_WEIGHTS) };
  }
  return { ...ball, extras: 1, extra_type: outcome };
}

/**
 * Bowls a ball every DEMO_BALL_INTERVAL_MS until stop() is called. The match continues
 * from whatever is stored, so a restart picks up in the middle of the over.
 * stop() resolves once a ball that is still being saved has finished.
 */
export function startSimulator(): { stop: () => Promise<void> } {
  let isStopped = false;
  let nextTurn: NodeJS.Timeout | undefined;

  async function takeTurn(): Promise<void> {
    const startedAt = Date.now();
    try {
      await commitBallIfDue(
        DEMO_MATCH_ID,
        randomBall(),
        config.demoBallIntervalMs * MIN_GAP_SHARE,
      );
    } catch (err) {
      // Most likely the database was briefly unreachable. The match must go on, so we log
      // it and try again on the next turn.
      console.error('Simulator could not bowl a ball:', err);
    }
    if (isStopped) return;

    // Saving a ball takes time too. Subtracting it keeps a steady rhythm; waiting a full
    // interval on top would push us past the 3 seconds we promise. A setInterval would
    // keep the rhythm as well, but could start a ball before the last one was saved.
    const elapsed = Date.now() - startedAt;
    nextTurn = setTimeout(() => {
      currentTurn = takeTurn();
    }, Math.max(0, config.demoBallIntervalMs - elapsed));
  }

  let currentTurn = takeTurn();

  return {
    async stop() {
      isStopped = true;
      clearTimeout(nextTurn);
      await currentTurn;
    },
  };
}
