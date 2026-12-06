import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';

// ── Schemas & defaults ──

export const systemSettingsSchema = z.object({
  disclaimerText: z.string().trim().min(20).max(1000),
  captchaEnabled: z.object({ scans: z.boolean(), reports: z.boolean(), register: z.boolean() }),
  rateLimits: z.object({
    scansGuestPerMinute: z.number().int().min(1).max(10000),
    scansUserPerMinute: z.number().int().min(1).max(10000),
    reportsGuestPerHour: z.number().int().min(1).max(10000),
    reportsUserPerHour: z.number().int().min(1).max(10000),
  }),
  retention: z.object({
    guestScansDays: z.number().int().min(1).max(3650),
    userScansDays: z.number().int().min(1).max(3650),
    auditLogDays: z.number().int().min(30).max(3650),
  }),
  maxUrlLength: z.number().int().min(100).max(8192),
});
export type SystemSettings = z.infer<typeof systemSettingsSchema>;

export const scoringSchema = z
  .object({
    mediumThreshold: z.number().int().min(1).max(99),
    highThreshold: z.number().int().min(2).max(100),
  })
  .refine((s) => s.mediumThreshold < s.highThreshold, {
    message: 'mediumThreshold must be lower than highThreshold',
    path: ['mediumThreshold'],
  });
export type Scoring = z.infer<typeof scoringSchema>;

const recList = z.array(z.string().trim().min(3).max(500)).min(1).max(10);
export const recommendationsSchema = z.object({ LOW: recList, MEDIUM: recList, HIGH: recList });
export type Recommendations = z.infer<typeof recommendationsSchema>;

export const DEFAULTS = {
  system: {
    disclaimerText:
      "This result is an automated assessment based on the URL's structure only. It is not a guarantee that a website is safe or legitimate.",
    captchaEnabled: { scans: false, reports: false, register: false },
    rateLimits: { scansGuestPerMinute: 10, scansUserPerMinute: 30, reportsGuestPerHour: 5, reportsUserPerHour: 20 },
    retention: { guestScansDays: 30, userScansDays: 365, auditLogDays: 730 },
    maxUrlLength: 2048,
  } satisfies SystemSettings,
  scoring: { mediumThreshold: 30, highThreshold: 60 } satisfies Scoring,
  recommendations: {
    LOW: [
      'Still check that the address is exactly what you expect before signing in.',
      'Only enter passwords or payment details if you reached the site yourself (not from a link in a message).',
      'Report the site if something feels wrong, even if no warning signs were found.',
    ],
    MEDIUM: [
      'Be careful: do not enter passwords, card details or one-time codes unless you are sure the site is genuine.',
      "Go to the organisation's official website or app directly instead of using this link.",
      'If you received this link unexpectedly, treat it as suspicious.',
    ],
    HIGH: [
      'Do not enter passwords, card details or one-time codes on this site.',
      'If you were sent this link, contact the organisation directly using its official website or app.',
      'If you already entered details, change your password immediately and contact your bank if payment details were shared.',
    ],
  } satisfies Recommendations,
  ruleSet: { version: 1 },
};

type SettingKey = keyof typeof DEFAULTS;
type SettingValue<K extends SettingKey> = K extends 'system'
  ? SystemSettings
  : K extends 'scoring'
    ? Scoring
    : K extends 'recommendations'
      ? Recommendations
      : { version: number };

// ── Short-lived in-process cache (settings are read on every scan) ──

const CACHE_MS = 30_000;
const cache = new Map<string, { value: unknown; at: number }>();

export function invalidateSettings(key?: SettingKey) {
  if (key) cache.delete(key);
  else cache.clear();
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as SettingValue<K>;
  const row = await prisma.setting.findUnique({ where: { key } });
  const def = DEFAULTS[key];
  // Merge stored value over defaults so new fields added later get sane values.
  const value =
    row && typeof row.value === 'object' && row.value !== null && !Array.isArray(row.value)
      ? deepMerge(def as Record<string, unknown>, row.value as Record<string, unknown>)
      : def;
  cache.set(key, { value, at: Date.now() });
  return value as SettingValue<K>;
}

export async function setSetting<K extends SettingKey>(
  key: K,
  value: SettingValue<K>,
  updatedById: string | null,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<void> {
  const json = value as unknown as Prisma.InputJsonValue;
  await db.setting.upsert({
    where: { key },
    create: { key, value: json, updatedById },
    update: { value: json, updatedById },
  });
  invalidateSettings(key);
}

export async function getSettingMeta(key: SettingKey) {
  const row = await prisma.setting.findUnique({ where: { key } });
  if (!row) return { updatedBy: null, updatedAt: null };
  const user = row.updatedById
    ? await prisma.user.findUnique({ where: { id: row.updatedById }, select: { id: true, displayName: true } })
    : null;
  return { updatedBy: user, updatedAt: row.updatedAt };
}

/** Increment the rule-set version; called whenever rules, scoring, or the blocklist change. */
export async function bumpRuleSetVersion(db: Prisma.TransactionClient | typeof prisma = prisma): Promise<number> {
  const rows = await db.$queryRaw<{ version: number }[]>`
    INSERT INTO "Setting" ("key", "value", "updatedAt")
    VALUES ('ruleSet', '{"version": 2}'::jsonb, now())
    ON CONFLICT ("key") DO UPDATE
      SET "value" = jsonb_build_object('version', COALESCE(("Setting"."value"->>'version')::int, 1) + 1),
          "updatedAt" = now()
    RETURNING ("value"->>'version')::int AS version`;
  invalidateSettings('ruleSet');
  return rows[0].version;
}

export function deepMerge<T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const b = out[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
      out[k] = deepMerge(b as Record<string, unknown>, v as Record<string, unknown>);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}
