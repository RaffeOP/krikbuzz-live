// Decides what the umpire does, and the words that go with it. App.tsx calls it once.
// There are three reasons for him to move: a live ball, an earlier ball that the fan tapped, or a
// tap on the umpire himself, who then teaches his signals one after the other.
// Critical rule: a live signal always wins. It is what everyone came for.
import { useCallback, useEffect, useRef, useState } from 'react';

import type { Ball } from '../api/types';
import { getOverLabel } from '../match/ballInfo';
import { COUNT_BALL, type Gesture, getGestureMs, getSignal, type SignalName, SIGNALS } from './signals';

// In the order in which a new fan is likely to see them.
const LESSONS: SignalName[] = ['four', 'six', 'out', 'wide', 'no_ball', 'bye', 'leg_bye', 'review', 'dead_ball'];

export interface Call {
  gesture: Gesture;
  // Null when he only counts the ball. Then there are no words and nothing changes colour.
  signal: SignalName | null;
  text: string | null;
  // The ball this is about. Null in a lesson.
  ball: Ball | null;
  // Different for every call, so the same signal can be given twice in a row.
  id: number;
}

/** Wides and no-balls are the bowler's doing, everything else is about the batter. */
function describeBall(ball: Ball, signal: SignalName): string {
  const player = signal === 'wide' || signal === 'no_ball' ? ball.bowler : ball.batsman;
  return `${SIGNALS[signal].label}, ${player}`;
}

/**
 * Returns the current call (null when he just stands there) and two functions: `replay` shows an
 * earlier ball again, `teach` goes on to the next lesson.
 */
export function useUmpire(liveBall: Ball | null) {
  const [call, setCall] = useState<Call | null>(null);
  const lastId = useRef(0);
  const nextLesson = useRef(0);

  const giveSignal = useCallback((signal: SignalName, text: string, ball: Ball | null) => {
    lastId.current += 1;
    setCall({ gesture: SIGNALS[signal], signal, text, ball, id: lastId.current });
  }, []);

  useEffect(() => {
    if (!liveBall) return;
    const signal = getSignal(liveBall);
    // A live signal always wins, even in the middle of a replay. It is what everyone came for.
    if (signal) {
      giveSignal(signal, describeBall(liveBall, signal), liveBall);
      return;
    }
    // Counting is what he does when he is not busy. It never interrupts anything.
    lastId.current += 1;
    const id = lastId.current;
    setCall((current) => current ?? { gesture: COUNT_BALL, signal: null, text: null, ball: liveBall, id });
  }, [liveBall, giveSignal]);

  // The words under the score and the red of a wicket end together with his gesture.
  useEffect(() => {
    if (!call) return;
    const timer = window.setTimeout(() => setCall(null), getGestureMs(call.gesture));
    return () => window.clearTimeout(timer);
  }, [call]);

  const replay = useCallback(
    (ball: Ball) => {
      const signal = getSignal(ball);
      if (signal) giveSignal(signal, `Ball ${getOverLabel(ball)} again. ${describeBall(ball, signal)}`, ball);
    },
    [giveSignal],
  );

  const teach = useCallback(() => {
    const signal = LESSONS[nextLesson.current % LESSONS.length] ?? 'four';
    nextLesson.current += 1;
    giveSignal(signal, `${SIGNALS[signal].label}. ${SIGNALS[signal].description}`, null);
  }, [giveSignal]);

  return { call, replay, teach };
}
