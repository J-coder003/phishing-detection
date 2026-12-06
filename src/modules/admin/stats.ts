import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { parseQuery } from '../../lib/http';
import { requireRole } from '../../middleware/auth';

export const adminStatsRouter = Router();
adminStatsRouter.use(requireRole('CONTENT_ADMIN', 'SECURITY_ADMIN', 'SUPER_ADMIN'));

const DAY = 86_400_000;

/** Parse from/to (date or datetime). "to" as a plain date includes that whole day. Defaults to the last 30 days. */
const rangeSchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .transform((r, ctx) => {
    const parse = (s: string | undefined, endOfDay: boolean) => {
      if (!s) return undefined;
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: 'custom', message: 'Invalid date', path: [endOfDay ? 'to' : 'from'] });
        return undefined;
      }
      return endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(d.getTime() + DAY - 1) : d;
    };
    const to = parse(r.to, true) ?? new Date();
    const from = parse(r.from, false) ?? new Date(to.getTime() - 30 * DAY);
    return { from, to };
  });

const round1 = (n: number) => Math.round(n * 10) / 10;

adminStatsRouter.get('/overview', async (req, res) => {
  const { from, to } = parseQuery(rangeSchema, req);
  if (from > to) throw Errors.validation([{ field: 'from', message: '"from" must be before "to".' }]);
  const inRange = { gte: from, lte: to };
  const role = req.user!.role;
  const showSecurity = role !== 'CONTENT_ADMIN';

  const [usersTotal, usersNew, usersActive, articleReads, quizAttempts, completedOne, avgScore, improvement] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: inRange } }),
    prisma.user.count({ where: { lastLoginAt: inRange } }),
    prisma.articleRead.count({ where: { createdAt: inRange } }),
    prisma.quizAttempt.count({ where: { completedAt: inRange } }),
    prisma.quizAttempt.findMany({ where: { completedAt: inRange }, distinct: ['userId'], select: { userId: true } }),
    prisma.quizAttempt.aggregate({ where: { completedAt: inRange }, _avg: { scorePercent: true } }),
    // For each user+quiz with at least 2 attempts: latest score minus first score. Then the average.
    prisma.$queryRaw<{ avg: number | null }[]>`
      SELECT AVG(latest - first)::float AS avg FROM (
        SELECT (ARRAY_AGG("scorePercent" ORDER BY "completedAt" ASC))[1]  AS first,
               (ARRAY_AGG("scorePercent" ORDER BY "completedAt" DESC))[1] AS latest
        FROM "QuizAttempt" WHERE "completedAt" BETWEEN ${from} AND ${to}
        GROUP BY "userId", "quizId" HAVING COUNT(*) >= 2
      ) t`,
  ]);

  const base = {
    range: { from, to },
    users: { total: usersTotal, newInRange: usersNew, activeInRange: usersActive },
    learning: {
      articleReads,
      quizAttempts,
      usersCompletedAtLeastOneQuiz: completedOne.length,
      averageScorePercent: avgScore._avg.scorePercent === null ? null : Math.round(avgScore._avg.scorePercent),
      averageImprovementPercent: improvement[0]?.avg === null || improvement[0]?.avg === undefined ? null : Math.round(improvement[0].avg),
    },
  };

  if (!showSecurity) {
    res.json({ data: base });
    return;
  }

  const [scanTotal, rejections, byRisk, guestCount, median, topIndicators, topDomains, reportTotals] = await Promise.all([
    prisma.scan.count({ where: { createdAt: inRange } }),
    prisma.scanRejection.count({ where: { createdAt: inRange } }),
    prisma.scan.groupBy({ by: ['riskLevel'], where: { createdAt: inRange }, _count: { _all: true } }),
    prisma.scan.count({ where: { createdAt: inRange, userId: null } }),
    prisma.$queryRaw<{ median: number | null }[]>`
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY "responseMs")::float AS median
      FROM "Scan" WHERE "createdAt" BETWEEN ${from} AND ${to}`,
    prisma.$queryRaw<{ code: string; count: number }[]>`
      SELECT code, COUNT(*)::int AS count FROM "Scan", UNNEST("indicatorCodes") AS code
      WHERE "createdAt" BETWEEN ${from} AND ${to}
      GROUP BY code ORDER BY count DESC LIMIT 10`,
    prisma.$queryRaw<{ domain: string; count: number; maxRisk: string }[]>`
      SELECT COALESCE("registrableDomain", host) AS domain, COUNT(*)::int AS count,
             CASE MAX(CASE "riskLevel" WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END)
               WHEN 3 THEN 'HIGH' WHEN 2 THEN 'MEDIUM' ELSE 'LOW' END AS "maxRisk"
      FROM "Scan" WHERE "createdAt" BETWEEN ${from} AND ${to}
      GROUP BY 1 ORDER BY count DESC LIMIT 10`,
    prisma.report.groupBy({ by: ['status'], where: { createdAt: inRange }, _count: { _all: true } }),
  ]);

  // Titles for indicator codes come from the current rules.
  const rules = await prisma.rule.findMany({ select: { type: true, userTitle: true } });
  const titles = new Map(rules.map((r) => [r.type as string, r.userTitle]));

  const risk = { LOW: 0, MEDIUM: 0, HIGH: 0 };
  for (const r of byRisk) risk[r.riskLevel] = r._count._all;
  const reports = { PENDING: 0, NEEDS_INFO: 0, CONFIRMED: 0, REJECTED: 0 };
  for (const r of reportTotals) reports[r.status] = r._count._all;
  const reportTotal = Object.values(reports).reduce((a, b) => a + b, 0);
  const reviewed = reports.CONFIRMED + reports.REJECTED;
  const attempts = scanTotal + rejections;

  res.json({
    data: {
      range: base.range,
      scans: {
        total: scanTotal,
        rejected: rejections,
        successRatePercent: attempts ? round1((scanTotal / attempts) * 100) : null,
        medianResponseMs: median[0]?.median === null || median[0]?.median === undefined ? null : Math.round(median[0].median),
        byRisk: risk,
        guestVsUser: { guest: guestCount, user: scanTotal - guestCount },
        topIndicators: topIndicators.map((t) => ({ code: t.code, title: titles.get(t.code) ?? t.code, count: t.count })),
        topDomains,
      },
      users: base.users,
      learning: base.learning,
      reports: {
        total: reportTotal,
        pending: reports.PENDING + reports.NEEDS_INFO,
        reviewed,
        reviewedPercent: reportTotal ? round1((reviewed / reportTotal) * 100) : null,
        confirmed: reports.CONFIRMED,
      },
    },
  });
});

const METRICS = {
  scans: { table: 'Scan', column: 'createdAt', where: Prisma.empty, security: true },
  scansHigh: { table: 'Scan', column: 'createdAt', where: Prisma.sql`AND "riskLevel" = 'HIGH'`, security: true },
  registrations: { table: 'User', column: 'createdAt', where: Prisma.empty, security: false },
  quizAttempts: { table: 'QuizAttempt', column: 'completedAt', where: Prisma.empty, security: false },
  reports: { table: 'Report', column: 'createdAt', where: Prisma.empty, security: true },
} as const;

adminStatsRouter.get('/timeseries', async (req, res) => {
  const q = parseQuery(
    z.object({
      metric: z.enum(Object.keys(METRICS) as [keyof typeof METRICS, ...(keyof typeof METRICS)[]]),
      interval: z.enum(['day', 'week', 'month']).default('day'),
      from: z.string().optional(),
      to: z.string().optional(),
    }),
    req,
  );
  const { from, to } = rangeSchema.parse({ from: q.from, to: q.to });
  const m = METRICS[q.metric];
  if (m.security && req.user!.role === 'CONTENT_ADMIN') throw Errors.forbidden();

  // Table, column and interval come from fixed whitelists above, never from user input.
  const table = Prisma.raw(`"${m.table}"`);
  const column = Prisma.raw(`"${m.column}"`);
  const interval = Prisma.raw(`'${q.interval}'`);
  const step = Prisma.raw(`'1 ${q.interval}'`);
  const rows = await prisma.$queryRaw<{ date: Date; value: number }[]>`
    WITH buckets AS (
      SELECT generate_series(date_trunc(${interval}, ${from}::timestamptz AT TIME ZONE 'Africa/Lagos'),
                             date_trunc(${interval}, ${to}::timestamptz AT TIME ZONE 'Africa/Lagos'),
                             ${step}::interval) AS bucket
    ), counts AS (
      SELECT date_trunc(${interval}, ${column} AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos') AS bucket, COUNT(*)::int AS value
      FROM ${table}
      WHERE ${column} BETWEEN ${from} AND ${to} ${m.where}
      GROUP BY 1
    )
    SELECT b.bucket AS date, COALESCE(c.value, 0)::int AS value
    FROM buckets b LEFT JOIN counts c ON c.bucket = b.bucket
    ORDER BY b.bucket`;

  res.json({
    data: rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), value: r.value })),
    meta: { metric: q.metric, interval: q.interval, timezone: 'Africa/Lagos', from, to },
  });
});
