import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { Errors } from '../lib/errors';
import { verifyAccessToken } from '../lib/tokens';

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  return h.slice(7).trim() || null;
}

const USER_SELECT = {
  id: true,
  role: true,
  status: true,
  displayName: true,
  email: true,
  emailVerified: true,
  tokenVersion: true,
} as const;

/**
 * Attach req.user when a valid token is sent.
 * - No token: continue as guest.
 * - Invalid or expired token: 401, so the client knows to refresh, even on public routes.
 * The user is re-loaded from the database on every request, so role changes and suspensions apply immediately.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const token = bearer(req);
  if (!token) return next();

  const result = verifyAccessToken(token);
  if (!result.ok) throw result.expired ? Errors.tokenExpired() : Errors.unauthenticated('Your session is invalid. Please sign in again.');

  const user = await prisma.user.findUnique({ where: { id: result.claims.sub }, select: USER_SELECT });
  if (!user || user.tokenVersion !== result.claims.tv) throw Errors.unauthenticated('Your session is no longer valid. Please sign in again.');
  if (user.status === 'SUSPENDED') throw Errors.suspended();

  req.user = user;
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw Errors.unauthenticated();
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw Errors.unauthenticated();
    if (!roles.includes(req.user.role)) throw Errors.forbidden();
    next();
  };
}

export const ADMIN_ROLES: Role[] = ['CONTENT_ADMIN', 'SECURITY_ADMIN', 'SUPER_ADMIN'];
