// The two gatekeepers that run before protected routes.
// Routes list them in order: `requireAuth` for anything a logged-in fan can do,
// `requireAuth, requireAdmin` for admin-only actions.
// Critical rule: roles are enforced here, on the server. Hiding a button in the
// app is only cosmetic, because anyone can call the API directly.
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

import { sendError } from '../lib/errors.js';
import { type AuthUser, verifyToken } from '../lib/tokens.js';

// Tells TypeScript that our requests can carry a user. It is optional because
// public routes never run requireAuth.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Lets the request through only with a valid `Authorization: Bearer <token>`
 * header, and puts the user on `req.user` for the route to read. A missing,
 * expired or tampered token gets 401, which means "we don't know who you are".
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  // The word "Bearer" is case-insensitive in the HTTP standard, hence the /i.
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) {
    sendError(res, 401, 'NOT_AUTHENTICATED', 'Please log in to continue.');
    return;
  }

  try {
    req.user = verifyToken(token);
  } catch (err) {
    // Expired and badly signed tokens are both JsonWebTokenErrors. Anything else
    // is a fault on our side, so it goes on to the 500 handler in app.ts.
    if (!(err instanceof jwt.JsonWebTokenError)) throw err;
    sendError(res, 401, 'INVALID_TOKEN', 'Your session has expired. Please log in again.');
    return;
  }

  next();
}

/**
 * Lets only admins through. Must come after requireAuth, which fills in
 * `req.user`. A logged-in fan gets 403, which means "we know who you are, but you
 * may not do this". If a route ever forgets requireAuth, the 401 branch keeps the
 * route closed instead of leaving it open.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    sendError(res, 401, 'NOT_AUTHENTICATED', 'Please log in to continue.');
    return;
  }
  if (req.user.role !== 'admin') {
    sendError(res, 403, 'ADMIN_ONLY', 'Only match admins can do this.');
    return;
  }
  next();
}
