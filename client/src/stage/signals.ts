// The umpire's signals. Cricket has had these gestures for more than a century, and they are the
// icons of this app: every four, six, wicket and extra is shown the way an umpire shows it.
// Umpire.tsx acts them out, SignalIcon.tsx prints them next to a ball.
// Critical rule: a ball without an official signal (a dot, a single, two or three runs) gets none.
// The umpire just stands there, as he would on the field.
import type { Ball } from '../api/types';
import type { Pose } from './pose';

export type SignalName =
  | 'four'
  | 'six'
  | 'out'
  | 'wide'
  | 'no_ball'
  | 'bye'
  | 'leg_bye'
  // The next two do not belong to a ball. "Ask the match" uses them: the square in the air sends
  // a question to the third umpire, and crossed arms mean dead ball, so no answer.
  | 'review'
  | 'dead_ball';

// How long he takes from one pose to the next.
export const MOVE_SECONDS = 0.34;
const HOLD_SECONDS = 1.7;

// At ease, with his elbows a little out and his hands at his pockets.
export const STANDING: Pose = {
  leftShoulder: 17,
  leftElbow: -27,
  rightShoulder: 17,
  rightElbow: -27,
  rightHip: 3,
  rightKnee: 0,
  finger: 0,
  palm: 0,
};

/** One thing he does with his arms and legs. */
export interface Gesture {
  // The poses in order. With more than one he keeps moving, as in the wave for four.
  poses: Pose[];
  // How long he holds the last one.
  holdSeconds: number;
}

interface Signal extends Gesture {
  label: string;
  // What he does, for people who do not know the signals and for screen readers.
  description: string;
}

/**
 * Umpires keep a small counter in one hand and click it for every ball, because they have to know
 * when the over is done. So he also has something to do when a ball has no signal.
 */
export const COUNT_BALL: Gesture = {
  poses: [{ ...STANDING, leftShoulder: 26, leftElbow: -104 }],
  holdSeconds: 0.35,
};

/** Only the joints that differ from standing have to be named. */
const pose = (joints: Partial<Pose>): Pose => ({ ...STANDING, ...joints });
const bothArms = (shoulder: number, elbow: number): Pose =>
  pose({ leftShoulder: shoulder, leftElbow: elbow, rightShoulder: shoulder, rightElbow: elbow });

const WAVE_OUT = pose({ rightShoulder: 98, rightElbow: 0 });
const WAVE_IN = pose({ rightShoulder: 74, rightElbow: -78 });
const ARMS_CROSSED = bothArms(-6, -56);

export const SIGNALS: Record<SignalName, Signal> = {
  four: {
    label: 'Four',
    description: 'He waves one arm from side to side',
    poses: [WAVE_OUT, WAVE_IN, WAVE_OUT, WAVE_IN, WAVE_OUT],
    holdSeconds: HOLD_SECONDS,
  },
  six: {
    label: 'Six',
    description: 'He raises both arms above his head',
    poses: [bothArms(168, 8)],
    holdSeconds: HOLD_SECONDS,
  },
  out: {
    label: 'Out',
    description: 'He raises his index finger',
    poses: [pose({ rightShoulder: 142, rightElbow: 36, finger: 1 })],
    holdSeconds: HOLD_SECONDS,
  },
  wide: {
    label: 'Wide',
    description: 'He stretches both arms out to the sides',
    poses: [bothArms(90, 0)],
    holdSeconds: HOLD_SECONDS,
  },
  no_ball: {
    label: 'No-ball',
    description: 'He holds one arm out to the side',
    poses: [pose({ rightShoulder: 90, rightElbow: 0 })],
    holdSeconds: HOLD_SECONDS,
  },
  bye: {
    label: 'Bye',
    description: 'He raises one open hand above his head',
    poses: [pose({ rightShoulder: 172, rightElbow: 6, palm: 1 })],
    holdSeconds: HOLD_SECONDS,
  },
  leg_bye: {
    label: 'Leg bye',
    description: 'He touches his raised knee',
    poses: [pose({ rightHip: 96, rightKnee: -96, rightShoulder: 30, rightElbow: -12 })],
    holdSeconds: HOLD_SECONDS,
  },
  review: {
    label: 'Third umpire',
    description: 'He draws a square in the air',
    poses: [bothArms(156, -50), bothArms(92, 84), bothArms(60, -20), bothArms(92, 84)],
    holdSeconds: HOLD_SECONDS,
  },
  dead_ball: {
    label: 'Dead ball',
    description: 'He crosses his arms below the waist',
    poses: [ARMS_CROSSED, bothArms(26, -16), ARMS_CROSSED],
    holdSeconds: HOLD_SECONDS,
  },
};

/** From the first movement until he starts to lower his arms again. */
export const getGestureMs = ({ poses, holdSeconds }: Gesture): number =>
  (poses.length * MOVE_SECONDS + holdSeconds) * 1000;

type Outcome = Pick<Ball, 'runs' | 'extra_type' | 'wicket'>;

/** Null for a ball without an official signal. A wicket comes first, then the boundaries. */
export function getSignal({ runs, extra_type, wicket }: Outcome): SignalName | null {
  if (wicket) return 'out';
  if (runs === 6) return 'six';
  if (runs === 4) return 'four';
  return extra_type;
}
