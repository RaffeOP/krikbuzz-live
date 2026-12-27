// Placing a prediction and reading the leaderboard. app.ts mounts this router at
// /api/matches, next to the match routes.
// Guessing needs a login; the leaderboard is public.
// Critical rule: this file never decides by itself whether an over is still open. That
// check lives inside the insert in cricket/predictions.ts, where it cannot be outrun.
import { Router } from 'express';
import { z } from 'zod';

import { findMatch } from '../cricket/matchStore.js';
import {
  BUCKETS,
  loadLeaderboard,
  loadPastPredictions,
  savePrediction,
} from '../cricket/predictions.js';
import { isDuplicateRow, sendError, sendValidationError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)], { error: 'Must be 1 or 2' }),
  over: z.number().int().min(1),
  bucket: z.enum(BUCKETS, { error: `Must be one of ${BUCKETS.join(', ')}` }),
});

export const predictionsRouter = Router();

/**
 * POST /api/matches/:id/predictions { innings, over, bucket } -> 201 { prediction }
 * 400 if a field is wrong or the over does not exist in this match, 401 without a login,
 * 404 for an unknown match, 409 if the over is closed or the fan already guessed it.
 */
predictionsRouter.post<{ id: string }>('/:id/predictions', requireAuth, async (req, res) => {
  // requireAuth always sets the user. This check is how TypeScript learns that.
  if (!req.user) return sendError(res, 401, 'NOT_AUTHENTICATED', 'Please log in to continue.');

  const body = predictionSchema.safeParse(req.body);
  if (!body.success) return sendValidationError(res, body.error);

  const match = await findMatch(req.params.id);
  if (!match) return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');
  if (body.data.over > match.overs_limit) {
    const message = `This match has only ${match.overs_limit} overs per innings.`;
    return sendError(res, 400, 'NO_SUCH_OVER', message);
  }

  try {
    const prediction = await savePrediction(match.id, req.user.id, body.data);
    if (!prediction) {
      return sendError(res, 409, 'OVER_LOCKED', 'This over has already started. Try the next one.');
    }
    res.status(201).json({ prediction });
  } catch (err) {
    if (isDuplicateRow(err)) {
      return sendError(res, 409, 'ALREADY_PREDICTED', 'You already made a prediction for this over.');
    }
    throw err;
  }
});

/**
 * GET /api/matches/:id/predictions -> 200 { predictions }, the fan's own latest 20 guesses.
 * 401 without a login. Other fans' guesses are never sent, so nobody can copy them.
 */
predictionsRouter.get<{ id: string }>('/:id/predictions', requireAuth, async (req, res) => {
  if (!req.user) return sendError(res, 401, 'NOT_AUTHENTICATED', 'Please log in to continue.');
  res.json({ predictions: await loadPastPredictions(req.params.id, req.user.id) });
});

/**
 * GET /api/matches/:id/leaderboard -> 200 { leaderboard }, best fan first. An empty list
 * means nobody has guessed yet. 404 for an unknown match.
 */
predictionsRouter.get('/:id/leaderboard', async (req, res) => {
  const match = await findMatch(req.params.id);
  if (!match) return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');

  res.json({ leaderboard: await loadLeaderboard(match.id) });
});
