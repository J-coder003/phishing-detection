import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { captchaConfigured } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { AuditActions, audit, diff } from '../../lib/audit';
import { isoDate, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery, zodDetails } from '../../lib/http';
import { deepMerge, getSetting, getSettingMeta, invalidateSettings, setSetting, systemSettingsSchema } from '../../lib/settings';
import { requireRole } from '../../middleware/auth';

export const adminSystemRouter = Router();

// ═══════════════════ Settings (super admin) ═══════════════════

adminSystemRouter.get('/settings', requireRole('SUPER_ADMIN'), async (_req, res) => {
  res.json({ data: { ...(await getSetting('system')), captchaAvailable: captchaConfigured, ...(await getSettingMeta('system')) } });
});

adminSystemRouter.patch('/settings', requireRole('SUPER_ADMIN'), async (req, res) => {
  const patch = parseBody(systemSettingsSchema.deepPartial().strict(), req);
  const before = await getSetting('system');
  const merged = deepMerge(before, patch as Record<string, unknown>);
  const check = systemSettingsSchema.safeParse(merged);
  if (!check.success) throw Errors.validation(zodDetails(check.error));

  const wantsCaptcha = Object.values(check.data.captchaEnabled).some(Boolean);
  if (wantsCaptcha && !captchaConfigured) {
    throw Errors.unprocessable('CAPTCHA_NOT_CONFIGURED', 'CAPTCHA keys are not configured on the server. Ask the developer to set CAPTCHA_PROVIDER and CAPTCHA_SECRET.');
  }

  const changes = diff(flatten(before), flatten(check.data));
  await prisma.$transaction(async (tx) => {
    await setSetting('system', check.data, req.user!.id, tx);
    await audit(
      req,
      {
        action: 'SETTINGS_UPDATED',
        entityType: 'SETTINGS',
        entityId: 'system',
        summary: `Updated settings: ${Object.keys(changes).join(', ') || 'no changes'}`,
        metadata: { changes } as Prisma.InputJsonValue,
      },
      tx,
    );
  });
  invalidateSettings('system');
  res.json({ data: { ...(await getSetting('system')), captchaAvailable: captchaConfigured, ...(await getSettingMeta('system')) } });
});

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v as Record<string, unknown>, key));
    else out[key] = v;
  }
  return out;
}

// ═══════════════════ Audit log (security admin: read; super admin) ═══════════════════

adminSystemRouter.get('/audit-logs', requireRole('SECURITY_ADMIN', 'SUPER_ADMIN'), async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      actorId: z.string().uuid().optional(),
      action: z.enum(AuditActions).optional(),
      entityType: z.string().trim().toUpperCase().max(30).optional(),
      entityId: z.string().trim().max(100).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
    }),
    req,
  );
  const where: Prisma.AuditLogWhereInput = {
    ...(q.actorId ? { actorId: q.actorId } : {}),
    ...(q.action ? { action: q.action } : {}),
    ...(q.entityType ? { entityType: q.entityType } : {}),
    ...(q.entityId ? { entityId: q.entityId } : {}),
    ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { actor: { select: { id: true, displayName: true } } },
      ...pageArgs(q),
    }),
    prisma.auditLog.count({ where }),
  ]);
  res.json({
    data: rows.map((r) => ({
      id: r.id,
      actor: r.actor ? { id: r.actor.id, displayName: r.actor.displayName, role: r.actorRole } : null,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      summary: r.summary,
      metadata: r.metadata,
      ipAddress: r.ipAddress,
      createdAt: r.createdAt,
    })),
    meta: pageMeta(q, total),
  });
});
