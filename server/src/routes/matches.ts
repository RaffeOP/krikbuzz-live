// Match list, ball history and the admin's "bowl a ball" route. app.ts mounts this
// router at /api/matches.
// Reading is public, because anyone may follow the score. Only admins may add a ball.
// Critical rule: this file checks input and picks status codes. The cricket rules live
// in ballCommit.ts, so an admin's ball and a simulated ball cannot behave differently.
import { Router } from 'express';
import { z } from 'zod';

import {
  type BallInput,
  BatterAlreadyOutError,
  commitBall,
  MatchNotFoundError,
} from '../cricket/ballCommit.js';
import {
  type ExtraType,
  findMatch,
  listMatches,
  loadBallsSince,
  type WicketType,
} from '../cricket/matchStore.js';
import { randomBall } from '../cricket/simulator.js';
import { sendError, sendValidationError } from '../lib/errors.js';
import { personNameSchema } from '../lib/personName.js';
import { createTurnQueue } from '../lib/turnQueue.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';

const MAX_RUNS_PER_BALL = 6;
// The largest number that fits into the seq column.
const MAX_SEQ = 2_147_483_647;

// Each ball waits for the lock on the match and holds a database connection while it does. One
// at a time is not slower, and it leaves the other connections to the fans.
const MAX_WAITING_BALLS = 50;
const simulateInTurn = createTurnQueue(MAX_WAITING_BALLS);

const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).max(MAX_SEQ).default(0),
});

// Field names match the ball we send back, so an admin can copy a ball from the feed,
// change it and post it.
const simulateSchema = z
  .object({
    runs: z.number().int().min(0).max(MAX_RUNS_PER_BALL),
    extras: z.number().int().min(0).max(MAX_RUNS_PER_BALL),
    extra_type: z.enum(['wide', 'no_ball', 'bye', 'leg_bye']).nullable(),
    wicket: z.boolean(),
    wicket_type: z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped']).nullable(),
    batsman: personNameSchema,
    bowler: personNameSchema,
  })
  .partial();

// Nobody can be bowled off a wide or caught off a no-ball. These are the ways to get out that
// remain for each kind of extra. Byes and leg-byes only come with a run out as well, because the
// batters were running.
const WICKETS_WITH_EXTRA: Record<ExtraType, WicketType[]> = {
  wide: ['run_out', 'stumped'],
  no_ball: ['run_out'],
  bye: ['run_out'],
  leg_bye: ['run_out'],
};

/**
 * Fills in what the admin left out and refuses combinations that cannot happen in
 * cricket, since they would make the scorecard wrong. Returns a string that explains the
 * problem if the ball is impossible.
 */
function completeBall(fields: z.infer<typeof simulateSchema>): BallInput | string {
  const extraType = fields.extra_type ?? null;
  // If the admin only says "wicket", assume bowled. When there were runs or extras too, a
  // run out is the one dismissal that fits.
  const likelyWicketType = extraType || fields.runs ? 'run_out' : 'bowled';
  const ball: BallInput = {
    runs: fields.runs ?? 0,
    extras: fields.extras ?? (extraType ? 1 : 0),
    extra_type: extraType,
    wicket: fields.wicket ?? false,
    wicket_type: fields.wicket ? (fields.wicket_type ?? likelyWicketType) : null,
    batsman: fields.batsman,
    bowler: fields.bowler,
  };

  if (extraType && ball.extras === 0) return `A ${extraType} needs at least 1 extra.`;
  if (!extraType && ball.extras > 0) return 'Extras need an extra_type.';
  // Only a no-ball can also be hit for runs.
  if (extraType && extraType !== 'no_ball' && ball.runs > 0) {
    return `Runs on a ${extraType} belong in extras.`;
  }
  if (fields.wicket_type && !ball.wicket) return 'A wicket_type needs wicket to be true.';
  if (extraType && ball.wicket_type && !WICKETS_WITH_EXTRA[extraType].includes(ball.wicket_type)) {
    return `Nobody can be out ${ball.wicket_type} on a ${extraType}.`;
  }
  return ball;
}

export const matchesRouter = Router();

/** GET /api/matches -> 200 { matches } */
matchesRouter.get('/', async (_req, res) => {
  res.json({ matches: await listMatches() });
});

/**
 * GET /api/matches/:id/balls?since=<seq> -> 200 { balls }, oldest first.
 * 400 if `since` is not a whole number, 404 for an unknown match. A match without newer
 * balls is not an error and gives an empty list.
 */
matchesRouter.get('/:id/balls', async (req, res) => {
  const query = ballsQuerySchema.safeParse(req.query);
  if (!query.success) return sendValidationError(res, query.error);

  const match = await findMatch(req.params.id);
  if (!match) return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');

  res.json({ balls: await loadBallsSince(match.id, query.data.since) });
});

/**
 * POST /api/matches/:id/simulate -> 201 { type: "ball", seq, ball, scorecard }
 * Admin only: 401 without a login, 403 for a fan. An empty body bowls a random ball. The
 * answer is the same message every fan just received. 400 for an impossible ball, 404 for
 * an unknown match, 409 if the named batter is already out.
 */
matchesRouter.post<{ id: string }>('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  // Express leaves req.body undefined when nothing was sent.
  const body = simulateSchema.safeParse(req.body ?? {});
  if (!body.success) return sendValidationError(res, body.error);

  const isEmpty = Object.keys(body.data).length === 0;
  const ball = isEmpty ? randomBall() : completeBall(body.data);
  if (typeof ball === 'string') return sendError(res, 400, 'IMPOSSIBLE_BALL', ball);

  try {
    res.status(201).json(await simulateInTurn(() => commitBall(req.params.id, ball)));
  } catch (err) {
    if (err instanceof MatchNotFoundError) {
      return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');
    }
    if (err instanceof BatterAlreadyOutError) {
      return sendError(res, 409, 'BATTER_ALREADY_OUT', `${err.message}. Choose another batter.`);
    }
    throw err;
  }
});
