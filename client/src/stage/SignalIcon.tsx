// One signal as a small sign: the same figure as the big umpire, reduced to head, body and limbs.
// It stands next to every ball that has a signal, in the place where other apps use letters such
// as "WD" or "LB".
// Critical rule: it is decoration for the eye only. Whoever uses it writes the word as well.
import { getSkeleton, toPath } from './pose';
import { type SignalName, SIGNALS, STANDING } from './signals';

// Only the part of the body that matters is shown, so the gesture is as large as possible. For
// most signals that is everything above the waist.
const UPPER_BODY = '10 70 580 580';
const CROPS: Partial<Record<SignalName, string>> = {
  leg_bye: '60 150 620 620',
  dead_ball: '10 130 580 580',
};

/** Draws the last pose of a signal in the text colour. `className` sets the size. */
export function SignalIcon({ signal, className }: { signal: SignalName; className: string }) {
  const { leftArm, rightArm, leftLeg, rightLeg, fingertip, openHand } = getSkeleton(
    SIGNALS[signal].poses.at(-1) ?? STANDING,
  );
  return (
    <svg
      viewBox={CROPS[signal] ?? UPPER_BODY}
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="56"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="300" cy="214" r="54" fill="currentColor" stroke="none" />
      <path d="M300 356V500" strokeWidth="124" />
      {/* Arms that cross in front of the body need a light edge, or they would vanish in it. */}
      {signal === 'dead_ball' ? (
        <path d={toPath(leftArm) + toPath(rightArm)} strokeWidth="96" className="stroke-chalk" />
      ) : null}
      {[leftArm, rightArm, leftLeg, rightLeg].map((limb, index) => (
        <path key={index} d={toPath(limb)} />
      ))}
      {signal === 'bye'
        ? openHand.map((tip) => <path key={tip.x} d={toPath([rightArm[2], tip])} strokeWidth="22" />)
        : null}
      {signal === 'out' ? <path d={toPath([rightArm[2], fingertip])} strokeWidth="32" /> : null}
      {/* A picture cannot wave. Without these two strokes, four would look like a no-ball. */}
      {signal === 'four' ? <path d="M470 236q56 6 78 -28M470 412q56 -6 78 28" strokeWidth="26" /> : null}
    </svg>
  );
}
