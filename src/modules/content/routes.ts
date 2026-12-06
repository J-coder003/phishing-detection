import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { pageArgs, pageMeta, paginationSchema, param, parseQuery, sortSchema } from '../../lib/http';
import { articleListDto, categoryRef } from '../../lib/serializers';
import { requireAuth } from '../../middleware/auth';

export const categoriesRouter = Router();
export const articlesRouter = Router();

// ── GET /categories: categories with published content ──
categoriesRouter.get('/', async (_req, res) => {
  const rows = await prisma.category.findMany({
    where: { OR: [{ articles: { some: { status: 'PUBLISHED' } } }, { quizzes: { some: { status: 'PUBLISHED' } } }] },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { articles: { where: { status: 'PUBLISHED' } } } } },
  });
  res.json({
    data: rows.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      articleCount: c._count.articles,
      sortOrder: c.sortOrder,
    })),
  });
});

// ── GET /articles ──
articlesRouter.get('/', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      category: z.string().trim().max(100).optional(),
      q: z.string().trim().max(200).optional(),
      sort: sortSchema(['publishedAt', 'title'], '-publishedAt'),
    }),
    req,
  );
  const where: Prisma.ArticleWhereInput = {
    status: 'PUBLISHED',
    ...(q.category ? { category: { slug: q.category } } : {}),
    ...(q.q
      ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { summary: { contains: q.q, mode: 'insensitive' } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.article.findMany({ where, orderBy: q.sort, include: { category: true }, ...pageArgs(q) }),
    prisma.article.count({ where }),
  ]);
  res.json({ data: rows.map(articleListDto), meta: pageMeta(q, total) });
});

async function findPublished(slug: string) {
  const a = await prisma.article.findFirst({ where: { slug, status: 'PUBLISHED' }, include: { category: true } });
  if (!a) throw Errors.notFound('Article');
  return a;
}

articlesRouter.get('/:slug', async (req, res) => {
  const a = await findPublished(param(req, 'slug'));
  const [author, quiz] = await Promise.all([
    a.createdById ? prisma.user.findUnique({ where: { id: a.createdById }, select: { displayName: true } }) : null,
    a.relatedQuizId ? prisma.quiz.findFirst({ where: { id: a.relatedQuizId, status: 'PUBLISHED' }, select: { id: true } }) : null,
  ]);
  res.json({
    data: {
      id: a.id,
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      body: a.body,
      category: categoryRef(a.category),
      coverImageUrl: a.coverImageUrl,
      readingTimeMinutes: a.readingTimeMinutes,
      author: { displayName: author?.displayName ?? 'Security Team' },
      relatedQuizId: quiz?.id ?? null,
      publishedAt: a.publishedAt,
      updatedAt: a.updatedAt,
    },
  });
});

articlesRouter.post('/:slug/read', requireAuth, async (req, res) => {
  const a = await findPublished(param(req, 'slug'));
  await prisma.articleRead.upsert({
    where: { userId_articleId: { userId: req.user!.id, articleId: a.id } },
    create: { userId: req.user!.id, articleId: a.id },
    update: {},
  });
  res.status(204).end();
});
