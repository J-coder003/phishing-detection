import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { AppError, Errors } from '../../lib/errors';
import { parseBody } from '../../lib/http';
import { hashPassword, verifyPassword } from '../../lib/password';
import { sha256 } from '../../lib/crypto';
import { Emails, sendMail } from '../../lib/mailer';
import { userDto } from '../../lib/serializers';
import { enforceCaptcha } from '../../lib/captcha';
import { requireAuth } from '../../middleware/auth';
import { authLimiter, forgotPasswordLimiter, loginLimiter } from '../../middleware/rateLimit';
import {
  REFRESH_COOKIE,
  clearRefreshCookie,
  consumeOneTimeToken,
  createOneTimeToken,
  issueSession,
  revokeAllRefreshTokens,
} from './service';

export const authRouter = Router();

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be at most 128 characters.')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
  .regex(/[0-9]/, 'Password must contain at least one number.');
const displayName = z.string().trim().min(2, 'Display name must be at least 2 characters.').max(50, 'Display name must be at most 50 characters.');

// ── Register ──
authRouter.post('/register', authLimiter, async (req, res) => {
  await enforceCaptcha(req, 'register');
  const body = parseBody(
    z.object({
      displayName,
      email,
      password: passwordSchema,
      acceptPrivacyNotice: z.literal(true, { errorMap: () => ({ message: 'You must accept the privacy notice.' }) }),
    }),
    req,
  );

  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists.');

  const user = await prisma.user.create({
    data: { displayName: body.displayName, email: body.email, passwordHash: await hashPassword(body.password), lastLoginAt: new Date() },
  });
  const token = await createOneTimeToken(user.id, 'EMAIL_VERIFY');
  await sendMail(Emails.verifyEmail(user.email, user.displayName, token));

  res.status(201).json({ data: await issueSession(res, user) });
});

// ── Login ──
authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = parseBody(z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(128) }), req);
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  const ok = await verifyPassword(user?.passwordHash, body.password);
  if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  if (user.status === 'SUSPENDED') throw Errors.suspended();

  const updated = await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  res.json({ data: await issueSession(res, updated) });
});

// ── Refresh (rotates the refresh token) ──
authRouter.post('/refresh', async (req, res) => {
  const raw: string | undefined = req.cookies?.[REFRESH_COOKIE];
  const invalid = () => {
    clearRefreshCookie(res);
    return new AppError(401, 'REFRESH_INVALID', 'Not signed in.');
  };
  if (!raw) throw invalid();

  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(raw) }, include: { user: true } });
  if (!row) throw invalid();

  if (row.revokedAt) {
    // Reuse of an already-rotated token suggests theft: sign the user out everywhere.
    // A short grace window allows for two tabs refreshing at the same moment.
    if (Date.now() - row.revokedAt.getTime() > 10_000) await revokeAllRefreshTokens(row.userId);
    throw invalid();
  }
  if (row.expiresAt < new Date() || row.user.status === 'SUSPENDED') throw invalid();

  const { count } = await prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count !== 1) throw invalid();

  res.json({ data: await issueSession(res, row.user) });
});

// ── Logout ──
authRouter.post('/logout', async (req, res) => {
  const raw: string | undefined = req.cookies?.[REFRESH_COOKIE];
  if (raw) await prisma.refreshToken.updateMany({ where: { tokenHash: sha256(raw), revokedAt: null }, data: { revokedAt: new Date() } });
  clearRefreshCookie(res);
  res.status(204).end();
});

// ── Current user ──
authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  res.json({ data: userDto(user) });
});

authRouter.patch('/me', requireAuth, async (req, res) => {
  const body = parseBody(z.object({ displayName }).strict(), req);
  const user = await prisma.user.update({ where: { id: req.user!.id }, data: body });
  res.json({ data: userDto(user) });
});

// ── Change password ──
authRouter.post('/change-password', requireAuth, async (req, res) => {
  const body = parseBody(z.object({ currentPassword: z.string().max(128), newPassword: passwordSchema }), req);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(user.passwordHash, body.currentPassword))) {
    throw Errors.badRequest('INVALID_CURRENT_PASSWORD', 'Your current password is incorrect.', [
      { field: 'currentPassword', message: 'Your current password is incorrect.' },
    ]);
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  // Sign out every other session; keep this one.
  const raw: string | undefined = req.cookies?.[REFRESH_COOKIE];
  await revokeAllRefreshTokens(user.id, raw ? sha256(raw) : undefined);
  res.status(204).end();
});

// ── Forgot / reset password ──
authRouter.post('/forgot-password', forgotPasswordLimiter, async (req, res) => {
  const body = parseBody(z.object({ email }), req);
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  if (user && user.status === 'ACTIVE') {
    const token = await createOneTimeToken(user.id, 'PASSWORD_RESET');
    await sendMail(Emails.resetPassword(user.email, user.displayName, token));
  }
  res.status(204).end();
});

authRouter.post('/reset-password', authLimiter, async (req, res) => {
  const body = parseBody(z.object({ token: z.string().min(10).max(200), newPassword: passwordSchema }), req);
  const userId = await consumeOneTimeToken(body.token, 'PASSWORD_RESET');
  if (!userId) throw Errors.badRequest('RESET_TOKEN_INVALID', 'This reset link is invalid or has expired. Please request a new one.');
  await prisma.user.update({
    where: { id: userId },
    // Following the emailed link proves the user owns the address.
    data: { passwordHash: await hashPassword(body.newPassword), tokenVersion: { increment: 1 }, emailVerified: true },
  });
  await revokeAllRefreshTokens(userId);
  res.status(204).end();
});

// ── Email verification ──
authRouter.post('/verify-email', authLimiter, async (req, res) => {
  const body = parseBody(z.object({ token: z.string().min(10).max(200) }), req);
  const userId = await consumeOneTimeToken(body.token, 'EMAIL_VERIFY');
  if (!userId) throw Errors.badRequest('VERIFY_TOKEN_INVALID', 'This verification link is invalid or has expired.');
  await prisma.user.update({ where: { id: userId }, data: { emailVerified: true } });
  res.status(204).end();
});

authRouter.post('/resend-verification', requireAuth, authLimiter, async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!user.emailVerified) {
    const token = await createOneTimeToken(user.id, 'EMAIL_VERIFY');
    await sendMail(Emails.verifyEmail(user.email, user.displayName, token));
  }
  res.status(204).end();
});
