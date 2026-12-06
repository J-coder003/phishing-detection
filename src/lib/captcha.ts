import type { Request } from 'express';
import { captchaConfigured, env } from '../config/env';
import { AppError } from './errors';
import { getSetting } from './settings';
import { clientIp } from './http';
import { logger } from './logger';

const VERIFY_URLS = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  hcaptcha: 'https://api.hcaptcha.com/siteverify',
  recaptcha: 'https://www.google.com/recaptcha/api/siteverify',
} as const;

const required = () => new AppError(400, 'CAPTCHA_REQUIRED', 'Please complete the verification.');

/** Throws CAPTCHA_REQUIRED if CAPTCHA is enabled for this endpoint and the token is missing or invalid. */
export async function enforceCaptcha(req: Request, endpoint: 'scans' | 'reports' | 'register'): Promise<void> {
  const settings = await getSetting('system');
  if (!settings.captchaEnabled[endpoint] || !captchaConfigured) return;

  const token = typeof req.body?.captchaToken === 'string' ? req.body.captchaToken : '';
  if (!token) throw required();

  const provider = env.CAPTCHA_PROVIDER as keyof typeof VERIFY_URLS;
  try {
    const res = await fetch(VERIFY_URLS[provider], {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: env.CAPTCHA_SECRET, response: token, remoteip: clientIp(req) }),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as { success?: boolean };
    if (!data.success) throw required();
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.error({ err }, 'CAPTCHA verification failed');
    throw required();
  }
}
