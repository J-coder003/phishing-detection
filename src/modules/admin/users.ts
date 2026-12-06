import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { idParam, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery, sortSchema } from '../../lib/http';
import { Emails, sendMail } from '../../lib/mailer';
import { requireRole } from '../../middleware/auth';
import { createOneTimeToken, revokeAllRefreshTokens } from '../auth/service';

export const adminUsersRouter = Router();
adminUsersRouter.use(requireRole('SUPER_ADMIN'));

const roleEnum = z.enum(['USER', 'CONTENT_ADMIN', 'SECURITY_ADMIN', 'SUPER_ADMIN']);

const USER_SELECT = {
  id: true,
  displayName: true,
  email: true,
  role: true,
  status: true,
  emailVerified: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

adminUsersRouter.get('/', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      q: z.string().trim().max(200).optional(),
      role: roleEnum.optional(),
      status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
      sort: sortSchema(['createdAt', 'displayName', 'email', 'lastLoginAt'], '-createdAt'),
    }),
    req,
  );
  const where: Prisma.UserWhereInput = {
    ...(q.role ? { role: q.role } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.q
      ? { OR: [{ displayName: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q.toLowerCase() } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: q.sort, select: USER_SELECT, ...pageArgs(q) }),
    prisma.user.count({ where }),
  ]);
  res.json({ data: rows, meta: pageMeta(q, total) });
});

async function loadUser(id: string) {
  const u = await prisma.user.findUnique({
    where: { id },
    select: { ...USER_SELECT, _count: { select: { scans: true, quizAttempts: true, reports: true } } },
  });
  if (!u) throw Errors.notFound('User');
  const { _count, ...rest } = u;
  return { ...rest, stats: { scans: _count.scans, quizAttempts: _count.quizAttempts, reports: _count.reports } };
}

adminUsersRouter.get('/:id', async (req, res) => {
  res.json({ data: await loadUser(idParam(req)) });
});

// ── Create admin account (user sets password via emailed link) ──
adminUsersRouter.post('/', async (req, res) => {
  const body = parseBody(
    z
      .object({
        displayName: z.string().trim().min(2).max(50),
        email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
        role: roleEnum,
      })
      .strict(),
    req,
  );
  if (await prisma.user.findUnique({ where: { email: body.email } })) {
    throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists.');
  }
  const user = await prisma.user.create({ data: { ...body, passwordHash: null, emailVerified: false }, select: USER_SELECT });
  const token = await createOneTimeToken(user.id, 'PASSWORD_RESET', 72 * 60 * 60_000);
  await sendMail(Emails.setPassword(user.email, user.displayName, token));
  await audit(req, {
    action: 'USER_CREATED',
    entityType: 'USER',
    entityId: user.id,
    summary: `Created ${body.role} account for ${user.email}`,
    metadata: { role: body.role },
  });
  res.status(201).json({ data: user });
});

/** Guard against locking everyone out. */
async function guardSelfAndLastSuperAdmin(actorId: string, targetId: string, losingSuperAdmin: boolean) {
  if (actorId === targetId) throw Errors.unprocessable('CANNOT_MODIFY_SELF', "You can't change your own role or status.");
  if (losingSuperAdmin) {
    const remaining = await prisma.user.count({ where: { role: 'SUPER_ADMIN', status: 'ACTIVE', NOT: { id: targetId } } });
    if (remaining === 0) throw Errors.unprocessable('LAST_SUPER_ADMIN', 'There must be at least one active super administrator.');
  }
}

adminUsersRouter.patch('/:id/role', async (req, res) => {
  const id = idParam(req);
  const body = parseBody(z.object({ role: roleEnum }).strict(), req);
  const before = await loadUser(id);
  await guardSelfAndLastSuperAdmin(req.user!.id, id, before.role === 'SUPER_ADMIN' && body.role !== 'SUPER_ADMIN');
  if (before.role !== body.role) {
    await prisma.user.update({ where: { id }, data: { role: body.role } });
    await audit(req, {
      action: 'USER_ROLE_CHANGED',
      entityType: 'USER',
      entityId: id,
      summary: `Changed role of ${before.email} from ${before.role} to ${body.role}`,
      metadata: { changes: { role: [before.role, body.role] } },
    });
  }
  res.json({ data: await loadUser(id) });
});

adminUsersRouter.patch('/:id/status', async (req, res) => {
  const id = idParam(req);
  const body = parseBody(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().max(500).optional() }).strict(), req);
  const before = await loadUser(id);
  await guardSelfAndLastSuperAdmin(req.user!.id, id, before.role === 'SUPER_ADMIN' && body.status === 'SUSPENDED');
  if (before.status !== body.status) {
    await prisma.user.update({
      where: { id },
      data: { status: body.status, ...(body.status === 'SUSPENDED' ? { tokenVersion: { increment: 1 } } : {}) },
    });
    if (body.status === 'SUSPENDED') await revokeAllRefreshTokens(id);
    await audit(req, {
      action: body.status === 'SUSPENDED' ? 'USER_SUSPENDED' : 'USER_REACTIVATED',
      entityType: 'USER',
      entityId: id,
      summary: `${body.status === 'SUSPENDED' ? 'Suspended' : 'Reactivated'} ${before.email}`,
      metadata: body.reason ? { reason: body.reason } : undefined,
    });
  }
  res.json({ data: await loadUser(id) });
});

adminUsersRouter.post('/:id/reset-password', async (req, res) => {
  const id = idParam(req);
  const user = await loadUser(id);
  const token = await createOneTimeToken(id, 'PASSWORD_RESET');
  await sendMail(Emails.resetPassword(user.email, user.displayName, token));
  await audit(req, { action: 'USER_PASSWORD_RESET_SENT', entityType: 'USER', entityId: id, summary: `Sent a password reset email to ${user.email}` });
  res.status(204).end();
});
