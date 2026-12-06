import { Router } from 'express';
import { z } from 'zod';
import type { Prisma, Rule } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { audit, diff } from '../../lib/audit';
import { idParam, optionalBool, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery, sortSchema, zodDetails } from '../../lib/http';
import {
  bumpRuleSetVersion,
  getSetting,
  getSettingMeta,
  recommendationsSchema,
  scoringSchema,
  setSetting,
} from '../../lib/settings';
import { userRef } from '../../lib/serializers';
import { RULE_TYPES, parseRuleConfig, ruleTypesMetadata, type RuleTypeName } from '../../detection/ruleTypes';
import { assess, invalidateEngine } from '../../detection/engine';
import { analyzeUrl } from '../../detection/url';
import { scanDto } from '../../lib/serializers';

export const adminRulesRouter = Router();

const RULE_TYPE_NAMES = Object.keys(RULE_TYPES) as [RuleTypeName, ...RuleTypeName[]];

const ruleFields = {
  name: z.string().trim().min(3).max(100),
  description: z.string().trim().max(1000).default(''),
  userTitle: z.string().trim().min(3).max(150),
  userExplanation: z.string().trim().min(3).max(1000),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  score: z.number().int().min(-50).max(100),
  forceHigh: z.boolean().default(false),
  enabled: z.boolean().default(true),
  config: z.record(z.unknown()).default({}),
};

const createSchema = z.object({ type: z.enum(RULE_TYPE_NAMES), ...ruleFields }).strict();
const updateSchema = z
  .object({
    name: ruleFields.name,
    description: z.string().trim().max(1000),
    userTitle: ruleFields.userTitle,
    userExplanation: ruleFields.userExplanation,
    severity: ruleFields.severity,
    score: ruleFields.score,
    forceHigh: z.boolean(),
    enabled: z.boolean(),
    config: z.record(z.unknown()),
  })
  .partial()
  .strict();

function validateConfig(type: RuleTypeName, config: unknown) {
  const r = parseRuleConfig(type, config);
  if (!r.success) throw Errors.validation(zodDetails(r.error).map((d) => ({ ...d, field: `config.${d.field}` })));
  return r.data as Prisma.InputJsonValue;
}

async function ruleDto(rule: Rule, matchCounts?: Map<RuleTypeName, number>) {
  const updater = rule.updatedById
    ? await prisma.user.findUnique({ where: { id: rule.updatedById }, select: { id: true, displayName: true } })
    : null;
  return {
    id: rule.id,
    type: rule.type,
    name: rule.name,
    description: rule.description,
    userTitle: rule.userTitle,
    userExplanation: rule.userExplanation,
    severity: rule.severity,
    score: rule.score,
    forceHigh: rule.forceHigh,
    enabled: rule.enabled,
    config: rule.config,
    version: rule.version,
    matchCount30d: matchCounts?.get(rule.type) ?? 0,
    updatedBy: userRef(updater),
    createdAt: rule.createdAt,
    updatedAt: rule.updatedAt,
  };
}

/** How many scans in the last 30 days included each indicator code. */
async function matchCounts30d(): Promise<Map<RuleTypeName, number>> {
  const rows = await prisma.$queryRaw<{ code: RuleTypeName; n: number }[]>`
    SELECT code, COUNT(*)::int AS n FROM "Scan", UNNEST("indicatorCodes") AS code
    WHERE "createdAt" >= now() - interval '30 days' GROUP BY code`;
  return new Map(rows.map((r) => [r.code, r.n]));
}

function snapshot(rule: Rule) {
  const { createdAt, updatedAt, ...rest } = rule;
  return rest as unknown as Prisma.InputJsonValue;
}

// ── Types metadata ──
adminRulesRouter.get('/rules/types', (_req, res) => {
  res.json({ data: ruleTypesMetadata() });
});

// ── List ──
adminRulesRouter.get('/rules', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      pageSize: z.coerce.number().int().min(1).max(100).default(50),
      enabled: optionalBool,
      type: z.enum(RULE_TYPE_NAMES).optional(),
      q: z.string().trim().max(200).optional(),
      sort: sortSchema(['name', 'score', 'updatedAt', 'createdAt', 'type'], '-score'),
    }),
    req,
  );
  const where: Prisma.RuleWhereInput = {
    ...(q.enabled !== undefined ? { enabled: q.enabled } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { description: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total, counts] = await Promise.all([
    prisma.rule.findMany({ where, orderBy: q.sort, ...pageArgs(q) }),
    prisma.rule.count({ where }),
    matchCounts30d(),
  ]);
  res.json({ data: await Promise.all(rows.map((r) => ruleDto(r, counts))), meta: pageMeta(q, total) });
});

async function loadRule(id: string) {
  const r = await prisma.rule.findUnique({ where: { id } });
  if (!r) throw Errors.notFound('Rule');
  return r;
}

adminRulesRouter.get('/rules/:id', async (req, res) => {
  res.json({ data: await ruleDto(await loadRule(idParam(req)), await matchCounts30d()) });
});

// ── Create ──
adminRulesRouter.post('/rules', async (req, res) => {
  const body = parseBody(createSchema, req);
  const config = validateConfig(body.type, body.config);
  const rule = await prisma.$transaction(async (tx) => {
    const r = await tx.rule.create({ data: { ...body, config, createdById: req.user!.id, updatedById: req.user!.id } });
    await tx.ruleRevision.create({ data: { ruleId: r.id, version: 1, changes: {}, snapshot: snapshot(r), changedById: req.user!.id } });
    await bumpRuleSetVersion(tx);
    await audit(req, { action: 'RULE_CREATED', entityType: 'RULE', entityId: r.id, summary: `Created rule "${r.name}"` }, tx);
    return r;
  });
  invalidateEngine();
  res.status(201).json({ data: await ruleDto(rule) });
});

// ── Update ──
async function updateRule(req: import('express').Request, id: string, patch: z.infer<typeof updateSchema>, action: 'RULE_UPDATED' | 'RULE_ENABLED' | 'RULE_DISABLED') {
  const before = await loadRule(id);
  const { config: rawConfig, ...rest } = patch;
  const data: Prisma.RuleUpdateInput = { ...rest };
  if (rawConfig !== undefined) data.config = validateConfig(before.type, rawConfig);
  const changes = diff(before as unknown as Record<string, unknown>, { ...patch, ...(patch.config !== undefined ? { config: data.config } : {}) });
  if (Object.keys(changes).length === 0) return before;

  const rule = await prisma.$transaction(async (tx) => {
    const r = await tx.rule.update({ where: { id }, data: { ...data, version: { increment: 1 }, updatedById: req.user!.id } });
    await tx.ruleRevision.create({
      data: { ruleId: id, version: r.version, changes: changes as Prisma.InputJsonValue, snapshot: snapshot(r), changedById: req.user!.id },
    });
    await bumpRuleSetVersion(tx);
    const summary =
      action === 'RULE_ENABLED'
        ? `Enabled rule "${r.name}"`
        : action === 'RULE_DISABLED'
          ? `Disabled rule "${r.name}"`
          : `Changed ${Object.keys(changes)
              .map((k) => (k === 'config' ? 'configuration' : k === 'score' ? `score from ${changes.score[0]} to ${changes.score[1]}` : k))
              .join(', ')} on "${r.name}"`;
    await audit(req, { action, entityType: 'RULE', entityId: id, summary, metadata: { changes } as Prisma.InputJsonValue }, tx);
    return r;
  });
  invalidateEngine();
  return rule;
}

adminRulesRouter.patch('/rules/:id', async (req, res) => {
  const body = parseBody(updateSchema, req);
  const action = Object.keys(body).length === 1 && body.enabled !== undefined ? (body.enabled ? 'RULE_ENABLED' : 'RULE_DISABLED') : 'RULE_UPDATED';
  res.json({ data: await ruleDto(await updateRule(req, idParam(req), body, action)) });
});

adminRulesRouter.post('/rules/:id/enable', async (req, res) => {
  res.json({ data: await ruleDto(await updateRule(req, idParam(req), { enabled: true }, 'RULE_ENABLED')) });
});

adminRulesRouter.post('/rules/:id/disable', async (req, res) => {
  res.json({ data: await ruleDto(await updateRule(req, idParam(req), { enabled: false }, 'RULE_DISABLED')) });
});

adminRulesRouter.delete('/rules/:id', async (req, res) => {
  const id = idParam(req);
  const r = await loadRule(id);
  await prisma.$transaction(async (tx) => {
    await tx.rule.delete({ where: { id } });
    await bumpRuleSetVersion(tx);
    await audit(req, { action: 'RULE_DELETED', entityType: 'RULE', entityId: id, summary: `Deleted rule "${r.name}"`, metadata: { snapshot: snapshot(r) } }, tx);
  });
  invalidateEngine();
  res.status(204).end();
});

adminRulesRouter.get('/rules/:id/history', async (req, res) => {
  const id = idParam(req);
  await loadRule(id);
  const rows = await prisma.ruleRevision.findMany({ where: { ruleId: id }, orderBy: { version: 'desc' } });
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((r) => r.changedById).filter((x): x is string => Boolean(x)) } },
    select: { id: true, displayName: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  res.json({
    data: rows.map((r) => ({
      version: r.version,
      changes: r.changes,
      snapshot: r.snapshot,
      changedBy: userRef(r.changedById ? byId.get(r.changedById) : null),
      changedAt: r.changedAt,
    })),
  });
});

// ── Dry run ──
adminRulesRouter.post('/rules/test', async (req, res) => {
  const body = parseBody(
    z.object({ url: z.unknown(), rule: createSchema.extend({ id: z.string().uuid().optional() }).partial({ name: true }).optional() }).strict(),
    req,
  );
  const { maxUrlLength } = await getSetting('system');
  const analyzed = analyzeUrl(body.url, maxUrlLength);
  let extra;
  if (body.rule) {
    const config = validateConfig(body.rule.type, body.rule.config);
    extra = { ...body.rule, config, forceHigh: body.rule.forceHigh ?? false } as Parameters<typeof assess>[1];
    // A disabled draft rule shouldn't affect the result.
    if (body.rule.enabled === false) extra = undefined;
  }
  const result = await assess(analyzed, extra);
  const preview = await scanDto({
    id: '00000000-0000-0000-0000-000000000000',
    userId: null,
    submittedUrl: analyzed.displayUrl,
    normalizedUrl: analyzed.normalizedUrl,
    host: analyzed.host,
    registrableDomain: analyzed.registrableDomain,
    riskLevel: result.riskLevel,
    score: result.score,
    indicators: result.indicators as unknown as Prisma.JsonValue,
    indicatorCodes: result.indicatorCodes,
    recommendations: result.recommendations,
    ruleSetVersion: result.ruleSetVersion,
    responseMs: 0,
    createdAt: new Date(),
  });
  res.json({ data: { ...preview, id: null, saved: false } });
});

// ── Scoring thresholds ──
adminRulesRouter.get('/scoring', async (_req, res) => {
  res.json({ data: { ...(await getSetting('scoring')), ...(await getSettingMeta('scoring')) } });
});

adminRulesRouter.put('/scoring', async (req, res) => {
  const body = parseBody(scoringSchema, req);
  const before = await getSetting('scoring');
  await prisma.$transaction(async (tx) => {
    await setSetting('scoring', body, req.user!.id, tx);
    await bumpRuleSetVersion(tx);
    await audit(
      req,
      {
        action: 'SCORING_UPDATED',
        entityType: 'SETTINGS',
        entityId: 'scoring',
        summary: `Set thresholds to medium ≥ ${body.mediumThreshold}, high ≥ ${body.highThreshold}`,
        metadata: { changes: diff(before, body) } as Prisma.InputJsonValue,
      },
      tx,
    );
  });
  invalidateEngine();
  res.json({ data: { ...(await getSetting('scoring')), ...(await getSettingMeta('scoring')) } });
});

// ── Recommendations ──
adminRulesRouter.get('/recommendations', async (_req, res) => {
  res.json({ data: await getSetting('recommendations') });
});

adminRulesRouter.put('/recommendations', async (req, res) => {
  const body = parseBody(recommendationsSchema, req);
  await prisma.$transaction(async (tx) => {
    await setSetting('recommendations', body, req.user!.id, tx);
    await audit(req, { action: 'RECOMMENDATIONS_UPDATED', entityType: 'SETTINGS', entityId: 'recommendations', summary: 'Updated safety recommendations' }, tx);
  });
  invalidateEngine();
  res.json({ data: await getSetting('recommendations') });
});
