// Checks that every kind of bad answer becomes an ApiError with a sentence for the fan.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { request } from './client';

const answerWith = (body: string, status: number) =>
  vi.stubGlobal('fetch', async () => new Response(body, { status }));

afterEach(() => vi.unstubAllGlobals());

describe('request', () => {
  it('returns the data of a good answer', async () => {
    answerWith('{"balls":[]}', 200);
    await expect(request('/x')).resolves.toEqual({ balls: [] });
  });

  it('does not take the login page of a public Wi-Fi for data', async () => {
    answerWith('<html>Welcome to Hotel Wi-Fi</html>', 200);
    await expect(request('/x')).rejects.toMatchObject({ name: 'ApiError', status: 0 });
  });

  it.each([
    ['our usual error', '{"error":{"code":"X","message":"Try the next over."}}', 409, 'Try the next over.'],
    ['a blocked message', '{"error":"Blocked","reason":"Be kind."}', 422, 'Blocked. Be kind.'],
    ['the error page of a proxy', '<html>502</html>', 502, 'Something went wrong. Please try again.'],
  ])('turns %s into a sentence', async (_name, body, status, message) => {
    answerWith(body, status);
    await expect(request('/x')).rejects.toMatchObject({ status, message });
  });

  it('says so when there is no connection', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(request('/x')).rejects.toMatchObject({ status: 0 });
  });
});
