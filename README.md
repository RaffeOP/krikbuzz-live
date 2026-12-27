# Krikbuzz Live

A live cricket match centre for the phone. The score, a ball-by-ball feed with commentary, over predictions with a leaderboard, fan chat, and a box where you can ask questions about the match by typing or speaking.

**Live app:** https://krikbuzzserver-production-04ba2765.up.railway.app

A simulator plays a demo match without end, one ball every 2.5 seconds, so there is always something to watch.

## The umpire

Cricket has its own sign language, and the app uses it for the balls. An umpire stands next to the stumps on the scoreboard and signals every four, six, wicket and extra as it happens. For any other ball he clicks his counter, as real umpires do. A four rolls away over the grass, a six flies over the score, and when a batter is bowled, stumped or run out, the bails come off. Tap a signal in the feed and he shows it again. Tap him and he teaches the signals one after the other.

The colour of the page tells who is batting: sky blue for India, yellow for Australia, and red for a moment when a wicket falls. In "Ask the match" a small third umpire makes the sign for a review while a question is being checked, and the one for dead ball if the match data has no answer. For predictions, the three ranges lie on a ruler of runs, and every finished over of the match stands on it in the colour of its team.

## How it is built

One Node process serves everything from one port: the React app, the REST API and the WebSocket at `/ws`. Postgres stores users, balls, predictions and chat. Redis passes live events between servers when more than one is running. Gemini writes commentary, answers questions and judges chat messages.

[ARCHITECTURE.md](ARCHITECTURE.md) has the diagram, the data model and the reasons behind the main decisions.

| Folder | What is in it |
| --- | --- |
| `server/src/cricket` | Scorecard, storing balls, simulator, predictions |
| `server/src/realtime` | WebSocket hub and Redis |
| `server/src/ai` | Commentary, questions, moderation, innings summary |
| `server/scripts` | Contract test and load test |
| `client/src` | The React app |

## Run it locally

You need Node 22 or newer and a Postgres database. A free one from [Neon](https://neon.com) works for development.

```bash
npm install --include=dev
cp .env.example .env
```

Open `.env` and set `DATABASE_URL` and `JWT_SECRET`. Every other setting is optional and explained in the file.

```bash
npm run build && npm start
```

Open http://localhost:3000. The server creates its tables, the demo match and the test logins on the first start.

For development, `npm run dev` starts the server and Vite together, with the app on http://localhost:5173.

On a host such as Render or Railway, use `npm install --include=dev && npm run build` as the build command and `npm start` as the start command. Without `--include=dev`, hosts that set `NODE_ENV=production` skip the build tools.

## Test logins

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@krikbuzz.live` | `Admin@123` |
| Fan | `fan@krikbuzz.live` | `Fan@123` |
| Fan | `fan2@krikbuzz.live` | `Fan@123` |

The login dialog has buttons for the first two. An admin also sees a "Simulate a ball" panel.

## Tests

| Command | What it does |
| --- | --- |
| `npm test` | 303 tests. The server tests use the database from `.env` and delete what they create. |
| `npm run test:contract` | Calls every endpoint of the API contract on a running server and prints a table. |
| `npm run test:load` | Connects 50 fans, measures delivery, then cuts 10 connections and checks the replay. |

The last two need a running server. They use http://localhost:3000 unless you set another address:

```bash
TARGET_URL=https://your-app.example npm run test:contract
```

Results from 27 December 2026:

- **Local MacBook (cloud DB):** 21 of 21 contract checks passed; 50 fans received each ball within 3 ms of each other (394–466 ms from request to last fan), and 10 dropped fans caught up with zero gaps or doubles.
- **Live Railway deploy (`https://krikbuzzserver-production-04ba2765.up.railway.app`):** 21 of 21 contract checks passed; 50 concurrent WebSocket fans received balls 180–182 within 305–442 ms first-to-last fan (650–773 ms request-to-last across the internet), and 10 dropped fans at ball 182 reconnected cleanly with missed balls 183–185 in order.

## Features

| | Feature | Notes |
| --- | --- | --- |
| M1 | Sign-up, login, fan and admin roles | Roles are checked on the server |
| M2 | Ball storage and scoreboard | Every score is added up from the stored balls |
| M3 | Live feed with replay after a reconnect | Also closes gaps when messages arrive out of order |
| M4 | Predictions and leaderboard | 10 points for the right range, 3 for the one next to it |
| M5 | Fan chat, rate limit, moderation | Word filter first, then Gemini |
| M6a | A commentary line for every ball | Gemini within a budget, a template line for the rest |
| M6b | Ask the match | Every number in an answer is checked against the data |
| M7 | Mobile layout, loading and error states, accessibility | Automated WCAG A/AA audit without findings |
| G1 | Several servers with Redis pub/sub | Tested with two servers side by side |
| G2 | Innings summary with 3 highlights | Stored, so late arrivals see it too |
| Bonus | Wicket notifications | Web Push, or an in-app alert where push is not available |
| Bonus | Offline scorecard (PWA) | Shows the last saved score and catches up afterwards. Every new build replaces the stored files |
| Bonus | Voice input for "Ask the match" | Chrome, Edge and Safari |

## Known limits

- With a free Gemini key, most commentary lines are templates. The demo match has about 35,000 balls a day. The free tier allowed 15 calls a minute in our tests, and its daily limit is reported to be about 500. With a paid key, raise `COMMENTARY_AI_PER_MINUTE` and `COMMENTARY_AI_PER_DAY`.
- When Gemini is slow or over its quota, chat is moderated by the word filter alone, and a subtle insult can get through.
- The first over of a new demo match cannot be predicted, because the match begins with its first ball.
- The admin login for the demo is public, so anyone can bowl balls in the demo match. For a real match, change that password.
- The number of open WebSocket connections per visitor is not limited.
- The automated tests cover sending wicket alerts and showing them, but not the delivery to a real phone. That has to be tried by hand.
- Neon's free plan is too small for a match that never stops. The balls alone use up its 5 GB of monthly traffic in about 13 days. The live deployment runs on Railway Postgres instead.

## AI usage log

### In building the project

Most of the code, the tests and these documents were written with an AI coding assistant. I worked in phases. For each one I wrote a specification with the endpoints, tables, rules and tests I wanted. The assistant wrote the code, ran it, and reported results, problems and open questions, which I then decided.

| Phase | What the assistant worked on |
| --- | --- |
| 1 | Project setup, database schema, login |
| 2 | Scorecard, simulator, WebSocket replay, Redis |
| 3 | Predictions, leaderboard, chat, rate limit, moderation |
| 4 | Commentary, Ask the match, innings summary |
| 5 | The React app, offline mode, push alerts, voice input |
| 6 | Contract test, load test, documentation |
| 7 | Two redesigns of the app. The current one is built around the umpire |
| 8 | A review of design and reliability: stumps, ball flight, service worker versions, lost database connections |
| 9 | A security test against the running server, limits against scripts, and an audit of all comments and documents |

Decisions I made along the way include the replay protocol (mark the fan as replaying first, then query), the scoring rules, bcrypt cost 10 so that a login rush does not slow down the server, no pause between demo matches, and giving moderation and questions priority over commentary.

Running the code turned up problems that then changed the design. Fifty logins at once froze the live feed for five seconds, so passwords are now hashed one at a time. Applying the schema on every start caused a database deadlock, so it now runs only when the file has changed. The planned model, `gemini-2.5-flash`, was closed to new users, so the model became a setting. A database connection that was cut during a transaction stopped the whole server, so transactions now listen for that error. Sixty password guesses sent at the same moment all got past the first version of the login limit, so it now checks again after each password.

### Inside the app

The app uses `gemini-3.5-flash-lite` through the `@google/genai` SDK. The full prompts are in the files below, in the constant `INSTRUCTIONS`.

| Use | Prompt | Gemini receives | Temperature | Timeout | Without Gemini |
| --- | --- | --- | --- | --- | --- |
| Commentary | [commentary.ts](server/src/ai/commentary.ts) | One ball | 0.4 | 2.5 s | Template line |
| Ask the match | [askMatch.ts](server/src/ai/askMatch.ts) | The question and a sheet of match facts | 0 | 5 s | Rules for common questions, otherwise a refusal |
| Moderation | [moderate.ts](server/src/ai/moderate.ts) | One chat message | 0 | 4.5 s | Word filter |
| Innings summary | [inningsSummary.ts](server/src/ai/inningsSummary.ts) | The facts of one innings | 0.3 | 5 s | Three template sentences |
