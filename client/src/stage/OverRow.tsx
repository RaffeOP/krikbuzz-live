// The dark band under the umpire: the balls of the current over, side by side.
// Stage.tsx draws it. A ball with a signal can be tapped, and the umpire shows it again.
// Critical rule: wides and no-balls do not use up a ball. The marks for the balls still to come only
// count legal ones, so an over with a wide has seven places.
import { useEffect, useRef } from 'react';

import type { Ball } from '../api/types';
import { getOverLabel } from '../match/ballInfo';
import { getThisOver } from '../match/gameStats';
import { plural } from '../match/teams';
import { SignalIcon } from './SignalIcon';
import { getSignal, SIGNALS } from './signals';

// Every ball gets the same room. Eight fit on a phone, which is an over with two wides. In a
// longer one the row scrolls sideways.
const CELL = 'grid h-11 min-w-7 max-w-14 flex-1 place-items-center rounded-lg';

interface OverRowProps {
  balls: Ball[];
  onReplay: (ball: Ball) => void;
}

function BallCell({ ball, onReplay }: { ball: Ball; onReplay: (ball: Ball) => void }) {
  const signal = getSignal(ball);
  if (!signal) {
    return (
      <span className={`${CELL} figures text-xl font-semibold`}>
        {ball.runs}
        <span className="sr-only">{ball.runs === 1 ? ' run' : ' runs'}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onReplay(ball)}
      aria-label={`Ball ${getOverLabel(ball)}, ${SIGNALS[signal].label}. Show the signal again`}
      className={`${CELL} transition-colors duration-150 ${signal === 'out' ? 'bg-cherry text-ink' : 'hover:bg-chalk/20'}`}
    >
      <SignalIcon signal={signal} className="size-7 sm:size-8" />
    </button>
  );
}

/** `balls` can be all balls we have; it finds the ones of the current over itself. */
export function OverRow({ balls, onReplay }: OverRowProps) {
  const over = getThisOver(balls);
  const overNumber = over.balls[0]?.over_number;
  const listRef = useRef<HTMLOListElement>(null);
  const ballCount = over.balls.length;

  // Keeps the newest ball in sight if the row is longer than the screen.
  useEffect(() => {
    listRef.current?.scrollTo({ left: listRef.current.scrollWidth });
  }, [ballCount]);

  return (
    <div className="flex items-center gap-3 text-chalk">
      <h2 className="shrink-0 font-semibold">{overNumber ? `Over ${overNumber}` : 'This over'}</h2>
      <ol ref={listRef} aria-label="Balls of this over" className="relative flex min-w-0 flex-1 gap-0.5 overflow-x-auto sm:gap-1 [scrollbar-width:none]">
        {over.balls.map((ball) => (
          <li key={ball.seq} className="contents">
            <BallCell ball={ball} onReplay={onReplay} />
          </li>
        ))}
        {/* One small mark for each legal ball still to come. A wide does not use one up. */}
        {Array.from({ length: over.ballsLeft }, (_, index) => (
          <li key={index} className={CELL}>
            <span className="h-0.5 w-3 bg-chalk/55" aria-hidden="true" />
            <span className="sr-only">Still to come</span>
          </li>
        ))}
      </ol>
      {overNumber ? <p className="figures shrink-0 font-semibold">{plural(over.runs, 'run')}</p> : null}
    </div>
  );
}
