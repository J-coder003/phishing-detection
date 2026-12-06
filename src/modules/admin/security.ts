import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { parse as parseDomain } from 'tldts';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { idParam, isoDate, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery, sortSchema } from '../../lib/http';
import { bumpRuleSetVersion, invalidateSettings } from '../../lib/settings';
import { scanDto, scanListItemDto, userRef } from '../../lib/serializers';
import { invalidateEngine } from '../../detection/engine';
import { REPORT_REASONS } from '../reports/routes';

export const adminSecurityRouter = Router();

// ═══════════════════ Reports ═══════════════════

const REPORT_INCLUDE = {
  reporter: { select: { id: true, displayName: true } },
  reviewer: { select: { id: true, displayName: true } },
  scan: { select: { id: true, riskLevel: true, score: true } },
} satisfies Prisma.ReportInclude;

type ReportRow = Prisma.ReportGetPayload<{ include: typeof REPORT_INCLUDE }>;

function reportDto(r: ReportRow, sameDomainCount: number, full = false) {
  return {
    id: r.id,
    url: r.url,
    domain: r.domain,
    reason: r.reason,
    comment: r.comment,
    reporter: userRef(r.reporter),
    scan: r.scan,
    sameDomainReportCount: sameDomainCount,
    status: r.status,
    createdAt: r.createdAt,
    ...(full ? { reviewNotes: r.reviewNotes, reviewedBy: userRef(r.reviewer), reviewedAt: r.reviewedAt } : {}),
  };
}

async function domainCounts(domains: string[]) {
  if (!domains.length) return new Map<string, number>();
  const rows = await prisma.report.groupBy({ by: ['domain'], where: { domain: { in: [...new Set(domains)] } }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.domain, r._count._all]));
}

adminSecurityRouter.get('/reports', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      status: z.enum(['PENDING', 'NEEDS_INFO', 'CONFIRMED', 'REJECTED', 'ALL']).default('PENDING'),
      reason: z.enum(REPORT_REASONS).optional(),
      q: z.string().trim().toLowerCase().max(200).optional(),
      sort: sortSchema(['createdAt', 'domain'], '-createdAt'),
    }),
    req,
  );
  const where: Prisma.ReportWhereInput = {
    ...(q.status !== 'ALL' ? { status: q.status } : {}),
    ...(q.reason ? { reason: q.reason } : {}),
    ...(q.q ? { domain: { contains: q.q } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.report.findMany({ where, orderBy: q.sort, include: REPORT_INCLUDE, ...pageArgs(q) }),
    prisma.report.count({ where }),
  ]);
  const counts = await domainCounts(rows.map((r) => r.domain));
  res.json({ data: rows.map((r) => reportDto(r, counts.get(r.domain) ?? 1)), meta: pageMeta(q, total) });
});

async function loadReport(id: string) {
  const r = await prisma.report.findUnique({ where: { id }, include: REPORT_INCLUDE });
  if (!r) throw Errors.notFound('Report');
  return r;
}

adminSecurityRouter.get('/reports/:id', async (req, res) => {
  const r = await loadReport(idParam(req));
  const counts = await domainCounts([r.domain]);
  res.json({ data: reportDto(r, counts.get(r.domain) ?? 1, true) });
});

adminSecurityRouter.post('/reports/:id/review', async (req, res) => {
  const id = idParam(req);
  const body = parseBody(
    z
      .object({
        decision: z.enum(['CONFIRMED', 'REJECTED', 'NEEDS_INFO']),
        reviewNotes: z.string().trim().max(2000).optional(),
        addToBlocklist: z.boolean().default(false),
      })
      .strict()
      .refine((b) => !b.addToBlocklist || b.decision === 'CONFIRMED', {
        path: ['addToBlocklist'],
        message: 'Only confirmed reports can be added to the blocklist.',
      }),
    req,
  );
  const report = await loadReport(id);

  await prisma.$transaction(async (tx) => {
    await tx.report.update({
      where: { id },
      data: { status: body.decision, reviewNotes: body.reviewNotes ?? null, reviewedById: req.user!.id, reviewedAt: new Date() },
    });
    await audit(
      req,
      {
        action: 'REPORT_REVIEWED',
        entityType: 'REPORT',
        entityId: id,
        summary: `Marked report for "${report.domain}" as ${body.decision.toLowerCase().replace('_', ' ')}`,
        metadata: { decision: body.decision, addToBlocklist: body.addToBlocklist },
      },
      tx,
    );
    if (body.addToBlocklist) {
      const existing = await tx.blocklistEntry.findUnique({ where: { domain: report.domain } });
      if (!existing) {
        const entry = await tx.blocklistEntry.create({
          data: { domain: report.domain, source: 'REPORT', reportId: id, note: body.reviewNotes ?? null, addedById: req.user!.id },
        });
        await bumpRuleSetVersion(tx);
        await audit(req, { action: 'BLOCKLIST_ADDED', entityType: 'BLOCKLIST', entityId: entry.id, summary: `Added "${report.domain}" to the blocklist` }, tx);
      }
    }
  });
  if (body.addToBlocklist) {
    invalidateSettings('ruleSet');
    invalidateEngine();
  }

  const r = await loadReport(id);
  const counts = await domainCounts([r.domain]);
  res.json({ data: reportDto(r, counts.get(r.domain) ?? 1, true) });
});

// ═══════════════════ Blocklist ═══════════════════

adminSecurityRouter.get('/blocklist', async (req, res) => {
  const q = parseQuery(z.object({ ...paginationSchema, q: z.string().trim().toLowerCase().max(200).optional() }), req);
  const where: Prisma.BlocklistEntryWhereInput = q.q ? { domain: { contains: q.q } } : {};
  const [rows, total] = await Promise.all([
    prisma.blocklistEntry.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.blocklistEntry.count({ where }),
  ]);
  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((r) => r.addedById).filter((x): x is string => Boolean(x)) } },
    select: { id: true, displayName: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  res.json({
    data: rows.map((r) => ({
      id: r.id,
      domain: r.domain,
      source: r.source,
      reportId: r.reportId,
      note: r.note,
      addedBy: userRef(r.addedById ? byId.get(r.addedById) : null),
      createdAt: r.createdAt,
    })),
    meta: pageMeta(q, total),
  });
});

adminSecurityRouter.post('/blocklist', async (req, res) => {
  const body = parseBody(
    z.object({ domain: z.string().trim().toLowerCase().min(3).max(253), note: z.string().trim().max(500).optional() }).strict(),
    req,
  );
  // Accept a pasted URL or a bare domain, and store the host.
  let host = body.domain.replace(/^[a-z]+:\/\//, '').split(/[/?#:]/)[0].replace(/\.$/, '');
  const info = parseDomain(host);
  if (!info.isIp && (!info.domain || !/^[a-z0-9.-]+$/.test(host))) {
    throw Errors.validation([{ field: 'domain', message: 'Enter a valid domain, e.g. evil-site.xyz' }]);
  }

  if (await prisma.blocklistEntry.findUnique({ where: { domain: host } })) {
    throw Errors.conflict('DUPLICATE_BLOCKLIST_ENTRY', 'This domain is already on the blocklist.');
  }
  const entry = await prisma.$transaction(async (tx) => {
    const e = await tx.blocklistEntry.create({ data: { domain: host, source: 'MANUAL', note: body.note ?? null, addedById: req.user!.id } });
    await bumpRuleSetVersion(tx);
    await audit(req, { action: 'BLOCKLIST_ADDED', entityType: 'BLOCKLIST', entityId: e.id, summary: `Added "${host}" to the blocklist` }, tx);
    return e;
  });
  invalidateSettings('ruleSet');
  invalidateEngine();
  res.status(201).json({
    data: { id: entry.id, domain: entry.domain, source: entry.source, reportId: null, note: entry.note, addedBy: userRef(req.user), createdAt: entry.createdAt },
  });
});

adminSecurityRouter.delete('/blocklist/:id', async (req, res) => {
  const id = idParam(req);
  const e = await prisma.blocklistEntry.findUnique({ where: { id } });
  if (!e) throw Errors.notFound('Blocklist entry');
  await prisma.$transaction(async (tx) => {
    await tx.blocklistEntry.delete({ where: { id } });
    await bumpRuleSetVersion(tx);
    await audit(req, { action: 'BLOCKLIST_REMOVED', entityType: 'BLOCKLIST', entityId: id, summary: `Removed "${e.domain}" from the blocklist` }, tx);
  });
  invalidateSettings('ruleSet');
  invalidateEngine();
  res.status(204).end();
});

// ═══════════════════ All scans ═══════════════════

adminSecurityRouter.get('/scans', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
      q: z.string().trim().toLowerCase().max(200).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      indicator: z.string().trim().toUpperCase().max(50).optional(),
      sort: sortSchema(['createdAt', 'score', 'host'], '-createdAt'),
    }),
    req,
  );
  const where: Prisma.ScanWhereInput = {
    ...(q.riskLevel ? { riskLevel: q.riskLevel } : {}),
    ...(q.q ? { host: { contains: q.q } } : {}),
    ...(q.indicator ? { indicatorCodes: { has: q.indicator } } : {}),
    ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.scan.findMany({ where, orderBy: q.sort, include: { user: { select: { id: true, displayName: true } } }, ...pageArgs(q) }),
    prisma.scan.count({ where }),
  ]);
  res.json({ data: rows.map((r) => ({ ...scanListItemDto(r), user: userRef(r.user) })), meta: pageMeta(q, total) });
});

adminSecurityRouter.get('/scans/:id', async (req, res) => {
  const s = await prisma.scan.findUnique({ where: { id: idParam(req) }, include: { user: { select: { id: true, displayName: true } } } });
  if (!s) throw Errors.notFound('Scan');
  res.json({ data: { ...(await scanDto(s)), user: userRef(s.user) } });
});
