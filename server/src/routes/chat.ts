// The fan chat of a match. app.ts mounts this router at /api/matches.
// Reading is public, posting needs a login. New messages reach the fans over the WebSocket;
// the GET route is for the history when someone opens the chat.
// Critical rule: a message passes every check before it is saved or sent to anyone. The
// cheap checks come first, so a flood of messages never gets as far as the AI.
import { Router } from 'express';
import { z } from 'zod';

import { moderateMessage } from '../ai/moderate.js';
import { findMatch } from '../cricket/matchStore.js';
import { pool } from '../db/pool.js';
import { takeChatSlot } from '../lib/chatRateLimit.js';
import { sendError, sendTooMany, sendValidationError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import type { ChatMessage } from '../realtime/events.js';
import { matchBus } from '../realtime/redisBus.js';

const MAX_MESSAGE_LENGTH = 300;
const HISTORY_LENGTH = 50;

const CHAT_COLUMNS = 'id, user_id, user_name, text, created_at';

const chatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Write a message first')
    .max(MAX_MESSAGE_LENGTH, `Keep it under ${MAX_MESSAGE_LENGTH} characters`),
});

export const chatRouter = Router();

/**
 * GET /api/matches/:id/chat -> 200 { messages }, the newest 50 with the oldest of them
 * first, the way a chat is read. 404 for an unknown match.
 */
chatRouter.get('/:id/chat', async (req, res) => {
  const match = await findMatch(req.params.id);
  if (!match) return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');

  // The inner query has to sort newest first, or LIMIT would keep the 50 oldest messages.
  // The outer one turns those 50 around.
  const { rows } = await pool.query<ChatMessage>(
    `SELECT ${CHAT_COLUMNS}
     FROM (
       SELECT ${CHAT_COLUMNS} FROM chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2
     ) AS newest
     ORDER BY created_at ASC, id ASC`,
    [match.id, HISTORY_LENGTH],
  );
  res.json({ messages: rows });
});

/**
 * POST /api/matches/:id/chat { text } -> 201 { message }
 * 400 if the text is empty or too long, 401 without a login, 404 for an unknown match, 429
 * with retryAfterMs after 5 messages in 10 seconds, 422 with a reason if moderation blocks
 * it. A refused message is neither saved nor shown to anyone.
 */
chatRouter.post<{ id: string }>('/:id/chat', requireAuth, async (req, res) => {
  // requireAuth always sets the user. This check is how TypeScript learns that.
  if (!req.user) return sendError(res, 401, 'NOT_AUTHENTICATED', 'Please log in to continue.');

  const body = chatSchema.safeParse(req.body);
  if (!body.success) return sendValidationError(res, body.error);
  const { text } = body.data;

  const match = await findMatch(req.params.id);
  if (!match) return sendError(res, 404, 'MATCH_NOT_FOUND', 'This match does not exist.');

  const slot = await takeChatSlot(matchBus.getRedis(), match.id, req.user.id);
  if (!slot.isAllowed) {
    return sendTooMany(res, 'You are sending messages too fast.', slot.retryAfterMs);
  }

  const verdict = await moderateMessage(text);
  if (!verdict.allowed) {
    res.status(422).json({ error: 'Message blocked by moderation', reason: verdict.reason });
    return;
  }

  const { rows } = await pool.query<ChatMessage>(
    `INSERT INTO chat_messages (match_id, user_id, user_name, text)
     VALUES ($1, $2, $3, $4)
     RETURNING ${CHAT_COLUMNS}`,
    [match.id, req.user.id, req.user.name, text],
  );
  const message = rows[0];
  if (!message) throw new Error('Chat insert returned no row');

  matchBus.publish(match.id, { type: 'chat', message });
  res.status(201).json({ message });
});
