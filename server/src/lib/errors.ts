// Sends every error response in one shape, so the client reads them all the same
// way: { "error": { "code": "EMAIL_TAKEN", "message": "..." } }.
// `code` is for programs and never changes; `message` is a sentence for the fan.
// Critical rule: messages say what to do next and never contain stack traces, SQL
// or other internals.
import type { Response } from 'express';
import pg from 'pg';
import type { z } from 'zod';

// The codes Postgres reports for an insert that breaks a UNIQUE rule, for one that points to a
// row that does not exist, and for values it cannot store: a character that is not allowed in
// text, and a number that is too large.
const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';
const PG_INVALID_VALUES = ['22021', '22003'];

/** Answers with an error in our usual shape. Every route uses this for its 4xx answers. */
export function sendError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

/**
 * Answers 429 and says how long to wait. Retry-After is the standard header and only knows whole
 * seconds; the app uses the exact retryAfterMs for its countdown.
 */
export function sendTooMany(res: Response, message: string, retryAfterMs: number): void {
  res.set('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
  res.status(429).json({ error: { code: 'RATE_LIMITED', message }, retryAfterMs });
}

/**
 * Answers 400 when a request body fails its zod schema. `details` has one entry
 * per bad field, so a form can show each message next to the right input.
 */
export function sendValidationError(res: Response, error: z.ZodError): void {
  const details = error.issues.map((issue) => ({
    field: issue.path.join('.'),
    issue: issue.message,
  }));
  res.status(400).json({
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Some of the details are missing or not valid.',
      details,
    },
  });
}

/** True if a query failed because the row already exists: a taken email, a second guess. */
export function isDuplicateRow(err: unknown): boolean {
  return err instanceof pg.DatabaseError && err.code === PG_UNIQUE_VIOLATION;
}

/**
 * True if a query failed because the logged-in user is not in the database. A token stays valid
 * for a day, so this happens after an account was deleted or the app moved to a new database.
 */
export function isMissingUser(err: unknown): boolean {
  return (
    err instanceof pg.DatabaseError &&
    err.code === PG_FOREIGN_KEY_VIOLATION &&
    Boolean(err.constraint?.includes('user_id'))
  );
}

/** True if a query failed because of what was sent to us, not because of a fault on our side. */
export function isInvalidValue(err: unknown): boolean {
  return err instanceof pg.DatabaseError && PG_INVALID_VALUES.includes(err.code ?? '');
}
