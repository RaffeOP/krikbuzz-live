// The umpire's skeleton: how a set of joint angles becomes points that can be drawn.
// signals.ts describes every signal as a few of these poses, Umpire.tsx moves between them, and
// SignalIcon.tsx draws one of them small.
//
// All angles are in degrees and start from "hanging straight down". Positive swings outwards,
// away from the body, so the same numbers work for both sides. An elbow or knee angle is added
// to the angle of the joint above it, as in a real arm.
// Critical rule: this file is plain geometry. It knows nothing about cricket or the screen.

export interface Pose {
  // Left and right as you see them. The umpire faces you, so "right" is his left arm.
  leftShoulder: number;
  leftElbow: number;
  rightShoulder: number;
  rightElbow: number;
  rightHip: number;
  rightKnee: number;
  // How far the fingers of his hand on the right are stretched out, from 0 (a closed hand) to 1:
  // only the index finger, as in "out", or all of them, as in "bye".
  finger: number;
  palm: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The three points of an arm (shoulder, elbow, hand) or a leg (hip, knee, foot). */
export type Limb = [Point, Point, Point];

export interface Skeleton {
  leftArm: Limb;
  rightArm: Limb;
  leftLeg: Limb;
  rightLeg: Limb;
  fingertip: Point;
  // The ends of the four fingers of an open hand.
  openHand: Point[];
}

// The figure is drawn on a canvas of 600 x 770 with the body in the middle.
export const CANVAS = { width: 600, height: 770 };
const LEFT_SHOULDER: Point = { x: 242, y: 318 };
const RIGHT_SHOULDER: Point = { x: 358, y: 318 };
const LEFT_HIP: Point = { x: 270, y: 520 };
const RIGHT_HIP: Point = { x: 330, y: 520 };

const UPPER_ARM = 96;
const FOREARM = 94;
const THIGH = 108;
const SHIN = 104;
const FINGER = 46;
// The directions of the four fingers, seen from the direction of the forearm.
const FINGER_SPREAD = [-27, -9, 9, 27];

/** The point at `length` from `from`. `side` is 1 for his limbs on the right, -1 on the left. */
function reach(from: Point, angle: number, length: number, side: 1 | -1): Point {
  const radians = (angle * Math.PI) / 180;
  return {
    x: from.x + side * Math.sin(radians) * length,
    // The y axis of a screen points down, so an angle of 0 adds the full length.
    y: from.y + Math.cos(radians) * length,
  };
}

function bend(start: Point, upper: number, lower: number, lengths: [number, number], side: 1 | -1): Limb {
  const middle = reach(start, upper, lengths[0], side);
  return [start, middle, reach(middle, upper + lower, lengths[1], side)];
}

/** Turns joint angles into the points of his arms, legs and fingers. */
export function getSkeleton(pose: Pose): Skeleton {
  const arm: [number, number] = [UPPER_ARM, FOREARM];
  const leg: [number, number] = [THIGH, SHIN];
  const forearmAngle = pose.rightShoulder + pose.rightElbow;
  const leftArm = bend(LEFT_SHOULDER, pose.leftShoulder, pose.leftElbow, arm, -1);
  const rightArm = bend(RIGHT_SHOULDER, pose.rightShoulder, pose.rightElbow, arm, 1);
  return {
    leftArm,
    rightArm,
    // He always stands on the left leg. Only the other one is ever lifted.
    leftLeg: bend(LEFT_HIP, 3, 0, leg, -1),
    rightLeg: bend(RIGHT_HIP, pose.rightHip, pose.rightKnee, leg, 1),
    // The finger continues in the direction of the forearm.
    fingertip: reach(rightArm[2], forearmAngle, FINGER * pose.finger, 1),
    openHand: FINGER_SPREAD.map((spread) =>
      reach(rightArm[2], forearmAngle + spread, FINGER * pose.palm, 1),
    ),
  };
}

/** The pose between two others. `progress` runs from 0 (the first) to 1 (the second). */
export function blendPoses(from: Pose, to: Pose, progress: number): Pose {
  const blended = { ...from };
  for (const joint of Object.keys(from) as (keyof Pose)[]) {
    blended[joint] = from[joint] + (to[joint] - from[joint]) * progress;
  }
  return blended;
}

/** Points as the text SVG wants for a line: "M10 20L30 40". */
export const toPath = (points: Point[]): string =>
  points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
