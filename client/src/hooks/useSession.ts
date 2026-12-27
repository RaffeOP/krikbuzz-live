// Who is logged in. App.tsx calls this once and hands the result to the panels.
// Critical rule: the token is only ever sent to our own API. It is kept in localStorage so a
// fan stays logged in after closing the app. Scripts on the page could read it there, which is
// why the server sends a security policy that allows no scripts except our own.
import { useCallback, useState } from 'react';

import { ApiError, request } from '../api/client';
import { readStored, writeStored } from '../match/storage';
import type { Session, User } from '../api/types';

const STORAGE_KEY = 'krikbuzz:session';
const UNAUTHORIZED = 401;

export interface SessionControls {
  user: User | null;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  logIn: (email: string, password: string) => Promise<void>;
  logOut: () => void;
  // Calls the API as the logged-in user. With a body it is a POST.
  callApi: <T>(path: string, body?: object) => Promise<T>;
}

function loadSession(): Session | null {
  try {
    const saved: Session | null = JSON.parse(readStored(STORAGE_KEY) ?? 'null');
    return saved?.token && saved.user ? saved : null;
  } catch (err) {
    console.warn('Ignored a damaged saved login:', err);
    return null;
  }
}

/**
 * Returns the user and everything that changes who that is. The login survives a reload. If the
 * server no longer accepts the token, the fan is logged out.
 */
export function useSession(): SessionControls {
  const [session, setSession] = useState(loadSession);
  const token = session?.token;

  function startSession(newSession: Session): void {
    writeStored(STORAGE_KEY, JSON.stringify(newSession));
    setSession(newSession);
  }

  const logOut = useCallback(() => {
    writeStored(STORAGE_KEY, null);
    setSession(null);
  }, []);

  const callApi = useCallback(
    async <T,>(path: string, body?: object): Promise<T> => {
      try {
        return await request<T>(path, { token, ...(body ? { body } : {}) });
      } catch (err) {
        // Tokens last 24 hours. When one has expired, the fan goes back to "Log in" instead
        // of seeing the same error on every button.
        if (token && err instanceof ApiError && err.status === UNAUTHORIZED) logOut();
        throw err;
      }
    },
    [token, logOut],
  );

  return {
    user: session?.user ?? null,
    signUp: async (name, email, password) =>
      startSession(await request('/auth/signup', { body: { name, email, password } })),
    logIn: async (email, password) =>
      startSession(await request('/auth/login', { body: { email, password } })),
    logOut,
    callApi,
  };
}
