import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { idParam, pageArgs, pageMeta, paginationSchema, parseQuery } from '../../lib/http';
import { requireAuth } from '../../middleware/auth';
import { attemptDto } from '../quizzes/routes';

export const meRouter = Router();
meRouter.use(requireAuth);

// ── Quiz attempts ──
meRouter.get('/quiz-attempts', async (req, res) => {
  const q = parseQuery(z.object({ ...paginationSchema, quizId: z.string().uuid().optional() }), req);
  const where: Prisma.QuizAttemptWhereInput = { userId: req.user!.id, ...(q.quizId ? { quizId: q.quizId } : {}) };
  const [rows, total] = await Promise.all([
    prisma.quizAttempt.findMany({ where, orderBy: { completedAt: 'desc' }, ...pageArgs(q) }),
    prisma.quizAttempt.count({ where }),
  ]);
  res.json({
    data: rows.map((a) => ({
      attemptId: a.id,
      quiz: { id: a.quizId, title: a.quizTitle },
      scorePercent: a.scorePercent,
      passed: a.passed,
      completedAt: a.completedAt,
    })),
    meta: pageMeta(q, total),
  });
});

meRouter.get('/quiz-attempts/:attemptId', async (req, res) => {
  const a = await prisma.quizAttempt.findFirst({ where: { id: idParam(req, 'attemptId'), userId: req.user!.id } });
  if (!a) throw Errors.notFound('Quiz attempt');
  res.json({ data: attemptDto(a, true) });
});

// ── Reports ──
meRouter.get('/reports', async (req, res) => {
  const q = parseQuery(z.object(paginationSchema), req);
  const where = { reporterId: req.user!.id };
  const [rows, total] = await Promise.all([
    prisma.report.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.report.count({ where }),
  ]);
  res.json({
    data: rows.map((r) => ({
      id: r.id,
      url: r.url,
      domain: r.domain,
      reason: r.reason,
      status: r.status,
      createdAt: r.createdAt,
      reviewedAt: r.reviewedAt,
    })),
    meta: pageMeta(q, total),
  });
});

// ── Progress dashboard ──
meRouter.get('/progress', async (req, res) => {
  const userId = req.user!.id;

  const [articlesRead, articlesTotal, quizzesTotal, passedQuizzes, avg, firstLatest, scansByRisk, categories, readsByCat, bestByCat] =
    await Promise.all([
      prisma.articleRead.count({ where: { userId, article: { status: 'PUBLISHED' } } }),
      prisma.article.count({ where: { status: 'PUBLISHED' } }),
      prisma.quiz.count({ where: { status: 'PUBLISHED' } }),
      prisma.quizAttempt.findMany({
        where: { userId, passed: true, quiz: { status: 'PUBLISHED' } },
        distinct: ['quizId'],
        select: { quizId: true },
      }),
      prisma.quizAttempt.aggregate({ where: { userId }, _avg: { scorePercent: true } }),
      // Average of the first and of the latest attempt for each quiz the user has taken.
      prisma.$queryRaw<{ first: number | null; latest: number | null }[]>`
        SELECT AVG(first_score)::float AS first, AVG(latest_score)::float AS latest FROM (
          SELECT
            (ARRAY_AGG("scorePercent" ORDER BY "completedAt" ASC))[1]  AS first_score,
            (ARRAY_AGG("scorePercent" ORDER BY "completedAt" DESC))[1] AS latest_score
          FROM "QuizAttempt" WHERE "userId" = ${userId}::uuid GROUP BY "quizId"
        ) t`,
      prisma.scan.groupBy({ by: ['riskLevel'], where: { userId }, _count: { _all: true } }),
      prisma.category.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: { _count: { select: { articles: { where: { status: 'PUBLISHED' } } } } },
      }),
      prisma.$queryRaw<{ categoryId: string; n: number }[]>`
        SELECT a."categoryId", COUNT(*)::int AS n FROM "ArticleRead" r
        JOIN "Article" a ON a.id = r."articleId"
        WHERE r."userId" = ${userId}::uuid AND a.status = 'PUBLISHED'
        GROUP BY a."categoryId"`,
      prisma.$queryRaw<{ categoryId: string; best: number }[]>`
        SELECT q."categoryId", MAX(t."scorePercent")::int AS best FROM "QuizAttempt" t
        JOIN "Quiz" q ON q.id = t."quizId"
        WHERE t."userId" = ${userId}::uuid
        GROUP BY q."categoryId"`,
    ]);

  const risk = { LOW: 0, MEDIUM: 0, HIGH: 0 };
  for (const r of scansByRisk) risk[r.riskLevel] = r._count._all;
  const reads = new Map(readsByCat.map((r) => [r.categoryId, r.n]));
  const best = new Map(bestByCat.map((b) => [b.categoryId, b.best]));
  const round = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n));

  res.json({
    data: {
      articlesRead,
      articlesTotal,
      quizzesPassed: passedQuizzes.length,
      quizzesTotal,
      averageScorePercent: round(avg._avg.scorePercent),
      firstAttemptAveragePercent: round(firstLatest[0]?.first),
      latestAttemptAveragePercent: round(firstLatest[0]?.latest),
      scansTotal: risk.LOW + risk.MEDIUM + risk.HIGH,
      scansByRisk: risk,
      byCategory: categories
        .filter((c) => c._count.articles > 0 || best.has(c.id))
        .map((c) => ({
          slug: c.slug,
          name: c.name,
          articlesRead: reads.get(c.id) ?? 0,
          articlesTotal: c._count.articles,
          bestQuizScorePercent: best.get(c.id) ?? null,
        })),
    },
  });
});
