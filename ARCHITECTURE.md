# Architecture

## Overview

```mermaid
flowchart TD
  subgraph Phone
    UI[React app]
    SW[Service worker]
    LS[(Saved scorecard)]
  end

  subgraph Server["Node server, one port"]
    API[Express: API and static files]
    HUB[WebSocket hub]
    SIM[Ball simulator]
    COMMIT[commitBall]
    BG[Background work]
  end

  PG[(Postgres)]
  REDIS[(Redis pub/sub)]
  OTHER[Other servers]
  GEMINI[Gemini]
  PUSH[Browser push services]

  UI -- REST --> API
  UI <-- "/ws?since=seq" --> HUB
  UI --> LS
  SIM --> COMMIT
  API -- "admin: simulate" --> COMMIT
  COMMIT -- "1. store ball and points" --> PG
  COMMIT -- "2. announce" --> HUB
  COMMIT -- "2. announce" --> REDIS
  COMMIT -- "3. start" --> BG
  REDIS <--> OTHER
  REDIS --> HUB
  HUB -- "missed balls" --> PG
  BG -- "commentary, summary" --> GEMINI
  API -- "chat, questions" --> GEMINI
  BG -- "wicket alerts" --> PUSH
  PUSH --> SW
```

Every ball takes the same path, whether the simulator or an admin bowled it:

1. `commitBall` locks the match row, works out the over, the batters and the bowler, and stores the ball. If the ball ends an over, the prediction points are awarded in the same transaction.
2. After the commit, the ball goes to the fans on this server and, through Redis, to the other servers.
3. Commentary, wicket alerts and the innings summary run in the background and reach the fans as separate messages.

## Data model

```mermaid
erDiagram
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  users |o--o{ push_subscriptions : "may own"

  matches {
    text id PK
    int current_innings
    int overs_limit
    int first_seq "first ball of the current game"
    jsonb latest_innings_summary
  }
  balls {
    text match_id FK
    int seq "never restarts"
    int innings
    int over_number
    int ball_in_over
    boolean is_legal
    int runs
    int extras
    boolean wicket
    text batsman
    text non_striker
    text bowler
    text commentary "NULL until written"
  }
  predictions {
    text match_id FK
    int first_seq "which game"
    uuid user_id FK
    int innings
    int over_number
    text bucket
    int points_awarded
    boolean scored
  }
  users {
    uuid id PK
    text email UK
    text password_hash
    text role
  }
  chat_messages {
    text match_id FK
    uuid user_id FK
    text text
  }
  push_subscriptions {
    text endpoint UK
    uuid user_id FK
  }
```

The full definition with comments is in [schema.sql](server/src/db/schema.sql).

### Why scores are not stored

There is no column for a team's total. The scorecard is added up from the balls each time, by one pure function ([scorecard.ts](server/src/cricket/scorecard.ts)). A stored total could drift from the balls after a bug or a manual fix. An innings has about 60 rows, so adding them up costs almost nothing.

### Why seq never restarts

The demo match is played again and again under the same id. If `seq` went back to 1 with each new game, a fan who left at ball 118 and came back during the next game would ask for "everything after 118" and get nothing.

So `seq` keeps counting, and `matches.first_seq` marks where the current game begins. The scorecard only uses balls from there on. When a new game starts, the one that just ended is kept and the one before it is deleted. A fan who was away during the change gets the end of the old game and the start of the new one, and the table never holds more than two games.

Predictions carry `first_seq` as well. Over 3 comes around every few minutes, and a fan may predict it once in each game.

### Indexes

| Index | Used for |
| --- | --- |
| `balls (match_id, seq)`, unique | "Every ball after seq", and no two balls with the same number |
| `predictions (match_id, first_seq, user_id, innings, over_number)`, unique | One guess per fan and over, even if two requests arrive together |
| `predictions (match_id, first_seq, innings, over_number)` | Finding all guesses for the over that just ended |
| `chat_messages (match_id, created_at)` | The newest 50 messages |

## Decisions and their price

### One process and one port

Express and the WebSocket hub share a port, and Express also serves the built app. That means one thing to deploy, no CORS in production and no second address to configure. The price is that a deploy cuts all live connections. Fans reconnect by themselves and get the balls they missed.

### Passwords are hashed one at a time

bcryptjs runs on the same thread that delivers the balls. In our test, 50 logins at once blocked that thread for 5 seconds. The hashes now wait in a queue ([turnQueue.ts](server/src/lib/turnQueue.ts)), and the longest pause fell to about 100 ms. The queue holds 200 logins. After that the server answers 503 at once, because otherwise a flood of fake logins could keep real fans waiting for minutes. In a login rush some fans wait longer to get in, while the score keeps moving for everyone. Moving the hashing to worker threads would be the next step.

### Database connections stay open

The server opens all 10 Postgres connections at startup and never closes an idle one. Opening one during a rush went wrong in our tests: with 50 fans arriving together, an attempt sometimes hung, and the fan who was waiting for it got nothing for 15 seconds. The price is 10 open connections per server, even when nobody is watching.

### Redis only carries events to other servers

A server hands each ball directly to its own fans and uses Redis for the others. Upstash's free tier allows 500,000 commands a month, and the demo match publishes more than a million balls in that time. If every ball had to go through Redis, the live feed would stop about two weeks into the month.

When Redis is down, a second server learns about missing balls late: it notices the gap at the next message it gets. If Redis stays down, its fans see only the balls bowled on their own server until one of those reveals the gap.

Each server runs its own simulator. Before bowling, it checks under the match lock whether a ball was bowled less than 2 seconds ago. Two servers therefore take turns and do not play at double speed.

### Push alerts

The server sends requests to addresses that browsers hand in. Without a check, someone could register an internal address and use the server to reach it (SSRF). [push.ts](server/src/routes/push.ts) accepts only HTTPS addresses of the push services of Google, Mozilla, Apple and Microsoft.

The demo match loses a wicket about once a minute, day and night. A device gets alerts for 3 hours after the app was last open. The app renews the 3 hours when it is opened and once an hour while it stays open.

### Every build has its own offline cache

The service worker ([sw.js](client/public/sw.js)) stores the app for offline use. A browser only replaces a service worker when the file itself has changed, so the build writes a fingerprint of all its files into it. Any change to the app then installs a new service worker, which stores the new files in a cache of its own and deletes the older caches. Building the same code again changes nothing.

Opening the page always asks the server first and uses the stored page only after 4 seconds without an answer, or if the server fails. Requests to `/api` and `/ws` never touch the cache. The price of the separate caches is that every deploy downloads the whole app again, about 160 kB.

### Limits against scripts

| What | Limit | Counted per |
| --- | --- | --- |
| Chat messages | 5 in 10 seconds | Fan and match, shared by all servers through Redis |
| Wrong passwords | 10 in 5 minutes | Email and address |
| Questions to "Ask the match" | 60 a minute | Address |
| Sign-ups | 120 a minute | Address |
| Push subscriptions | 30 a minute | Address |

The last four are kept in the memory of each server ([attemptLimit.ts](server/src/lib/attemptLimit.ts)), so two servers together allow twice as much. They are set high because many fans can share one address, for example in a stadium. In production the server reads the address from the header that the host's proxy adds, and trusts exactly one proxy.

### Login tokens last 24 hours

The API contract has one token and no refresh route. A short lifetime would log fans out during a match. The price is that a changed role takes effect only when the old token runs out.

## How a reconnecting fan gets the missed balls

The app remembers the `seq` of the last ball it received, also across page reloads. When it connects again, it sends that number as `since`.

The difficult part is a ball that is bowled while the server is still reading the old ones from Postgres. It is too late for the query and too early for a fan who is not live yet. The hub closes this window by registering the fan before it runs the query:

```mermaid
sequenceDiagram
  participant Fan
  participant Hub
  participant Postgres
  participant commitBall

  Fan->>Hub: connect, since=57
  Hub->>Hub: register fan as "replaying"
  Hub->>Postgres: stored balls of this match
  commitBall->>Postgres: store ball 60
  commitBall->>Hub: ball 60
  Hub->>Hub: fan is replaying, keep 60 in liveBuffer
  Postgres-->>Hub: balls up to 59 or 60
  Hub->>Fan: 58, 59 (and 60 if the query saw it)
  Hub->>Hub: go through liveBuffer, skip what was sent
  Hub->>Fan: 60 if not sent yet
  Hub->>Hub: fan is "live"
```

From the moment the query returns, nothing is awaited. Node runs the rest in one go, so no ball can slip in between.

The same function repairs gaps. With two servers, Redis can deliver ball 61 before ball 60. The hub sees that a number was skipped, puts the fan back into "replaying" and reads from Postgres. This works because a ball is always stored before it is announced.

A client that has heard nothing for 12 seconds treats the connection as dead and reconnects, with growing pauses between attempts. The pauses have a random part, so that not everyone returns in the same second after an outage.

The code is in [wsHub.ts](server/src/realtime/wsHub.ts) and [useMatchSocket.ts](client/src/hooks/useMatchSocket.ts).

## How the AI is kept from inventing statistics

1. Code does the arithmetic. [matchFacts.ts](server/src/ai/matchFacts.ts) turns the balls into a sheet of facts with totals, run rates, the top scorer, the fall of wickets, runs per over and runs still needed. Gemini only has to look things up.
2. The prompt allows nothing except that sheet and gives the exact sentence to use when the sheet has no answer.
3. Code checks the result. [grounding.ts](server/src/ai/grounding.ts) takes every number from the answer and looks for it in the facts. If one is missing, the whole answer is dropped. Numbers written as words ("fifty-two") or in Hindi digits (५२) are converted first.
4. In that case, or when Gemini is not available, [fallbackAnswers.ts](server/src/ai/fallbackAnswers.ts) answers common questions from the same sheet and refuses the rest.

Commentary gets only the one ball, so it cannot know the score. A second check rejects words for things we do not store, such as "century", "cover drive" or "yorker". Innings summaries go through the number check too.

The check has two gaps. It cannot tell when a real number is given to the wrong player, and it only knows number words in English. The prompt asks for digits, and a temperature of 0 and the prepared facts make mix-ups less likely.

### Sharing the Gemini quota

All AI features use one key. Fans who are waiting for a chat message or an answer always go first. Commentary has a budget per minute and per day, is only written by Gemini while someone is watching, and stops for 45 seconds when Gemini reports that the quota is used up. Every ball that Gemini does not cover gets a template line.

## What breaks first at 100,000 fans

These are estimates from measured message sizes. The largest test so far had 50 connections.

The steady state is limited by the fan-out. A ball message is about 2.4 KB on average, because it carries the scorecard. For 100,000 fans that is 240 MB per ball, or close to 100 MB per second. One Node process would also have to make 100,000 `send` calls every 2.5 seconds on one thread, next to everything else it does. This breaks before Postgres does, because one ball costs the database the same with 1 fan or 100,000.

A restart is worse. All fans reconnect within seconds, and each one causes two queries through a pool of 10 connections. A new fan also receives the whole game, up to 290 KB. For 100,000 new fans that is 29 GB.

What I would change, in this order:

1. Run many servers behind a load balancer. The Redis channel already supports that. At 5,000 fans each, that is 20 servers. The real number per server has to be measured first.
2. Send less. A ball could carry only what changed, with a full scorecard once per over. Compression would help as well.
3. Keep the last two games in memory on each server. All fans who reconnect need the same few hundred balls, so one query per server would replace one per fan.
4. Serve the current score to new visitors as a small file through a CDN and use the WebSocket only for what follows.

Other parts would need work after that:

- Chat multiplies: every message goes to every fan. At this size it needs rooms, or a limit on how many messages per second are shown.
- Predictions arrive in a rush before each over. 100,000 inserts in 15 seconds are nearly 7,000 per second, which calls for a queue and batched inserts.
- The leaderboard is calculated from all predictions after each over. It would move to a table of running totals or a Redis sorted set.
- Moderation needs a paid quota, since every chat message is one Gemini call.
