// The one place that calls the REST API. Hooks and components use request() and get either
// the data or an ApiError with a message that can be shown to the fan as it is.
// Critical rule: the server has two error shapes. Most errors are { error: { code, message } },
// but a message blocked by moderation is { error: "...", reason: "..." }. Both are turned into
// the same ApiError here, so no component has to know about it.

const NO_CONNECTION = 'No connection. Check your network and try again.';

// Longer than the slowest answer, which is a login while many others wait. Without a limit, a
// dead connection would leave a button switched off for good.
const TIMEOUT_MS = 20_000;

/** Any failed request. `message` is a sentence for the fan. */
export class ApiError extends Error {
  // 0 means there was no answer at all: the phone is offline or the server cannot be reached.
  readonly status: number;
  // Set on 429, when the server says how long to wait before the next message.
  readonly retryAfterMs: number | undefined;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

interface ErrorBody {
  error?: string | { message?: string; details?: { issue: string }[] };
  reason?: string;
  retryAfterMs?: number;
}

function toApiError(status: number, body: ErrorBody): ApiError {
  const { error, reason, retryAfterMs } = body;
  if (typeof error === 'string') {
    return new ApiError(reason ? `${error}. ${reason}` : error, status, retryAfterMs);
  }
  // A form error lists what is wrong with each field, which helps more than the summary.
  const fieldProblems = error?.details?.map((detail) => detail.issue).join('. ');
  const message = fieldProblems || error?.message || 'Something went wrong. Please try again.';
  return new ApiError(message, status, retryAfterMs);
}

interface RequestOptions {
  // Sending a body makes it a POST.
  body?: object;
  token?: string | undefined;
}

/**
 * Sends one request to /api and returns the answer. With a `body` it is a POST. Always throws an
 * ApiError if something goes wrong, never anything else.
 */
export async function request<T>(path: string, { body, token }: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // fetch only throws when it got no answer in time. Any status code, even 500, is an answer.
    throw new ApiError(NO_CONNECTION, 0);
  }

  // Sometimes an answer is not from our server: the error page of a proxy, or the login page of
  // a hotel Wi-Fi, which even comes with status 200. Neither is JSON. An error status is enough
  // to go on, but a "successful" answer without data must not reach the components.
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw toApiError(response.status, (data ?? {}) as ErrorBody);
  if (data === null) throw new ApiError(NO_CONNECTION, 0);
  return data as T;
}

/** The sentence to show for any error that was caught. */
export function getErrorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong. Please try again.';
}
