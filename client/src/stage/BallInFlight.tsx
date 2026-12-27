// The ball on its way to the boundary: along the ground for a four, high over the rope for a six.
// Umpire.tsx draws it in the same picture as the wicket, so it starts where the batter stands.
// Critical rule: it is only there while it flies, and for people who asked for less motion it never
// appears. The umpire's signal says the same thing.
import { animate } from 'motion';
import { useEffect, useRef } from 'react';

import { CANVAS } from './pose';
import type { SignalName } from './signals';
import { wantsLessMotion } from './wantsLessMotion';

const RADIUS = 21;
const START = { x: 100, y: 732 };
const FLIGHT_SECONDS = 1.2;
const TURNS = 900;

// The top of a six stays this far below the upper edge of the scoreboard, as a share of it.
const HEADROOM = 0.12;

/**
 * How far the ball can go before it leaves the scoreboard, in units of the drawing. A phone and
 * a wide screen have very different scoreboards, and on both the fan should see all of it.
 */
function measureFlight(ball: SVGGElement): { distance: number; height: number } {
  const picture = ball.ownerSVGElement?.getBoundingClientRect();
  const board = ball.closest('section')?.getBoundingClientRect();
  if (!picture || !board || picture.height === 0) return { distance: 0, height: 0 };
  const scale = picture.height / CANVAS.height;
  return {
    distance: (picture.left - board.left) / scale + START.x + RADIUS * 2,
    height: (picture.top - board.top - board.height * HEADROOM) / scale + START.y,
  };
}

interface BallInFlightProps {
  signal: SignalName | null;
  playId: number;
}

/** Flies once for every new `playId` whose signal is a four or a six. */
export function BallInFlight({ signal, playId }: BallInFlightProps) {
  const ballRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const ball = ballRef.current;
    const isBoundary = signal === 'four' || signal === 'six';
    if (!ball || !isBoundary || wantsLessMotion()) return;

    const { distance, height } = measureFlight(ball);
    const controls = animate(0, 1, {
      duration: FLIGHT_SECONDS,
      // A ball along the ground is braked by the grass. One in the air hardly slows down.
      ease: signal === 'four' ? 'easeOut' : 'linear',
      onUpdate: (progress) => {
        const x = START.x - distance * progress;
        // A parabola: up, over the top and down again. A four stays on the ground.
        const rise = signal === 'six' ? 4 * height * progress * (1 - progress) : 0;
        ball.setAttribute('transform', `translate(${x} ${START.y - rise}) rotate(${-TURNS * progress})`);
        ball.setAttribute('opacity', progress < 1 ? '1' : '0');
      },
    });
    return () => {
      controls.stop();
      ball.setAttribute('opacity', '0');
    };
  }, [signal, playId]);

  return (
    <g ref={ballRef} opacity="0">
      <circle r={RADIUS} strokeWidth="5" className="fill-cherry stroke-ink" />
      {/* The seam. Without it nobody could see that the ball is spinning. */}
      <path d="M-7 -16q10 16 0 32M7 -16q-10 16 0 32" strokeWidth="3" className="stroke-chalk" />
    </g>
  );
}
