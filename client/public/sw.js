// The service worker: a small script the browser keeps running next to the app. It does two
// jobs. It stores the app itself, so the page opens without a connection, and it shows wicket
// alerts that arrive while the app is closed. main.tsx registers it.
//
// How a new version gets to the fans: the build writes a fingerprint of all files into BUILD_ID
// (see vite.config.ts). A changed file changes this script, the browser notices, and installs it.
// Each version stores its files in a cache of its own and deletes the ones before it, so old and
// new files can never be mixed.
//
// The score is not stored here. The app saves the last scorecard itself (match/savedMatch.ts)
// and shows it when it cannot connect.
// Critical rule: /api and /ws are never answered from the cache. An old score that looks live
// would be worse than no score.
const BUILD_ID = '__BUILD_ID__';
const APP_CACHE_PREFIX = 'krikbuzz-app';
const APP_CACHE = `${APP_CACHE_PREFIX}-${BUILD_ID}`;
const FONT_CACHE = 'krikbuzz-fonts';
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const STATIC_FILES = ['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];

// With one bar of signal a request can hang for a minute. After this long the stored page is the
// better answer.
const PAGE_TIMEOUT_MS = 4000;

// "reload" skips the browser's own cache. Otherwise a new version could store old files.
const fetchFresh = (url) => fetch(new Request(url, { cache: 'reload' }));

async function storeApp() {
  const page = await fetchFresh('/');
  if (!page.ok) throw new Error(`The page answered ${page.status}`);

  // Vite gives every build file a new name when its content changes, so the names cannot be
  // listed here. Instead we read them from the page that uses them.
  const html = await page.clone().text();
  const buildFiles = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);

  const cache = await caches.open(APP_CACHE);
  // If one file fails, all of this fails, and the browser keeps the version it has.
  await cache.addAll(
    [...STATIC_FILES, ...buildFiles].map((url) => new Request(url, { cache: 'reload' })),
  );
  await cache.put('/', page);
  return html;
}

// Fetches the fonts ahead of time as well. On the very first visit the page loads them before
// this worker is running, so they would otherwise be missing offline until the second visit.
// Google's stylesheet lists many alphabets; the app only needs the ones marked "latin" and
// "devanagari", the script of Hindi.
async function storeFonts(html) {
  const stylesheetUrl = html.match(/href="(https:\/\/fonts\.googleapis\.com[^"]+)"/)?.[1];
  if (!stylesheetUrl) return;

  // In HTML an "&" in an address is written "&amp;".
  const url = stylesheetUrl.replaceAll('&amp;', '&');
  const cache = await caches.open(FONT_CACHE);
  const response = await fetch(url);
  const css = await response.clone().text();
  const fontFiles = [...css.matchAll(/\/\* (?:latin|devanagari) \*\/[^}]+?url\(([^)]+)\)/g)].map(
    (match) => match[1],
  );
  await Promise.all([cache.put(url, response), cache.addAll(new Set(fontFiles))]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    storeApp().then((html) =>
      // The app also works with the fonts of the phone, so this must not stop the install.
      storeFonts(html).catch((err) => console.warn('Fonts not stored:', err)),
    ),
  );
  // Take over right away instead of waiting until every tab of the app has been closed.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => names.filter((name) => name.startsWith(APP_CACHE_PREFIX) && name !== APP_CACHE))
      .then((oldNames) => Promise.all(oldNames.map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

// Opening the page: the network first, so fans always get the newest version. The stored page
// is used without a connection, with a very slow one, and while the server is being restarted.
async function openPage(request) {
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
    if (response.ok) return response;
    return (await caches.match('/')) ?? response;
  } catch {
    return (await caches.match('/')) ?? Response.error();
  }
}

// The files of this version and the fonts never change under the same name, so a stored copy is
// always right.
async function useStoredCopy(request, cacheName) {
  // ignoreVary: the font server sends different files to different browsers and says so in a
  // "Vary" header. Here it is always the same browser.
  const stored = await caches.match(request, { ignoreVary: true });
  if (stored) return stored;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET') return;

  if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(useStoredCopy(request, FONT_CACHE));
    return;
  }
  // Returning without respondWith() leaves the request to the browser, as if we were not here.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') event.respondWith(openPage(request));
  else event.respondWith(useStoredCopy(request, APP_CACHE));
});

// The browser demands that every push shows something, so an unreadable one gets general words.
function readPush(event) {
  try {
    const { title, body } = event.data.json();
    return { title: title || 'Wicket!', body: body || '' };
  } catch {
    return { title: 'Wicket!', body: 'Open Krikbuzz Live to see who is out.' };
  }
}

self.addEventListener('push', (event) => {
  const { title, body } = readPush(event);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      // The same tag replaces the previous alert, so they do not pile up on the lock screen.
      tag: 'wicket',
      renotify: true,
    }),
  );
});

// A tap on the alert brings the open app to the front, or opens it.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(([openWindow]) => (openWindow ? openWindow.focus() : self.clients.openWindow('/'))),
  );
});
