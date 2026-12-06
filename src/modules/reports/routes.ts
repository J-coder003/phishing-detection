import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { clientIp, parseBody } from '../../lib/http';
import { hashIp } from '../../lib/crypto';
import { getSetting } from '../../lib/settings';
import { enforceCaptcha } from '../../lib/captcha';
import { reportLimiter } from '../../middleware/rateLimit';
import { analyzeUrl } from '../../detection/url';

export const reportsRouter = Router();

export const REPORT_REASONS = ['PHISHING', 'SCAM', 'MALWARE', 'IMPERSONATION', 'FALSE_POSITIVE', 'OTHER'] as const;

reportsRouter.post('/', reportLimiter, async (req, res) => {
  await enforceCaptcha(req, 'reports');
  const body = parseBody(
    z.object({
      url: z.unknown(),
      reason: z.enum(REPORT_REASONS, { errorMap: () => ({ message: 'Choose a reason for the report.' }) }),
      comment: z.string().trim().max(1000, 'Comment must be at most 1000 characters.').optional(),
      scanId: z.string().uuid().optional(),
      captchaToken: z.string().optional(),
    }),
    req,
  );
  const { maxUrlLength } = await getSetting('system');
  const u = analyzeUrl(body.url, maxUrlLength);
  const domain = u.registrableDomain ?? u.host;
  const ipHash = hashIp(clientIp(req));

  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const duplicate = await prisma.report.findFirst({
    where: { domain, createdAt: { gte: since }, OR: [req.user ? { reporterId: req.user.id } : { reporterIpHash: ipHash, reporterId: null }] },
    select: { id: true },
  });
  if (duplicate) throw Errors.conflict('DUPLICATE_REPORT', 'You have already reported this website in the last 24 hours. Thank you!');

  const scanExists = body.scanId ? await prisma.scan.findUnique({ where: { id: body.scanId }, select: { id: true } }) : null;

  const report = await prisma.report.create({
    data: {
      url: u.displayUrl,
      domain,
      reason: body.reason,
      comment: body.comment || null,
      scanId: scanExists?.id ?? null,
      reporterId: req.user?.id ?? null,
      reporterIpHash: ipHash,
    },
  });
  res.status(201).json({ data: { id: report.id, status: report.status, createdAt: report.createdAt } });
});
