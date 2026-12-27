// Signup and login. app.ts mounts this router at /api/auth.
// Both routes answer with the same shape, { token, user }, so the client treats a
// new account and a returning fan identically.
// Critical rule: nobody can sign up as an admin. The role is written by the server
// and any `role` sent in the request is ignored.
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';

import { pool } from '../db/pool.js';
import { createAttemptLimit } from '../lib/attemptLimit.js';
import { isDuplicateRow, sendError, sendTooMany, sendValidationError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { personNameSchema } from '../lib/personName.js';
import { type AuthUser, signToken } from '../lib/tokens.js';
import { limitPerIp } from '../middleware/limitPerIp.js';

const MIN_PASSWORD_LENGTH = 6;
const MAX_EMAIL_LENGTH = 254;

// Far more than one household or office needs, but it stops a script from creating accounts
// without end.
const MAX_SIGNUPS_PER_MINUTE = 120;

// Ten wrong passwords in five minutes are more than anyone mistypes. The count is for one email
// from one address, so an attacker can only lock out themselves and not the owner of the account.
const MAX_WRONG_PASSWORDS = 10;
const LOCKOUT_MS = 5 * 60_000;
const wrongPasswords = createAttemptLimit(MAX_WRONG_PASSWORDS, LOCKOUT_MS);

// Phones like to capitalise the first letter and add a trailing space. Cleaning
// the email up before checking it means "Fan@x.com " and "fan@x.com" are the same
// account at both signup and login.
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(MAX_EMAIL_LENGTH)
  .pipe(z.email('Enter a valid email address'));

const signupSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
    // bcrypt only looks at the first 72 bytes and silently ignores the rest. We
    // refuse longer passwords instead of quietly protecting only part of them.
    .refine((password) => !bcrypt.truncates(password), 'Password is too long'),
  name: personNameSchema,
});

// Login only checks that a password was sent. The length rules belong to signup;
// here a password is simply right or wrong.
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password'),
});

export const authRouter = Router();

/**
 * POST /api/auth/signup { email, password, name } -> 201 { token, user }
 * 400 if a field is missing or invalid, 409 if the email already has an account, 429 for more
 * than 120 sign-ups a minute from one address.
 */
authRouter.post('/signup', limitPerIp(MAX_SIGNUPS_PER_MINUTE), async (req, res) => {
  const body = signupSchema.safeParse(req.body);
  if (!body.success) return sendValidationError(res, body.error);

  const { email, password, name } = body.data;
  const passwordHash = await hashPassword(password);

  try {
    // We insert straight away instead of first asking "is this email taken?".
    // Two signups at the same moment could both hear "no" and both go ahead. The
    // UNIQUE rule on email lets exactly one of them through.
    // RETURNING names its columns so the password hash never leaves the database.
    const { rows } = await pool.query<AuthUser>(
      `INSERT INTO users (email, name, password_hash, role)
       VALUES ($1, $2, $3, 'fan')
       RETURNING id, email, name, role`,
      [email, name, passwordHash],
    );
    const user = rows[0];
    if (!user) throw new Error('Signup insert returned no row');

    res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    if (isDuplicateRow(err)) {
      return sendError(res, 409, 'EMAIL_TAKEN', 'This email already has an account. Try logging in.');
    }
    // Anything else is unexpected. Express 5 passes errors from async routes to
    // the error handler in app.ts, which logs it and answers 500.
    throw err;
  }
});

/**
 * POST /api/auth/login { email, password } -> 200 { token, user }
 * 400 if a field is missing, 401 if the email and password do not match, 429 after 10 wrong
 * passwords for the same email from the same address.
 */
authRouter.post('/login', async (req, res) => {
  const body = loginSchema.safeParse(req.body);
  if (!body.success) return sendValidationError(res, body.error);

  const { email, password } = body.data;
  const attemptKey = `${req.ip} ${email}`;
  const refuseIfLocked = (): boolean => {
    const waitMs = wrongPasswords.getWaitMs(attemptKey);
    if (waitMs === 0) return false;
    sendTooMany(res, 'Too many wrong passwords. Please try again in a few minutes.', waitMs);
    return true;
  };
  if (refuseIfLocked()) return;

  const { rows } = await pool.query<AuthUser & { password_hash: string }>(
    'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
    [email],
  );
  const account = rows[0];

  // An unknown email and a wrong password get the same answer on purpose, so this
  // route cannot be used to find out who has an account.
  const isPasswordCorrect = await verifyPassword(password, account?.password_hash);
  // Asked again, because a script can send a hundred guesses at once. All of them get past the
  // first check, but they are verified one by one. After the tenth wrong one, the others are
  // refused here without a hint whether they were right.
  if (refuseIfLocked()) return;
  if (!account || !isPasswordCorrect) {
    wrongPasswords.add(attemptKey);
    return sendError(res, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  }

  wrongPasswords.clear(attemptKey);

  // Copy the public fields by name so password_hash cannot slip into the response.
  const user: AuthUser = {
    id: account.id,
    email: account.email,
    name: account.name,
    role: account.role,
  };
  res.json({ token: signToken(user), user });
});
