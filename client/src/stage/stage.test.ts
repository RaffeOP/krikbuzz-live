// Checks that the umpire tells the truth: each kind of ball gets its own signal, and each signal
// looks the way the laws of cricket describe it.
import { describe, expect, it } from 'vitest';

import { blendPoses, CANVAS, getSkeleton, type Pose } from './pose';
import { COUNT_BALL, getSignal, type SignalName, SIGNALS, STANDING } from './signals';

const HEAD_TOP = 170;
const lastPose = (name: SignalName): Pose => SIGNALS[name].poses.at(-1) ?? STANDING;
const skeletonOf = (name: SignalName) => getSkeleton(lastPose(name));

describe('getSignal', () => {
  const ball = { runs: 0, extra_type: null, wicket: false };

  it.each([
    [{ runs: 4 }, 'four'],
    [{ runs: 6 }, 'six'],
    [{ wicket: true }, 'out'],
    [{ extra_type: 'wide' }, 'wide'],
    [{ extra_type: 'no_ball' }, 'no_ball'],
    [{ extra_type: 'leg_bye' }, 'leg_bye'],
    [{ extra_type: 'no_ball', runs: 6 }, 'six'],
    [{ extra_type: 'wide', wicket: true }, 'out'],
  ] as const)('%o is %s', (fields, signal) => {
    expect(getSignal({ ...ball, ...fields })).toBe(signal);
  });

  it.each([0, 1, 2, 3])('has no signal for %i runs', (runs) => {
    expect(getSignal({ ...ball, runs })).toBeNull();
  });
});

describe('the signals', () => {
  it('six: both hands above the head', () => {
    const { leftArm, rightArm } = skeletonOf('six');
    expect(leftArm[2].y).toBeLessThan(HEAD_TOP);
    expect(rightArm[2].y).toBeLessThan(HEAD_TOP);
  });

  it('out: one hand up with the finger pointing straight up, the other arm down', () => {
    const { leftArm, rightArm, fingertip } = skeletonOf('out');
    expect(fingertip.y).toBeLessThan(rightArm[2].y - 40);
    expect(Math.abs(fingertip.x - rightArm[2].x)).toBeLessThan(5);
    expect(leftArm[2].y).toBeGreaterThan(leftArm[0].y);
  });

  it('wide: both arms level', () => {
    const { leftArm, rightArm } = skeletonOf('wide');
    expect(leftArm[2].y).toBeCloseTo(leftArm[0].y);
    expect(rightArm[2].y).toBeCloseTo(rightArm[0].y);
  });

  it('bye: an open hand above the head, so it differs from the one finger of out', () => {
    const { rightArm, openHand, fingertip } = skeletonOf('bye');
    expect(openHand).toHaveLength(4);
    for (const { y } of openHand) expect(y).toBeLessThan(rightArm[2].y - 35);
    expect(fingertip).toEqual(rightArm[2]);
  });

  it('counting a ball: the hand comes up to the chest, no higher, and nothing else moves', () => {
    const [counting = STANDING] = COUNT_BALL.poses;
    const { leftArm, rightArm } = getSkeleton(counting);
    expect(leftArm[2].y).toBeLessThan(430);
    expect(leftArm[2].y).toBeGreaterThan(leftArm[0].y);
    expect(rightArm).toEqual(getSkeleton(STANDING).rightArm);
  });

  it('leg bye: the hand is on the raised knee', () => {
    const { rightArm, rightLeg } = skeletonOf('leg_bye');
    const distance = Math.hypot(rightArm[2].x - rightLeg[1].x, rightArm[2].y - rightLeg[1].y);
    expect(distance).toBeLessThan(45);
  });

  it('dead ball: the hands have crossed to the other side', () => {
    const { leftArm, rightArm } = skeletonOf('dead_ball');
    expect(leftArm[2].x).toBeGreaterThan(rightArm[2].x);
  });

  it('never reaches outside the canvas, also not on the way between two poses', () => {
    for (const { poses } of Object.values(SIGNALS)) {
      const stops = [STANDING, ...poses, STANDING];
      for (let i = 1; i < stops.length; i += 1) {
        for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
          const from = stops[i - 1] ?? STANDING;
          const body = getSkeleton(blendPoses(from, stops[i] ?? STANDING, progress));
          for (const { x, y } of [...body.leftArm, ...body.rightArm, ...body.rightLeg, ...body.openHand, body.fingertip]) {
            expect(x).toBeGreaterThan(20);
            expect(x).toBeLessThan(CANVAS.width - 20);
            expect(y).toBeGreaterThan(40);
          }
        }
      }
    }
  });
});
