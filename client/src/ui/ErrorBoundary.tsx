// The last safety net. If a component fails while drawing, React removes the whole page and the
// fan looks at an empty screen. This shows a message and a way out instead.
// main.tsx puts it around the app.
// Critical rule: the way out also deletes the saved scorecard. If that is what broke the page, a
// reload alone would bring the same error back every time.
import { Component, type ErrorInfo, type ReactNode } from 'react';

import { clearSavedMatch } from '../match/savedMatch';
import { MAIN_BUTTON } from './buttons';

/** A class, because React has no hook for catching errors of other components. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  override state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  override componentDidCatch(error: Error, { componentStack }: ErrorInfo): void {
    console.error('The page could not be drawn:', error, componentStack);
  }

  override render(): ReactNode {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <main role="alert" className="grid h-dvh place-content-center justify-items-start gap-4 px-6">
        <h1 className="text-3xl leading-tight font-semibold">Bad light stopped play</h1>
        <p className="max-w-[40ch]">Something on this page went wrong. The match goes on without it.</p>
        <button
          type="button"
          onClick={() => {
            clearSavedMatch();
            window.location.reload();
          }}
          className={MAIN_BUTTON}
        >
          Load the match again
        </button>
      </main>
    );
  }
}
