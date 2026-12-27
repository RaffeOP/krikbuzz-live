// Measures how wide an element is, and again whenever that changes. RaceChart.tsx needs it:
// drawn at its real size, its labels stay readable on a phone. A chart that is only scaled down
// would shrink its text as well.
// Critical rule: the width is 0 until the first measurement, and nothing should be drawn before.
import { useEffect, useRef, useState } from 'react';

/** Put the ref on an element and get its width in whole pixels. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}
