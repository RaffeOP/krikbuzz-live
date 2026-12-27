// Which of the five views is open. App.tsx shows that one, ViewNav.tsx links to all of them.
// It is kept in the address (#chat), so a view can be linked to, survives a reload, and the back
// button of the phone goes to the one before.
// Critical rule: the address is the only place where it is stored. A copy in React state could
// disagree with it after the back button.
import { useSyncExternalStore } from 'react';

export const VIEWS = [
  { id: 'feed', label: 'Feed' },
  { id: 'numbers', label: 'Numbers' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
] as const;

export type View = (typeof VIEWS)[number]['id'];

function readView(): View {
  const name = window.location.hash.slice(1);
  return VIEWS.find(({ id }) => id === name)?.id ?? 'feed';
}

function onHashChange(callback: () => void): () => void {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

/** The open view. An unknown address such as #abc opens the feed. */
export const useView = (): View => useSyncExternalStore(onHashChange, readView);
