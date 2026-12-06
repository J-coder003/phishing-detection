import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { idParam, pageArgs, pageMeta, paginationSchema, parseQuery, sortSchema } from '../../lib/http';
import { getSetting } from '../../lib/settings';
import { enforceCaptcha } from '../../lib/captcha';
import { scanDto, scanListItemDto } from '../../lib/serializers';
import { requireAuth } from '../../middleware/auth';
import { scanLimiter } from '../../middleware/rateLimit';
import { analyzeUrl, UrlValidationError } from '../../detection/url';
import { assess } from '../../detection/engine';

export const scansRouter = Router();

// ── POST /scans: assess a URL (guests and users) ──
scansRouter.post('/', scanLimiter, async (req, res) => {
  const started = performance.now();
  await enforceCaptcha(req, 'scans');
  const { maxUrlLength } = await getSetting('system');

  let analyzed;
  try {
    analyzed = analyzeUrl(req.body?.url, maxUrlLength);
  } catch (err) {
    if (err instanceof UrlValidationError) await prisma.scanRejection.create({ data: { code: err.urlCode } });
    throw err;
  }

  const result = await assess(analyzed);
  const scan = await prisma.scan.create({
    data: {
      userId: req.user?.id ?? null,
      submittedUrl: analyzed.displayUrl,
      normalizedUrl: analyzed.normalizedUrl,
      host: analyzed.host,
      registrableDomain: analyzed.registrableDomain,
      riskLevel: result.riskLevel,
      score: result.score,
      indicators: result.indicators as unknown as Prisma.InputJsonValue,
      indicatorCodes: result.indicatorCodes,
      recommendations: result.recommendations,
      ruleSetVersion: result.ruleSetVersion,
      responseMs: Math.round(performance.now() - started),
    },
  });
  res.status(201).json({ data: await scanDto(scan) });
});

// ── GET /scans: own history ──
scansRouter.get('/', requireAuth, async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
      q: z.string().trim().max(200).optional(),
      sort: sortSchema(['createdAt', 'score', 'host'], '-createdAt'),
    }),
    req,
  );
  const where: Prisma.ScanWhereInput = {
    userId: req.user!.id,
    ...(q.riskLevel ? { riskLevel: q.riskLevel } : {}),
    ...(q.q ? { host: { contains: q.q.toLowerCase() } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.scan.findMany({ where, orderBy: q.sort, ...pageArgs(q) }),
    prisma.scan.count({ where }),
  ]);
  res.json({ data: rows.map(scanListItemDto), meta: pageMeta(q, total) });
});

scansRouter.get('/:id', requireAuth, async (req, res) => {
  const scan = await prisma.scan.findFirst({ where: { id: idParam(req), userId: req.user!.id } });
  if (!scan) throw Errors.notFound('Scan');
  res.json({ data: await scanDto(scan) });
});

scansRouter.delete('/:id', requireAuth, async (req, res) => {
  const { count } = await prisma.scan.deleteMany({ where: { id: idParam(req), userId: req.user!.id } });
  if (count === 0) throw Errors.notFound('Scan');
  res.status(204).end();
});

scansRouter.delete('/', requireAuth, async (req, res) => {
  await prisma.scan.deleteMany({ where: { userId: req.user!.id } });
  res.status(204).end();
});
