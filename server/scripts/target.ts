// What the two check scripts share: which server to test, how to call it, and the logins.
// Both scripts talk to a running server from the outside, over HTTP and WebSocket, exactly
// like the app does. That is why they also work against the deployed site:
//   TARGET_URL=https://my-app.example npm run test:contract
const targetUrl = (process.env.TARGET_URL || 'http://localhost:3000').replace(/\/+$/, '');

// The test login that server/src/db/initDb.ts creates.
const ADMIN = { email: 'admin@krikbuzz.live', password: 'Admin@123' };

export const TARGET_URL = targetUrl;
// "http" becomes "ws" and "https" becomes "wss".
export const SOCKET_URL = `${targetUrl.replace(/^http/, 'ws')}/ws`;

const REQUEST_TIMEOUT_MS = 15_000;

export interface Reply {
  status: number;
  // Every check looks at the parts it needs with zod, so nothing is assumed here.
  body: unknown;
}

/** Sends one request. With a body it is a POST, without one a GET. */
export async function call(path: string, body?: object, token?: string): Promise<Reply> {
  const response = await fetch(`${TARGET_URL}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: response.status, body: await response.json() };
}

/** Uses the public test login, which every server creates on its first start. */
export const logInAsAdmin = (): Promise<Reply> => call('/auth/login', ADMIN);

/** Waits. Used between looks at something that changes by itself. */
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
