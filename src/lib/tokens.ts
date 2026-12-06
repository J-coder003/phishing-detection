import jwt from 'jsonwebtoken';
import type { Role, User } from '@prisma/client';
import { env } from '../config/env';

export interface AccessClaims {
  sub: string;
  role: Role;
  tv: number; // token version
}

export function signAccessToken(user: Pick<User, 'id' | 'role' | 'tokenVersion'>): string {
  const claims: AccessClaims = { sub: user.id, role: user.role, tv: user.tokenVersion };
  return jwt.sign(claims, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.ACCESS_TOKEN_TTL_MINUTES * 60,
  });
}

export type VerifyResult = { ok: true; claims: AccessClaims } | { ok: false; expired: boolean };

export function verifyAccessToken(token: string): VerifyResult {
  try {
    const claims = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as AccessClaims;
    return { ok: true, claims };
  } catch (e) {
    return { ok: false, expired: e instanceof jwt.TokenExpiredError };
  }
}
