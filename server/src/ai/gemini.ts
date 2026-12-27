// The only file that talks to Gemini. Moderation, commentary, "Ask the match" and the
// innings summary all go through askGemini(), which checks the shape of every answer.
//
// All of them share one quota, and on the free tier it is small: 15 calls a minute and
// about 500 a day. The simulator alone bowls 24 balls a minute.
// Critical rule: a fan who is waiting always goes first. Commentary runs in the background
// on a budget that leaves room for chat and questions, and it stops completely for a while
// whenever Gemini says the quota is used up.
import { ApiError, GoogleGenAI } from '@google/genai';
import { z } from 'zod';

import { config } from '../config.js';

const COOLDOWN_MS = 45_000;
const ONE_MINUTE_MS = 60_000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const HTTP_TOO_MANY_REQUESTS = 429;

// Gemini sometimes answers "busy, try again". For a waiting fan, one quick retry usually
// works and still fits in the timeout. Background calls never retry, because during a rush
// that would only add to it. (The SDK by itself would try 5 times, with long pauses.)
const RETRY_ONCE = { attempts: 2, initialDelay: 0.1, maxDelay: 0.2 };
const NO_RETRY = { attempts: 1 };

export interface GeminiRequest<T> {
  instructions: string;
  // Sent as JSON, which keeps a clear border between our instructions and outside text.
  input: unknown;
  schema: z.ZodType<T>;
  temperature: number;
  timeoutMs: number;
  // True for work nobody is waiting for. It is skipped when the budget runs out.
  isBackground?: boolean;
}

/** Gemini would not even look at the text. For moderation, that is an answer in itself. */
export class GeminiRefusedError extends Error {}

const client = config.geminiApiKey ? new GoogleGenAI({ apiKey: config.geminiApiKey }) : undefined;

let cooldownEndsAt = 0;

// When the background calls of the last 24 hours were made. This lives in memory, so every
// server has its own budget and a restart starts a new one.
let backgroundCallTimes: number[] = [];

/** Books one background call if the cooldown and both limits allow it. */
function takeBackgroundSlot(): boolean {
  const now = Date.now();
  if (now < cooldownEndsAt) return false;

  backgroundCallTimes = backgroundCallTimes.filter((calledAt) => calledAt > now - ONE_DAY_MS);
  const callsThisMinute = backgroundCallTimes.filter((calledAt) => calledAt > now - ONE_MINUTE_MS);
  if (callsThisMinute.length >= config.commentaryAiPerMinute) return false;
  if (backgroundCallTimes.length >= config.commentaryAiPerDay) return false;

  backgroundCallTimes.push(now);
  return true;
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status === HTTP_TOO_MANY_REQUESTS || err.message.includes('RESOURCE_EXHAUSTED');
}

/**
 * Sends one request and returns the checked answer.
 *
 * Returns undefined when Gemini was not asked: there is no API key, or this is a background
 * call and its budget is used up. Throws if Gemini fails, takes longer than `timeoutMs`, or
 * answers in the wrong shape. Every caller has its own way to go on without an answer.
 */
export async function askGemini<T>(request: GeminiRequest<T>): Promise<T | undefined> {
  if (!client) return undefined;
  if (request.isBackground && !takeBackgroundSlot()) return undefined;

  try {
    const response = await client.models.generateContent({
      model: config.geminiModel,
      contents: JSON.stringify(request.input),
      config: {
        systemInstruction: request.instructions,
        temperature: request.temperature,
        responseMimeType: 'application/json',
        responseJsonSchema: z.toJSONSchema(request.schema),
        abortSignal: AbortSignal.timeout(request.timeoutMs),
        httpOptions: { retryOptions: request.isBackground ? NO_RETRY : RETRY_ONCE },
      },
    });

    const { promptFeedback, text } = response;
    if (promptFeedback?.blockReason) {
      throw new GeminiRefusedError(`Gemini refused the input: ${promptFeedback.blockReason}`);
    }
    // The model promises to follow the schema but can still get it wrong, so its answer is
    // checked like any other outside input.
    return request.schema.parse(JSON.parse(text ?? ''));
  } catch (err) {
    // The quota is shared, so it does not matter whose call ran into the limit: commentary
    // is what has to step aside. Calls from waiting fans keep going through.
    if (isQuotaError(err)) {
      if (Date.now() >= cooldownEndsAt) {
        console.warn(`Gemini quota reached, no AI commentary for ${COOLDOWN_MS / 1000} seconds`);
      }
      cooldownEndsAt = Date.now() + COOLDOWN_MS;
    }
    throw err;
  }
}
