// Counts down the seconds until something is allowed again.
// ChatView.tsx uses it after a 429: the server says how many milliseconds to wait, and the fan sees
// the seconds go down.
// Critical rule: it stores when the wait ends and not how much is left. Phones slow down timers in
// the background, and a counter that only subtracts would then be wrong.
import { useEffect, useState } from 'react';

const REFRESH_MS = 250;

/** 0 seconds means there is nothing to wait for. */
export function useCountdown(): [secondsLeft: number, start: (ms: number) => void] {
  const [endsAt, setEndsAt] = useState(0);
  const [now, setNow] = useState(0);
  const secondsLeft = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const isRunning = secondsLeft > 0;

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  function start(ms: number): void {
    setNow(Date.now());
    setEndsAt(Date.now() + ms);
  }
  return [secondsLeft, start];
}
