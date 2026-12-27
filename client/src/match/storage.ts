// Small values the browser keeps for us between visits: the login and the wicket-alert setting.
// useSession.ts and useWicketAlerts.ts use it.
// Critical rule: nothing in here throws. With cookies blocked, or in some private windows, even
// reading localStorage is an error. The app then works as usual and just forgets the value when
// the page is closed.
const forThisVisit = new Map<string, string>();

/** Returns null if nothing was saved. */
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Expected in those windows, so it is not worth a warning on every read.
    return forThisVisit.get(key) ?? null;
  }
}

/** Saves the value, or removes it when it is null. */
export function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (err) {
    console.warn(`"${key}" is only kept until the page is closed:`, err);
    if (value === null) forThisVisit.delete(key);
    else forThisVisit.set(key, value);
  }
}
