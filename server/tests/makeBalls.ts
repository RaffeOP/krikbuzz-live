// Builds ball rows for tests that need no database. Say only what is special about each
// ball. Everything else is a dot ball from Devi to Asha with Bela at the other end, in the
// first innings.
import type { BallRow } from '../src/cricket/matchStore.js';

export function makeBalls(...balls: Partial<BallRow>[]): BallRow[] {
  return balls.map((ball, index) => ({
    seq: index + 1,
    innings: 1,
    over_number: 1,
    ball_in_over: 1,
    is_legal: ball.extra_type !== 'wide' && ball.extra_type !== 'no_ball',
    runs: 0,
    extras: 0,
    extra_type: null,
    wicket: false,
    wicket_type: null,
    batsman: 'Asha',
    non_striker: 'Bela',
    bowler: 'Devi',
    commentary: null,
    ...ball,
  }));
}
