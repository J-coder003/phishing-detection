import type { Prisma, PrismaClient } from '@prisma/client';
import type { Request } from 'express';
import { prisma } from './prisma';
import { clientIp } from './http';

export const AuditActions = [
  'USER_CREATED',
  'USER_ROLE_CHANGED',
  'USER_SUSPENDED',
  'USER_REACTIVATED',
  'USER_PASSWORD_RESET_SENT',
  'ARTICLE_CREATED',
  'ARTICLE_UPDATED',
  'ARTICLE_PUBLISHED',
  'ARTICLE_UNPUBLISHED',
  'ARTICLE_ARCHIVED',
  'ARTICLE_DELETED',
  'QUIZ_CREATED',
  'QUIZ_UPDATED',
  'QUIZ_PUBLISHED',
  'QUIZ_UNPUBLISHED',
  'QUIZ_ARCHIVED',
  'QUIZ_DELETED',
  'CATEGORY_CREATED',
  'CATEGORY_UPDATED',
  'CATEGORY_DELETED',
  'RULE_CREATED',
  'RULE_UPDATED',
  'RULE_ENABLED',
  'RULE_DISABLED',
  'RULE_DELETED',
  'SCORING_UPDATED',
  'RECOMMENDATIONS_UPDATED',
  'REPORT_REVIEWED',
  'BLOCKLIST_ADDED',
  'BLOCKLIST_REMOVED',
  'SETTINGS_UPDATED',
  'UPLOAD_CREATED',
] as const;
export type AuditAction = (typeof AuditActions)[number];

export type EntityType = 'USER' | 'ARTICLE' | 'QUIZ' | 'CATEGORY' | 'RULE' | 'SETTINGS' | 'REPORT' | 'BLOCKLIST' | 'UPLOAD';

type Db = PrismaClient | Prisma.TransactionClient;

export async function audit(
  req: Request,
  entry: {
    action: AuditAction;
    entityType: EntityType;
    entityId?: string | null;
    summary: string;
    metadata?: Prisma.InputJsonValue;
  },
  db: Db = prisma,
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: req.user?.id ?? null,
      actorRole: req.user?.role ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      summary: entry.summary,
      metadata: entry.metadata,
      ipAddress: clientIp(req),
    },
  });
}

/** Compute {field: [old, new]} for the fields that actually changed. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>): Record<string, [unknown, unknown]> {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const key of Object.keys(after)) {
    const a = before[key];
    const b = after[key];
    if (b === undefined) continue;
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key] = [a, b];
  }
  return changes;
}
