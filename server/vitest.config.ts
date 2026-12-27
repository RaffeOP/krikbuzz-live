// Test settings for the server.
// The tests talk to the real Postgres database from .env, and a sleeping Neon
// database needs a few seconds to wake up, so the limits are higher than
// Vitest's 5 second default.
// The Gemini key is blanked so that tests give the same result every time and use up no
// quota, and the push keys so that a wicket in a test never reaches a real phone. Values set
// here win over the ones in .env.
import { defineConfig } from 'vitest/config';

const DATABASE_TEST_TIMEOUT_MS = 30_000;

export default defineConfig({
  test: {
    env: { GEMINI_API_KEY: '', VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '' },
    include: ['tests/**/*.test.ts'],
    testTimeout: DATABASE_TEST_TIMEOUT_MS,
    hookTimeout: DATABASE_TEST_TIMEOUT_MS,
  },
});
