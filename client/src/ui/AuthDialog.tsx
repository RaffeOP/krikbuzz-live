// Log in and sign up in one dialog, plus two buttons that log in with the demo accounts.
// App.tsx opens it from the top bar and from every place that needs a login.
// Critical rule: a wrong password closes nothing and clears nothing. The error appears above the
// button, and everything the fan typed is still there.
import { type FormEvent, useRef, useState } from 'react';

import { getErrorMessage } from '../api/client';
import type { SessionControls } from '../hooks/useSession';
import { MAIN_BUTTON, QUIET_BUTTON } from './buttons';
import { Dialog } from './Dialog';
import { ErrorNote } from './Notes';

// Published in the README, so that anyone can try the app.
const DEMO_ACCOUNTS = [
  { label: 'Demo Fan', email: 'fan@krikbuzz.live', password: 'Fan@123' },
  { label: 'Demo Admin', email: 'admin@krikbuzz.live', password: 'Admin@123' },
];

const MIN_PASSWORD_LENGTH = 6;
const INPUT_CLASSES =
  'mt-1 block min-h-12 w-full rounded-lg border border-ink-soft bg-chalk px-3 text-base font-normal';

interface AuthDialogProps {
  session: SessionControls;
  onClose: () => void;
}

/** Opens at once and calls `onClose` after a successful login, on Escape and on the close button. */
export function AuthDialog({ session, onClose }: AuthDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const isSignup = mode === 'signup';

  async function run(enter: () => Promise<void>): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      await enter();
      // Closing through the element, so that it can give the focus back. It then calls onClose.
      dialogRef.current?.close();
    } catch (err) {
      setError(getErrorMessage(err));
      setIsBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const read = (field: string) => String(form.get(field) ?? '');
    void run(() =>
      isSignup
        ? session.signUp(read('name'), read('email'), read('password'))
        : session.logIn(read('email'), read('password')),
    );
  }

  return (
    <Dialog title={isSignup ? 'Create your account' : 'Log in'} dialogRef={dialogRef} onClose={onClose}>
      <p className="mt-2 text-ink-soft">Just looking around? Use a shared test account.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {DEMO_ACCOUNTS.map(({ label, email, password }) => (
          <button
            key={label}
            type="button"
            disabled={isBusy}
            onClick={() => void run(() => session.logIn(email, password))}
            className={QUIET_BUTTON}
          >
            {label}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-6 space-y-4 border-t border-rule pt-6">
        {isSignup ? (
          <label className="block font-medium">
            Name
            <input name="name" required maxLength={50} autoComplete="name" className={INPUT_CLASSES} />
          </label>
        ) : null}
        <label className="block font-medium">
          Email
          <input name="email" type="email" required autoComplete="email" className={INPUT_CLASSES} />
        </label>
        <label className="block font-medium">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={isSignup ? MIN_PASSWORD_LENGTH : undefined}
            autoComplete={isSignup ? 'new-password' : 'current-password'}
            aria-describedby={isSignup ? 'password-hint' : undefined}
            className={INPUT_CLASSES}
          />
        </label>
        {isSignup ? (
          <p id="password-hint" className="text-ink-soft">
            At least {MIN_PASSWORD_LENGTH} characters.
          </p>
        ) : null}
        {error ? <ErrorNote message={error} /> : null}
        <button type="submit" disabled={isBusy} className={`${MAIN_BUTTON} w-full`}>
          {isSignup ? 'Create account' : 'Log in'}
        </button>
      </form>

      <button
        type="button"
        onClick={() => {
          setMode(isSignup ? 'login' : 'signup');
          setError(null);
        }}
        className="mt-3 min-h-11 w-full font-medium underline underline-offset-4"
      >
        {isSignup ? 'I already have an account' : 'I am new here, create an account'}
      </button>
    </Dialog>
  );
}
