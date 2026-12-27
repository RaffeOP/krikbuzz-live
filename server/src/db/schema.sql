-- Every table Krikbuzz Live stores data in.
-- initDb.ts runs this whole file when the server starts and the file has changed since the
-- last run. The database may then hold any older version, so every statement uses
-- IF [NOT] EXISTS: it adds what is missing and leaves the rest alone.
-- Note that IF NOT EXISTS also means editing a column here does NOT alter a table
-- that already exists; that needs an explicit ALTER TABLE statement.

-- People who can log in. Emails are lower-cased by the API before they get here,
-- so UNIQUE also stops "Fan@x.com" and "fan@x.com" becoming two accounts.
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz DEFAULT now()
);

-- The id is readable text rather than a uuid because the always-live match must
-- be reachable at /api/matches/demo.
CREATE TABLE IF NOT EXISTS matches (
  id              text PRIMARY KEY,
  title           text NOT NULL,
  team_a          text NOT NULL,
  team_b          text NOT NULL,
  status          text NOT NULL DEFAULT 'live',
  current_innings int NOT NULL DEFAULT 1,
  overs_limit     int NOT NULL DEFAULT 10,
  created_at      timestamptz DEFAULT now()
);

-- The demo match is played again and again under one id, and seq keeps counting
-- from one game into the next. first_seq is the seq of the first ball of the game
-- being played now, so the scorecard knows which balls belong to it.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS first_seq int NOT NULL DEFAULT 1;

-- The 3 highlights of the innings that ended last, as { innings, battingTeam, highlights }.
-- NULL until the first innings is over. It is stored as one JSON value because it is only
-- ever written and read as a whole.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS latest_innings_summary jsonb;

-- One row per delivery. The scoreboard is always added up from these rows, so
-- there is no separate total that could drift away from the balls.
--   seq        counts 1, 2, 3... within a match and never restarts, not between
--              innings and not when the demo starts over. A reconnecting fan sends
--              the last seq they saw and gets every row above it.
--   is_legal   false for wides and no-balls: their runs count, but the ball has
--              to be bowled again, so it does not move the over forward.
--   commentary stays NULL until the text is ready, so a slow commentary line
--              never holds up the ball itself.
-- UNIQUE (match_id, seq) does two jobs. It makes storing the same ball twice
-- impossible, and Postgres enforces it with an index on exactly (match_id, seq),
-- which is the index the "every ball after seq" query needs. Adding a second
-- index on the same columns would only slow down every insert.
CREATE TABLE IF NOT EXISTS balls (
  id           bigserial PRIMARY KEY,
  match_id     text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  seq          int NOT NULL,
  innings      int NOT NULL,
  over_number  int NOT NULL,
  ball_in_over int NOT NULL,
  is_legal     boolean NOT NULL,
  runs         int NOT NULL,
  extras       int NOT NULL DEFAULT 0,
  extra_type   text,
  wicket       boolean NOT NULL DEFAULT false,
  wicket_type  text,
  batsman      text NOT NULL,
  bowler       text NOT NULL,
  commentary   text,
  created_at   timestamptz DEFAULT now(),
  UNIQUE (match_id, seq)
);

-- The batter at the other end when the ball was bowled. Without it nobody could
-- tell from the stored balls who faces next after a single.
ALTER TABLE balls ADD COLUMN IF NOT EXISTS non_striker text;

-- A fan's guess for how many runs an over will produce.
-- `scored` records that points were already handed out for this row, so scoring
-- the same over twice cannot award the points twice.
CREATE TABLE IF NOT EXISTS predictions (
  id             bigserial PRIMARY KEY,
  match_id       text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  innings        int NOT NULL,
  over_number    int NOT NULL,
  bucket         text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points_awarded int NOT NULL DEFAULT 0,
  scored         boolean NOT NULL DEFAULT false,
  created_at     timestamptz DEFAULT now()
);

-- Which game of the match the guess is for (see matches.first_seq). The demo plays
-- over 3 again every few minutes, and a fan may predict it once in each game.
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS first_seq int NOT NULL DEFAULT 1;

-- The first version of this table allowed one guess per over for all games together.
-- These two lines remove that rule and its index from databases that still have them.
ALTER TABLE predictions
  DROP CONSTRAINT IF EXISTS predictions_match_id_user_id_innings_over_number_key;
DROP INDEX IF EXISTS idx_predictions_match_id_innings_over_number;

-- This is what really enforces "one prediction per fan per over": even if two requests
-- arrive at the same instant, Postgres accepts one and rejects the other.
CREATE UNIQUE INDEX IF NOT EXISTS idx_predictions_one_per_fan_per_over
  ON predictions (match_id, first_seq, user_id, innings, over_number);

-- When an over ends we need every fan's guess for that one over. The unique index has
-- user_id in the middle, so it cannot jump straight to an over across all fans. This
-- index can.
CREATE INDEX IF NOT EXISTS idx_predictions_match_id_first_seq_innings_over_number
  ON predictions (match_id, first_seq, innings, over_number);

-- Chat messages that passed moderation. user_name is copied in at send time so
-- the chat history loads from this table alone, without a join to users.
CREATE TABLE IF NOT EXISTS chat_messages (
  id         bigserial PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  user_name  text NOT NULL,
  text       text NOT NULL,
  created_at timestamptz DEFAULT now()
);

-- Opening the chat asks for the newest messages of one match: match_id picks the
-- match, created_at gives them in time order without a separate sort.
CREATE INDEX IF NOT EXISTS idx_chat_messages_match_id_created_at
  ON chat_messages (match_id, created_at);

-- Browsers that asked for wicket notifications. The endpoint is the unique
-- address the browser vendor gives each device. user_id may be NULL because a
-- device can keep its notifications after the account is deleted.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users (id) ON DELETE SET NULL,
  endpoint   text UNIQUE NOT NULL,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz DEFAULT now()
);
