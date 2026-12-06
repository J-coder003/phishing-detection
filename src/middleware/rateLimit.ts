import type { Request } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';
import { getSetting, type SystemSettings } from '../lib/settings';
import { clientIp } from '../lib/http';

type LimitKey = keyof SystemSettings['rateLimits'];

function handler(_req: Request, res: import('express').Response, _next: unknown, options: Options) {
  const retryAfter = res.getHeader('Retry-After');
  res.status(options.statusCode).json({
    error: {
      code: 'RATE_LIMITED',
      message: `Too many requests. Please try again${retryAfter ? ` in ${retryAfter} seconds` : ' later'}.`,
      requestId: _req.requestId,
    },
  });
}

const base: Partial<Options> = {
  standardHeaders: false,
  legacyHeaders: true, // X-RateLimit-Limit / Remaining / Reset (unix seconds) + Retry-After on 429
  handler,
  // In-memory store: fine for a single instance. For several instances, use a shared store such as rate-limit-redis.
};

/**
 * Per-user (when signed in) or per-IP (guest) limiter, with limits read from admin settings.
 * Must run after `authenticate`.
 */
export function dynamicLimiter(windowMs: number, guestKey: LimitKey, userKey: LimitKey, prefix: string) {
  return rateLimit({
    ...base,
    windowMs,
    limit: async (req: Request) => {
      const s = await getSetting('system');
      return req.user ? s.rateLimits[userKey] : s.rateLimits[guestKey];
    },
    keyGenerator: (req: Request) => (req.user ? `${prefix}:u:${req.user.id}` : `${prefix}:ip:${clientIp(req)}`),
  });
}

export const scanLimiter = dynamicLimiter(60_000, 'scansGuestPerMinute', 'scansUserPerMinute', 'scan');
export const reportLimiter = dynamicLimiter(60 * 60_000, 'reportsGuestPerHour', 'reportsUserPerHour', 'report');

/** 5 login attempts per 15 minutes per email+IP. */
export const loginLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req: Request) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `login:${email}:${clientIp(req)}`;
  },
});

export const forgotPasswordLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60_000,
  limit: 3,
  keyGenerator: (req: Request) => `forgot:${clientIp(req)}`,
});

/** General safety net for authentication endpoints (register, reset, verify). */
export const authLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 30,
  keyGenerator: (req: Request) => `auth:${clientIp(req)}`,
});
