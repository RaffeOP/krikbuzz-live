// The umpire. He stands next to the wicket on the scoreboard and signals every four, six, wicket
// and extra as it happens. useUmpire.ts decides what he does and when.
//
// How he moves: his arms and legs are lines between joints. For every frame we work out one pose
// between two others, turn it into points (pose.ts) and write those into the SVG. React draws him
// once, standing still, and is not involved in the movement at all.
// Critical rule: a new `call.id` starts a gesture, not a new signal. Two sixes in a row are the
// same signal, and he still has to raise his arms twice.
import { animate } from 'motion';
import { type RefObject, useEffect, useRef } from 'react';

import { BallInFlight } from './BallInFlight';
import { blendPoses, CANVAS, getSkeleton, type Point, type Pose, toPath } from './pose';
import { MOVE_SECONDS, STANDING } from './signals';
import { breaksStumps, Stumps } from './Stumps';
import type { Call } from './useUmpire';
import { wantsLessMotion } from './wantsLessMotion';

const SLEEVE_WIDTH = 42;
const LEG_WIDTH = 48;
const FINGER_WIDTH = 12;
const OUTLINE = 5;
// How far his glasses move at most, in units of the drawing.
const GLANCE = 18;

const START = getSkeleton(STANDING);

/** A sleeve or a leg: a wide dark line with a narrower one on top, which leaves an outline. */
function LimbShape({ part, points, width, color }: { part: string; points: Point[]; width: number; color: string }) {
  const line = { d: toPath(points), 'data-part': part };
  return (
    <>
      <path {...line} strokeWidth={width + OUTLINE * 2} className="stroke-ink" />
      <path {...line} strokeWidth={width} className={color} />
    </>
  );
}

function Hand({ part, at }: { part: string; at: Point }) {
  return <circle data-part={part} cx={at.x} cy={at.y} r="20" strokeWidth={OUTLINE} className="fill-skin stroke-ink" />;
}

function Shoe({ part, at }: { part: string; at: Point }) {
  return (
    <g data-part={part} transform={`translate(${at.x} ${at.y})`}>
      <path d="M-34 30h68v-12q-2 -26 -34 -26t-34 26z" strokeWidth={OUTLINE} className="fill-chalk stroke-ink" />
    </g>
  );
}

/** Puts the joints of the drawn figure where the pose wants them. */
function drawPose(svg: SVGSVGElement, pose: Pose): void {
  const { leftArm, rightArm, rightLeg, fingertip, openHand } = getSkeleton(pose);
  const setAll = (part: string, attributes: Record<string, string>) => {
    for (const element of svg.querySelectorAll(`[data-part="${part}"]`)) {
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    }
  };
  const at = ({ x, y }: Point) => ({ cx: String(x), cy: String(y) });

  setAll('left-arm', { d: toPath(leftArm) });
  setAll('left-hand', at(leftArm[2]));
  setAll('right-arm', { d: toPath(rightArm) });
  setAll('right-hand', at(rightArm[2]));
  setAll('finger', { d: toPath([rightArm[2], fingertip]) });
  openHand.forEach((tip, index) => setAll(`palm-${index}`, { d: toPath([rightArm[2], tip]) }));
  setAll('right-leg', { d: toPath(rightLeg) });
  setAll('right-shoe', { transform: `translate(${rightLeg[2].x} ${rightLeg[2].y})` });
}

/** Moves him through the poses of a call and back to standing. */
function useGesture(svgRef: RefObject<SVGSVGElement | null>, call: Call | null): void {
  // Where he is right now. A new ball can interrupt a signal, and he then moves on from there.
  const currentPose = useRef<Pose>(STANDING);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const show = (pose: Pose) => {
      currentPose.current = pose;
      drawPose(svg, pose);
    };

    const { poses, holdSeconds } = call?.gesture ?? { poses: [], holdSeconds: 0 };
    const lastPose = poses.at(-1);
    if (wantsLessMotion()) {
      // No movement, but the same information: he simply stands in the final pose.
      show(call?.signal && lastPose ? lastPose : STANDING);
      return;
    }

    // The way through all poses, with the last one twice in a row. That pause is the signal.
    const stops = [currentPose.current, ...poses, ...(lastPose ? [lastPose] : []), STANDING];
    const holdStep = lastPose ? poses.length : -1;
    const seconds = stops.slice(1).map((_, step) => (step === holdStep ? holdSeconds : MOVE_SECONDS));
    const total = seconds.reduce((sum, value) => sum + value, 0);
    let elapsed = 0;
    // When each stop is reached, as a share of the whole time. This is what `times` expects.
    const times = [0, ...seconds.map((value) => (elapsed += value) / total)];

    // One number runs from the first stop to the last. 2.5 means halfway from stop 2 to stop 3.
    const controls = animate(0, stops.map((_, index) => index), {
      duration: total,
      times,
      ease: 'easeInOut',
      onUpdate: (position) => {
        const index = Math.min(Math.floor(position), stops.length - 2);
        const from = stops[index] ?? STANDING;
        show(blendPoses(from, stops[index + 1] ?? STANDING, position - index));
      },
    });
    return () => controls.stop();
  }, [svgRef, call]);
}

/** Lets him look at the pointer. Only with a mouse: a finger has nothing to look at in between. */
function useGlance(svgRef: RefObject<SVGSVGElement | null>): void {
  useEffect(() => {
    if (wantsLessMotion() || !window.matchMedia('(hover: hover)').matches) return;
    function look({ clientX, clientY }: PointerEvent): void {
      const svg = svgRef.current;
      if (!svg) return;
      // Measured from where he stands, which never moves. Measuring from the glasses themselves
      // would make them chase their own position.
      const { left, top, width, height } = svg.getBoundingClientRect();
      const distanceX = (clientX - (left + width / 2)) / window.innerWidth;
      const distanceY = (clientY - (top + height * 0.3)) / window.innerHeight;
      const glance = `translate(${(distanceX * GLANCE).toFixed(1)} ${((distanceY * GLANCE) / 2).toFixed(1)})`;
      svg.querySelector('[data-part="glance"]')?.setAttribute('transform', glance);
    }
    window.addEventListener('pointermove', look, { passive: true });
    return () => window.removeEventListener('pointermove', look);
  }, [svgRef]);
}

/** Coat, tie, head and hat: everything that stays where it is. */
function Body() {
  return (
    <>
      <path d="M236 304Q300 276 364 304L384 566Q300 588 216 566Z" strokeWidth={OUTLINE} className="fill-chalk stroke-ink" />
      <path d="M264 292L300 376L336 292Q300 280 264 292Z" strokeWidth={OUTLINE} className="fill-ink stroke-ink" />
      {/* His tie and his hat band have the colour of the side that is bowling. */}
      <path d="M288 294h24l-5 18l9 46l-16 22l-16 -22l9 -46z" strokeWidth={OUTLINE} className="fill-fielding stroke-ink" />
      <path d="M300 388V566" strokeWidth={OUTLINE} className="stroke-ink" />
      <path d="M322 384h32v32q-16 12 -32 0z" strokeWidth={OUTLINE} className="stroke-ink" />
      <g className="fill-ink">
        <circle cx="286" cy="430" r="5" />
        <circle cx="286" cy="478" r="5" />
        <circle cx="286" cy="526" r="5" />
      </g>

      <path d="M284 262h32v30h-32z" className="fill-skin" />
      <circle cx="300" cy="228" r="42" strokeWidth={OUTLINE} className="fill-skin stroke-ink" />
      {/* His sunglasses turn towards the pointer. */}
      <g data-part="glance">
        <path d="M264 222h72v8a16 16 0 0 1 -32 2h-8a16 16 0 0 1 -32 -2z" className="fill-ink" />
        <path d="M286 254q14 7 28 0" strokeWidth={OUTLINE} className="stroke-ink" />
      </g>
      <path d="M258 204V184a22 22 0 0 1 22 -22h40a22 22 0 0 1 22 22v20z" strokeWidth={OUTLINE} className="fill-chalk stroke-ink" />
      <path d="M258 184h84v18h-84z" strokeWidth={OUTLINE} className="fill-fielding stroke-ink" />
      <rect x="220" y="200" width="160" height="16" rx="8" strokeWidth={OUTLINE} className="fill-chalk stroke-ink" />
    </>
  );
}

/** The whole picture: wicket, ball and umpire. `call` says what he does; null is standing. */
export function Umpire({ call, className }: { call: Call | null; className: string }) {
  const svgRef = useRef<SVGSVGElement>(null);
  useGesture(svgRef, call);
  useGlance(svgRef);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${CANVAS.width} ${CANVAS.height}`}
      // The button around him has the label, and the words under the score name the signal.
      aria-hidden="true"
      data-signal={call?.signal ?? 'none'}
      // The ball leaves the picture and flies on across the scoreboard.
      className={`overflow-visible ${className}`}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Stumps areBroken={call?.signal === 'out' && breaksStumps(call.ball)} />
      <BallInFlight signal={call?.signal ?? null} playId={call?.id ?? 0} />

      <LimbShape part="left-leg" points={START.leftLeg} width={LEG_WIDTH} color="stroke-ink" />
      <LimbShape part="right-leg" points={START.rightLeg} width={LEG_WIDTH} color="stroke-ink" />
      <Shoe part="left-shoe" at={START.leftLeg[2]} />
      <Shoe part="right-shoe" at={START.rightLeg[2]} />
      <Body />

      <LimbShape part="left-arm" points={START.leftArm} width={SLEEVE_WIDTH} color="stroke-chalk" />
      <Hand part="left-hand" at={START.leftArm[2]} />
      <LimbShape part="right-arm" points={START.rightArm} width={SLEEVE_WIDTH} color="stroke-chalk" />
      <LimbShape part="finger" points={[START.rightArm[2], START.fingertip]} width={FINGER_WIDTH} color="stroke-skin" />
      {START.openHand.map((tip, index) => (
        <LimbShape key={index} part={`palm-${index}`} points={[START.rightArm[2], tip]} width={FINGER_WIDTH} color="stroke-skin" />
      ))}
      <Hand part="right-hand" at={START.rightArm[2]} />
      {/* Two white patches over the upper ends of the sleeves. They hide the line between arm and
          coat, so that both look like one piece of cloth. */}
      <circle cx="252" cy="324" r="19" className="fill-chalk" />
      <circle cx="348" cy="324" r="19" className="fill-chalk" />
    </svg>
  );
}
