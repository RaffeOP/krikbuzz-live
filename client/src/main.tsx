// Starts the web app. index.html loads this file.
// It also registers the service worker (public/sw.js), which makes the app work offline and
// receive wicket alerts.
// Critical rule: the service worker runs only in the finished build. During development it would
// keep serving stored files and hide the changes we just made.
import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root element');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Only in the finished build. During development it would keep serving stored files and hide
// the changes we just made.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((err: unknown) => {
    console.warn('Offline mode is not available:', err);
  });
}
