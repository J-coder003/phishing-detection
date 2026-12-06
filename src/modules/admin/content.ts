import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ContentStatus, Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { audit, diff } from '../../lib/audit';
import { idParam, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery, sortSchema } from '../../lib/http';
import { randomToken } from '../../lib/crypto';
import { readingTimeMinutes, slugSchemaRegex, slugify } from '../../lib/text';
import { categoryRef, userRef } from '../../lib/serializers';

export const adminContentRouter = Router();

const slug = z.string().trim().toLowerCase().max(80).regex(slugSchemaRegex, 'Use lower-case letters, numbers and hyphens only.');
const imageUrl = z.string().trim().url().max(2048).nullable().optional();

// ═══════════════════ Categories ═══════════════════

adminContentRouter.get('/categories', async (_req, res) => {
  const rows = await prisma.category.findMany({
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { articles: true, quizzes: true } } },
  });
  res.json({
    data: rows.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      sortOrder: c.sortOrder,
      articleCount: c._count.articles,
      quizCount: c._count.quizzes,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
  });
});

const categoryBody = z.object({
  name: z.string().trim().min(2).max(80),
  slug: slug.optional(),
  description: z.string().trim().max(500).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

async function ensureCategorySlugFree(s: string, exceptId?: string) {
  const hit = await prisma.category.findUnique({ where: { slug: s } });
  if (hit && hit.id !== exceptId) throw Errors.conflict('SLUG_TAKEN', 'A category with this slug already exists.');
}

adminContentRouter.post('/categories', async (req, res) => {
  const body = parseBody(categoryBody.strict(), req);
  const s = body.slug ?? slugify(body.name);
  if (!s) throw Errors.validation([{ field: 'slug', message: 'Could not generate a slug; please provide one.' }]);
  await ensureCategorySlugFree(s);
  const c = await prisma.category.create({ data: { ...body, slug: s } });
  await audit(req, { action: 'CATEGORY_CREATED', entityType: 'CATEGORY', entityId: c.id, summary: `Created category "${c.name}"` });
  res.status(201).json({ data: c });
});

adminContentRouter.patch('/categories/:id', async (req, res) => {
  const id = idParam(req);
  const body = parseBody(categoryBody.partial().strict(), req);
  const before = await prisma.category.findUnique({ where: { id } });
  if (!before) throw Errors.notFound('Category');
  if (body.slug) await ensureCategorySlugFree(body.slug, id);
  const c = await prisma.category.update({ where: { id }, data: body });
  await audit(req, {
    action: 'CATEGORY_UPDATED',
    entityType: 'CATEGORY',
    entityId: id,
    summary: `Updated category "${c.name}"`,
    metadata: { changes: diff(before, body) } as Prisma.InputJsonValue,
  });
  res.json({ data: c });
});

adminContentRouter.delete('/categories/:id', async (req, res) => {
  const id = idParam(req);
  const c = await prisma.category.findUnique({ where: { id }, include: { _count: { select: { articles: true, quizzes: true } } } });
  if (!c) throw Errors.notFound('Category');
  if (c._count.articles || c._count.quizzes) {
    throw Errors.conflict('CATEGORY_NOT_EMPTY', 'Move or delete the articles and quizzes in this category first.');
  }
  await prisma.category.delete({ where: { id } });
  await audit(req, { action: 'CATEGORY_DELETED', entityType: 'CATEGORY', entityId: id, summary: `Deleted category "${c.name}"` });
  res.status(204).end();
});

// ═══════════════════ Articles ═══════════════════

const statusEnum = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);

function adminArticleDto(
  a: Prisma.ArticleGetPayload<{ include: { category: true } }>,
  users: Map<string, { id: string; displayName: string }>,
) {
  return {
    id: a.id,
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    body: a.body,
    category: { id: a.category.id, ...categoryRef(a.category) },
    coverImageUrl: a.coverImageUrl,
    relatedQuizId: a.relatedQuizId,
    readingTimeMinutes: a.readingTimeMinutes,
    status: a.status,
    createdBy: userRef(a.createdById ? users.get(a.createdById) : null),
    updatedBy: userRef(a.updatedById ? users.get(a.updatedById) : null),
    publishedAt: a.publishedAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

async function userMap(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!unique.length) return new Map<string, { id: string; displayName: string }>();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, displayName: true } });
  return new Map(users.map((u) => [u.id, u]));
}

adminContentRouter.get('/articles', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      status: statusEnum.optional(),
      category: z.string().trim().max(100).optional(),
      q: z.string().trim().max(200).optional(),
      sort: sortSchema(['updatedAt', 'createdAt', 'publishedAt', 'title'], '-updatedAt'),
    }),
    req,
  );
  const where: Prisma.ArticleWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.category ? { category: { slug: q.category } } : {}),
    ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { summary: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.article.findMany({ where, orderBy: q.sort, include: { category: true }, ...pageArgs(q) }),
    prisma.article.count({ where }),
  ]);
  const users = await userMap(rows.flatMap((r) => [r.createdById, r.updatedById]));
  res.json({ data: rows.map((r) => adminArticleDto(r, users)), meta: pageMeta(q, total) });
});

async function loadArticle(id: string) {
  const a = await prisma.article.findUnique({ where: { id }, include: { category: true } });
  if (!a) throw Errors.notFound('Article');
  return a;
}

adminContentRouter.get('/articles/:id', async (req, res) => {
  const a = await loadArticle(idParam(req));
  res.json({ data: adminArticleDto(a, await userMap([a.createdById, a.updatedById])) });
});

const articleBody = z.object({
  title: z.string().trim().min(3).max(200),
  slug: slug.optional(),
  summary: z.string().trim().max(500).default(''),
  body: z.string().min(1).max(100_000),
  categoryId: z.string().uuid(),
  coverImageUrl: imageUrl,
  relatedQuizId: z.string().uuid().nullable().optional(),
});

async function checkArticleRefs(body: { categoryId?: string; relatedQuizId?: string | null; slug?: string }, exceptId?: string) {
  if (body.categoryId && !(await prisma.category.findUnique({ where: { id: body.categoryId } }))) {
    throw Errors.validation([{ field: 'categoryId', message: 'Category not found.' }]);
  }
  if (body.relatedQuizId && !(await prisma.quiz.findUnique({ where: { id: body.relatedQuizId } }))) {
    throw Errors.validation([{ field: 'relatedQuizId', message: 'Quiz not found.' }]);
  }
  if (body.slug) {
    const hit = await prisma.article.findUnique({ where: { slug: body.slug } });
    if (hit && hit.id !== exceptId) throw Errors.conflict('SLUG_TAKEN', 'An article with this slug already exists.');
  }
}

adminContentRouter.post('/articles', async (req, res) => {
  const body = parseBody(articleBody.strict(), req);
  const s = body.slug ?? slugify(body.title);
  await checkArticleRefs({ ...body, slug: s });
  const a = await prisma.article.create({
    data: {
      ...body,
      slug: s,
      readingTimeMinutes: readingTimeMinutes(body.body),
      createdById: req.user!.id,
      updatedById: req.user!.id,
    },
    include: { category: true },
  });
  await audit(req, { action: 'ARTICLE_CREATED', entityType: 'ARTICLE', entityId: a.id, summary: `Created article "${a.title}"` });
  res.status(201).json({ data: adminArticleDto(a, await userMap([a.createdById])) });
});

adminContentRouter.patch('/articles/:id', async (req, res) => {
  const id = idParam(req);
  const body = parseBody(articleBody.partial().strict(), req);
  const before = await loadArticle(id);
  await checkArticleRefs(body, id);
  const a = await prisma.article.update({
    where: { id },
    data: { ...body, ...(body.body ? { readingTimeMinutes: readingTimeMinutes(body.body) } : {}), updatedById: req.user!.id },
    include: { category: true },
  });
  const changes = diff(before as unknown as Record<string, unknown>, body);
  if (changes.body) changes.body = ['(previous text)', '(new text)'];
  await audit(req, {
    action: 'ARTICLE_UPDATED',
    entityType: 'ARTICLE',
    entityId: id,
    summary: `Updated article "${a.title}"`,
    metadata: { changes } as Prisma.InputJsonValue,
  });
  res.json({ data: adminArticleDto(a, await userMap([a.createdById, a.updatedById])) });
});

// ── Status transitions (shared by articles and quizzes) ──

export const TRANSITIONS: Record<'publish' | 'unpublish' | 'archive', { from: ContentStatus[]; to: ContentStatus }> = {
  publish: { from: ['DRAFT', 'ARCHIVED'], to: 'PUBLISHED' },
  unpublish: { from: ['PUBLISHED'], to: 'DRAFT' },
  archive: { from: ['DRAFT', 'PUBLISHED'], to: 'ARCHIVED' },
};

export const PAST = { publish: 'Published', unpublish: 'Unpublished', archive: 'Archived' } as const;

export function checkTransition(current: ContentStatus, action: keyof typeof TRANSITIONS) {
  const t = TRANSITIONS[action];
  if (!t.from.includes(current)) {
    throw Errors.unprocessable('INVALID_STATUS_TRANSITION', `Cannot ${action} an item that is ${current.toLowerCase()}.`);
  }
  return t.to;
}

for (const action of Object.keys(TRANSITIONS) as (keyof typeof TRANSITIONS)[]) {
  adminContentRouter.post(`/articles/:id/${action}`, async (req, res) => {
    const id = idParam(req);
    const before = await loadArticle(id);
    const to = checkTransition(before.status, action);
    const a = await prisma.article.update({
      where: { id },
      data: { status: to, updatedById: req.user!.id, ...(to === 'PUBLISHED' ? { publishedAt: new Date() } : {}) },
      include: { category: true },
    });
    const auditAction = ({ publish: 'ARTICLE_PUBLISHED', unpublish: 'ARTICLE_UNPUBLISHED', archive: 'ARTICLE_ARCHIVED' } as const)[action];
    await audit(req, { action: auditAction, entityType: 'ARTICLE', entityId: id, summary: `${PAST[action]} article "${a.title}"` });
    res.json({ data: adminArticleDto(a, await userMap([a.createdById, a.updatedById])) });
  });
}

adminContentRouter.delete('/articles/:id', async (req, res) => {
  const id = idParam(req);
  const a = await loadArticle(id);
  if (a.status !== 'DRAFT') throw Errors.unprocessable('INVALID_STATUS_TRANSITION', 'Only draft articles can be deleted. Archive it instead.');
  await prisma.article.delete({ where: { id } });
  await audit(req, { action: 'ARTICLE_DELETED', entityType: 'ARTICLE', entityId: id, summary: `Deleted draft article "${a.title}"` });
  res.status(204).end();
});

// ═══════════════════ Uploads ═══════════════════

const useBlob = Boolean(env.BLOB_READ_WRITE_TOKEN);
const uploadDir = path.resolve(env.UPLOAD_DIR);
if (!useBlob) mkdirSync(uploadDir, { recursive: true });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

/** Detect the image type from its first bytes; the client-supplied MIME type is not trusted. */
function sniffImage(buf: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

adminContentRouter.post('/uploads', upload.single('file'), async (req, res) => {
  if (!req.file) throw Errors.validation([{ field: 'file', message: 'Choose an image to upload.' }]);
  const ext = sniffImage(req.file.buffer);
  if (!ext) throw Errors.validation([{ field: 'file', message: 'Only PNG, JPEG and WebP images are allowed.' }]);
  const name = `${randomToken(16)}.${ext}`;
  let url: string;
  if (useBlob) {
    const { put } = await import('@vercel/blob');
    const contentType = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[ext];
    const blob = await put(`uploads/${name}`, req.file.buffer, { access: 'public', contentType, addRandomSuffix: false, token: env.BLOB_READ_WRITE_TOKEN });
    url = blob.url;
  } else {
    await writeFile(path.join(uploadDir, name), req.file.buffer, { flag: 'wx' });
    url = `${env.PUBLIC_BASE_URL}/uploads/${name}`;
  }
  await audit(req, { action: 'UPLOAD_CREATED', entityType: 'UPLOAD', entityId: name, summary: `Uploaded image ${name}` });
  res.status(201).json({ data: { url } });
});
