import type { Response } from 'express';
import type { OneTimeTokenType, User } from '@prisma/client';
import { env, isProd } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { randomToken, sha256 } from '../../lib/crypto';
import { signAccessToken } from '../../lib/tokens';
import { userDto } from '../../lib/serializers';

export const REFRESH_COOKIE = 'rt';
const COOKIE_PATH = '/api/v1/auth';

function cookieOptions() {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict' as const,
    path: COOKIE_PATH,
  };
}

/** Create a refresh token row, set the cookie, and return the auth payload. */
export async function issueSession(res: Response, user: User) {
  const token = randomToken(48);
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await prisma.refreshToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt } });
  res.cookie(REFRESH_COOKIE, token, { ...cookieOptions(), expires: expiresAt });
  return { user: userDto(user), accessToken: signAccessToken(user) };
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
}

export async function revokeAllRefreshTokens(userId: string, exceptHash?: string) {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null, ...(exceptHash ? { NOT: { tokenHash: exceptHash } } : {}) },
    data: { revokedAt: new Date() },
  });
}

const TTL_MS: Record<OneTimeTokenType, number> = {
  PASSWORD_RESET: 60 * 60_000, // 1 hour
  EMAIL_VERIFY: 48 * 60 * 60_000, // 48 hours
};

/** Create a one-time token (invalidating earlier unused ones of the same type). Returns the raw token. */
export async function createOneTimeToken(userId: string, type: OneTimeTokenType, ttlMs = TTL_MS[type]): Promise<string> {
  const token = randomToken(32);
  await prisma.$transaction([
    prisma.oneTimeToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.oneTimeToken.create({ data: { userId, type, tokenHash: sha256(token), expiresAt: new Date(Date.now() + ttlMs) } }),
  ]);
  return token;
}

/** Atomically consume a one-time token. Returns the userId, or null if invalid, expired or used. */
export async function consumeOneTimeToken(token: string, type: OneTimeTokenType): Promise<string | null> {
  const row = await prisma.oneTimeToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!row || row.type !== type || row.usedAt || row.expiresAt < new Date()) return null;
  const { count } = await prisma.oneTimeToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  return count === 1 ? row.userId : null;
}
