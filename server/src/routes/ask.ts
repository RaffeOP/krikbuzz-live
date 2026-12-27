// "Ask the match". app.ts mounts this router at /api/matches.
// It is open to visitors: the answers only contain what the public scoreboard shows as well.
// Critical rule: the facts are read from the database for every question. An answer from a
// moment ago could already be wrong by a wicket.
import { Router } from 'express';
import { z } from 'zod';

import { answerQuestion } from '../ai/askMatch.js';
import { buildMatchFacts } from '../ai/matchFacts.js';
import { findMatch, loadStoredGames } from '../cricket/matchStore.js';
import { sendError, sendValidationError } from '../lib/errors.js';
import { limitPerIp } from '../middleware/limitPerIp.js';

const MAX_QUESTION_LENGTH = 400;

// Every question can cost a Gemini call, and no login is needed to ask one.
const MAX_QUESTIONS_PER_MINUTE = 60;

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Ask a question first')
    .max(MAX_QUESTION_LENGTH, `Keep it under ${MAX_QUESTION_LENGTH} characters`),
});

export const askRouter = Router();

/**
 * POST /api/matches/:id/ask { question } -> 200 { answer }
 * A question the data cannot answer is not an error: it also gets 200, with a sentence that
 * says so. 400 for an empty or oversized question, 404 for an unknown match, 429 for more than 60
 * questions a minute from one address.
 */
askRouter.post<{ id: string }>('/:id/ask', limitPerIp(MAX_QUESTIONS_PER_MINUTE), async (req, res) => {
  const body = askSchema.safeParse(req.body);
  if (!body.success) return sendValidationError(res, body.error);

  const match = await findMatch(req.params.id);
  if (!match) return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');

  // loadStoredGames separates the games in one query. If a new game starts right now, we get
  // either the old one or the new one, never a mix of both.
  const [, currentGame = []] = await loadStoredGames(match.id);
  const facts = buildMatchFacts(match, currentGame);
  res.json({ answer: await answerQuestion(body.data.question, facts) });
});
