// The small messages that every view needs: loading, empty and error.
// All views share them, so the same situation looks and sounds the same everywhere.
// Critical rule: each one is also announced or readable for screen readers. A grey box alone means
// nothing to someone who cannot see it.
import type { ReactNode } from 'react';

/** For lists that are still loading: grey lines in the place of the rows to come. */
export function LoadingLines({ count, label }: { count: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-2">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="h-6 rounded bg-wash" style={{ width: `${92 - ((index * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

/** For a list that is loaded and has nothing in it. Says what will appear there, or what to do. */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="max-w-[44ch] py-2 text-ink-soft">{children}</p>;
}

/** Read out by screen readers as soon as it appears. */
export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-4 rounded-lg bg-cherry/18 px-4 py-2.5">
      <span>{message}</span>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="min-h-11 shrink-0 font-semibold underline underline-offset-4">
          Try again
        </button>
      ) : null}
    </div>
  );
}
