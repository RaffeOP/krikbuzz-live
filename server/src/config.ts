// Reads and checks every environment variable once, when the server starts.
// Other files import `config` and never touch process.env themselves, so a
// setting has one name, one type and one default across the whole server.
// Critical rule: if a required value is missing or malformed we stop here with
// a readable list of problems, instead of failing later in the middle of a match.
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { z } from 'zod';

const MIN_JWT_SECRET_LENGTH = 32;

// The brief promises at least one demo ball every 3 seconds, so a slower
// interval is a configuration mistake and we refuse to start with it.
const MAX_BALL_INTERVAL_MS = 3000;
const MIN_BALL_INTERVAL_MS = 250;

// .env sits in the repo root. This file is two folders below the root both as
// source (server/src) and after the build (server/dist), so one relative path
// works for `npm run dev` and `npm start`, whatever folder they are run from.
// On a real host there is no .env file: dotenv then does nothing, and values
// already set by the host always win over the file.
dotenv.config({
  path: fileURLToPath(new URL('../../.env', import.meta.url)),
  quiet: true,
});

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Environment variables are always strings; z.coerce turns "3000" into 3000.
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    DATABASE_URL: z.url({
      protocol: /^postgres(ql)?$/,
      error: 'must be a postgresql:// connection string',
    }),
    JWT_SECRET: z
      .string({ error: 'is required' })
      .min(MIN_JWT_SECRET_LENGTH, `must be at least ${MIN_JWT_SECRET_LENGTH} characters`),

    // These services are optional. The server starts without them and the
    // matching feature runs in a reduced form.
    REDIS_URL: z
      .url({ protocol: /^rediss?$/, error: 'must be a redis:// or rediss:// URL' })
      .optional(),
    GEMINI_API_KEY: z.string().optional(),
    // Google retires models regularly. As a setting, a replacement needs no new release.
    GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
    // How many balls may get AI commentary; the others get a template line. The defaults fit
    // the free tier (15 calls a minute, about 500 a day) and keep the rest for chat and
    // questions. With a paid key, raise them to cover every ball.
    COMMENTARY_AI_PER_MINUTE: z.coerce.number().int().min(0).default(8),
    COMMENTARY_AI_PER_DAY: z.coerce.number().int().min(0).default(300),
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.live'),

    DEMO_BALL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(MIN_BALL_INTERVAL_MS)
      .max(MAX_BALL_INTERVAL_MS)
      .default(2500),
    DEMO_OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(50).default(10),
  })
  // The two push keys are generated as a pair and are useless on their own.
  .refine((env) => Boolean(env.VAPID_PUBLIC_KEY) === Boolean(env.VAPID_PRIVATE_KEY), {
    path: ['VAPID_PUBLIC_KEY'],
    error: 'must be set together with VAPID_PRIVATE_KEY',
  });

function loadConfig() {
  // A line like `REDIS_URL=` arrives as an empty string. Dropping blanks makes
  // it mean "not set", so optional values stay optional and defaults apply.
  const filledIn = Object.fromEntries(
    Object.entries(process.env).filter(([, value]) => value !== ''),
  );

  const parsed = envSchema.safeParse(filledIn);
  if (!parsed.success) {
    // Print variable names and reasons only. The values may be secrets.
    const problems = parsed.error.issues.map(
      (issue) => `  - ${issue.path.join('.')}: ${issue.message}`,
    );
    console.error(
      `Cannot start: fix these environment variables (see .env.example)\n${problems.join('\n')}`,
    );
    process.exit(1);
  }

  const env = parsed.data;
  return {
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    jwtSecret: env.JWT_SECRET,
    redisUrl: env.REDIS_URL,
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL,
    commentaryAiPerMinute: env.COMMENTARY_AI_PER_MINUTE,
    commentaryAiPerDay: env.COMMENTARY_AI_PER_DAY,
    vapidPublicKey: env.VAPID_PUBLIC_KEY,
    vapidPrivateKey: env.VAPID_PRIVATE_KEY,
    vapidSubject: env.VAPID_SUBJECT,
    demoBallIntervalMs: env.DEMO_BALL_INTERVAL_MS,
    demoOversPerInnings: env.DEMO_OVERS_PER_INNINGS,
  };
}

export const config = loadConfig();
