// The line at the top of the scoreboard: the name of the app, the state of the connection, wicket
// alerts and login. App.tsx passes it to the Stage.
// Critical rule: the word next to the name is the real state of the connection. It says "Live" only
// while the WebSocket is open.
import { Bell, BellOff } from 'lucide-react';

import type { ConnectionStatus } from '../hooks/useMatchSocket';
import type { SessionControls } from '../hooks/useSession';
import type { AlertsState } from '../hooks/useWicketAlerts';

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

const ALERT_HINTS: Record<AlertsState, string> = {
  off: 'Turn on wicket alerts',
  on: 'Turn off wicket alerts',
  blocked: 'Wicket alerts are blocked. Allow notifications in your browser settings.',
  unsupported: 'This browser does not support wicket alerts.',
};

const BAR_BUTTON =
  'min-h-11 shrink-0 rounded-lg px-2.5 font-medium transition-colors duration-150 hover:bg-ink/12 active:bg-ink/20';

interface TopBarProps {
  status: ConnectionStatus;
  onOpenTelemetry: () => void;
  alerts: AlertsState;
  onToggleAlerts: () => void;
  session: SessionControls;
  onLogIn: () => void;
}

/**
 * The status is a button that opens "Behind the score". The bell is switched off if the browser
 * blocks alerts.
 */
export function TopBar({ status, onOpenTelemetry, alerts, onToggleAlerts, session, onLogIn }: TopBarProps) {
  const areAlertsOn = alerts === 'on';
  const AlertIcon = areAlertsOn ? Bell : BellOff;
  return (
    <header className="flex items-center gap-1">
      {/* On a small phone the message "Reconnecting" is more useful than our name. */}
      <p className={`mr-1 text-xl font-bold font-stretch-expanded ${status === 'live' ? '' : 'max-[389px]:sr-only'}`}>
        Krikbuzz
      </p>
      {/* Changes are announced from here. The visible text is part of the button. */}
      <p role="status" className="sr-only">
        {STATUS_TEXT[status]}
      </p>
      <button
        type="button"
        onClick={onOpenTelemetry}
        aria-label={`${STATUS_TEXT[status]}. Behind the score`}
        className={`${BAR_BUTTON} underline decoration-2 underline-offset-4 ${status === 'live' ? 'decoration-ink/40' : 'decoration-ink'}`}
      >
        {STATUS_TEXT[status]}
      </button>
      <button
        type="button"
        onClick={onToggleAlerts}
        disabled={!areAlertsOn && alerts !== 'off'}
        aria-pressed={areAlertsOn}
        aria-label="Wicket alerts"
        title={ALERT_HINTS[alerts]}
        className={`${BAR_BUTTON} ml-auto grid min-w-11 place-items-center px-0`}
      >
        <AlertIcon size={22} strokeWidth={2} fill={areAlertsOn ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      {session.user ? (
        <button type="button" onClick={session.logOut} className={BAR_BUTTON} title={`Logged in as ${session.user.name}`}>
          Log out
        </button>
      ) : (
        <button type="button" onClick={onLogIn} className={`${BAR_BUTTON} bg-ink px-4 text-chalk hover:bg-ink/85`}>
          Log in
        </button>
      )}
    </header>
  );
}
