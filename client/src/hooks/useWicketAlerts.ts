// The "Wicket alerts" bell. There are two ways an alert can reach the fan:
//   1. Web Push: the server sends it, and it arrives even when the app is closed.
//   2. If that is not possible (no push keys on the server, or the browser does not support
//      it), the app shows a notification itself. That only works while it is open.
// Critical rule: only one of the two is ever active, so a wicket never rings twice. And the
// browser's permission question appears only after a tap on the bell, never by itself.
import { useCallback, useEffect, useRef, useState } from 'react';

import { request } from '../api/client';
import { readStored, writeStored } from '../match/storage';
import type { Ball } from '../api/types';

const STORAGE_KEY = 'krikbuzz:wicket-alerts';

// The server stops sending 3 hours after a device last subscribed, so that nobody is woken up by
// a match they have forgotten. While the app is open, this keeps the alerts going.
const RENEW_MS = 60 * 60 * 1000;

export type AlertsState = 'unsupported' | 'blocked' | 'off' | 'on';

function getInitialState(): AlertsState {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const wasOn = readStored(STORAGE_KEY) === 'on';
  return wasOn && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Returns undefined in development, where no service worker is registered. */
async function getServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
  return 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : undefined;
}

/** Ends push for this device. The push service then answers "gone" to our server, which forgets it. */
async function unsubscribeFromPush(): Promise<void> {
  try {
    const subscription = await (await getServiceWorker())?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  } catch (err) {
    console.warn('Could not end the push subscription:', err);
  }
}

/**
 * Asks the browser for a push subscription, or returns the one this device already has. It fails
 * if that one was made with an older key of our server. Then only a new one helps.
 */
async function getSubscription(pushManager: PushManager, publicKey: string): Promise<PushSubscription> {
  const options = { userVisibleOnly: true, applicationServerKey: publicKey };
  try {
    return await pushManager.subscribe(options);
  } catch (err) {
    const oldSubscription = await pushManager.getSubscription();
    if (!oldSubscription) throw err;
    await oldSubscription.unsubscribe();
    return pushManager.subscribe(options);
  }
}

/** Registers this device with the push service and our server. False if push is not possible. */
async function subscribeToPush(): Promise<boolean> {
  const registration = await getServiceWorker();
  if (!registration?.pushManager) return false;
  try {
    const { publicKey } = await request<{ publicKey: string }>('/push/vapid-key');
    const subscription = await getSubscription(registration.pushManager, publicKey);
    await request('/push/subscribe', { body: subscription.toJSON() });
    return true;
  } catch (err) {
    console.warn('Push is not available, alerts will show while the app is open:', err);
    return false;
  }
}

async function showLocalAlert(ball: Ball): Promise<void> {
  const title = `Wicket! ${ball.batsman} is out`;
  const options = { body: `Bowler: ${ball.bowler}`, icon: '/icon-192.png', tag: 'wicket' };
  // Android only allows notifications that are shown through the service worker.
  const registration = await getServiceWorker();
  if (registration) await registration.showNotification(title, options);
  else new Notification(title, options);
}

/**
 * Returns the state of the bell and a function to switch it. Give it the latest live ball, which it
 * needs for the second kind of alert.
 */
export function useWicketAlerts(liveBall: Ball | null) {
  const [alerts, setAlerts] = useState<AlertsState>(getInitialState);
  const hasPushRef = useRef(false);

  // Subscribes when the app opens or the bell is switched on, and again every hour.
  useEffect(() => {
    if (alerts !== 'on') return;
    let isCurrent = true;
    async function subscribe(): Promise<void> {
      const hasPush = await subscribeToPush();
      if (isCurrent) hasPushRef.current = hasPush;
      // Subscribing takes a second. If the fan has switched the bell off meanwhile, there was
      // nothing to cancel yet, and without this the alerts would keep coming.
      else if (readStored(STORAGE_KEY) !== 'on') await unsubscribeFromPush();
    }
    void subscribe();
    const renewal = window.setInterval(() => void subscribe(), RENEW_MS);
    return () => {
      isCurrent = false;
      window.clearInterval(renewal);
    };
  }, [alerts]);

  useEffect(() => {
    if (alerts !== 'on' || hasPushRef.current || !liveBall?.wicket) return;
    showLocalAlert(liveBall).catch((err: unknown) => console.warn('Alert not shown:', err));
  }, [alerts, liveBall]);

  const toggle = useCallback(async () => {
    if (alerts === 'on') {
      writeStored(STORAGE_KEY, null);
      setAlerts('off');
      hasPushRef.current = false;
      await unsubscribeFromPush();
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      writeStored(STORAGE_KEY, 'on');
      setAlerts('on');
    } else {
      setAlerts(permission === 'denied' ? 'blocked' : 'off');
    }
  }, [alerts]);

  return { alerts, toggle };
}
