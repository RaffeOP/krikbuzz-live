// Creates and checks the login tokens (JWTs) that fans send with each request.
// The auth routes call signToken after signup or login; requireAuth calls
// verifyToken on every protected request.
// Critical rule: a token is signed, not encrypted. Anyone can read what is inside,
// but nobody can change it without JWT_SECRET, so it is safe to trust the role in
// it and never safe to put a secret in it.
import jwt from 'jsonwebtoken';
import { z } from 'zod';

import { config } from '../config.js';

const TOKEN_ISSUER = 'krikbuzz-live';

// The API contract has a single token and no refresh route, so it has to outlast
// a full day of cricket or fans would be logged out in the middle of a match.
// The cost: a changed role only takes effect once the old token runs out.
const TOKEN_LIFETIME = '24h';

const tokenClaimsSchema = z.object({
  sub: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: z.enum(['fan', 'admin']),
});

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

/** Makes the token for a user who has just signed up or logged in. It is valid for 24 hours. */
export function signToken(user: AuthUser): string {
  // `sub` (subject) is the standard JWT field for "who this token belongs to".
  return jwt.sign(
    { email: user.email, name: user.name, role: user.role },
    config.jwtSecret,
    { subject: user.id, issuer: TOKEN_ISSUER, expiresIn: TOKEN_LIFETIME, algorithm: 'HS256' },
  );
}

/**
 * Returns the user a token belongs to. Throws JsonWebTokenError if the token is
 * expired, was signed with another secret, or does not contain what we put there.
 */
export function verifyToken(token: string): AuthUser {
  // Naming the one algorithm we accept matters: otherwise the token itself could
  // suggest a weaker one, which is a known way to forge JWTs.
  const payload = jwt.verify(token, config.jwtSecret, {
    algorithms: ['HS256'],
    issuer: TOKEN_ISSUER,
  });

  const claims = tokenClaimsSchema.safeParse(payload);
  if (!claims.success) {
    throw new jwt.JsonWebTokenError('Token is missing expected claims');
  }

  const { sub, email, name, role } = claims.data;
  return { id: sub, email, name, role };
}
