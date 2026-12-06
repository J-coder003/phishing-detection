import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { idParam, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery, sortSchema } from '../../lib/http';
import { categoryRef } from '../../lib/serializers';
import { requireRole } from '../../middleware/auth';
import { PAST, TRANSITIONS, checkTransition } from './content';

export const adminQuizzesRouter = Router();
adminQuizzesRouter.use(requireRole('CONTENT_ADMIN', 'SUPER_ADMIN'));

const optionSchema = z.object({
  id: z.string().uuid().optional(),
  text: z.string().trim().min(1).max(500),
  isCorrect: z.boolean(),
});

const questionSchema = z
  .object({
    id: z.string().uuid().optional(),
    type: z.enum(['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE']),
    text: z.string().trim().min(3).max(1000),
    imageUrl: z.string().trim().url().max(2048).nullable().optional(),
    explanation: z.string().trim().max(2000).default(''),
    options: z.array(optionSchema).min(2, 'Each question needs at least 2 options.').max(6, 'Each question can have at most 6 options.'),
  })
  .superRefine((q, ctx) => {
    const correct = q.options.filter((o) => o.isCorrect).length;
    if (q.type === 'TRUE_FALSE' && q.options.length !== 2) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'True/false questions must have exactly 2 options.' });
    }
    if (q.type !== 'MULTIPLE_CHOICE' && correct !== 1) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Mark exactly one option as correct.' });
    }
    if (q.type === 'MULTIPLE_CHOICE' && correct < 1) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'Mark at least one option as correct.' });
    }
  });

const quizBody = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(1000).default(''),
    categoryId: z.string().uuid(),
    passMarkPercent: z.number().int().min(1).max(100).default(70),
    questions: z.array(questionSchema).min(1, 'A quiz needs at least one question.').max(100),
  })
  .strict();

type QuizInput = z.infer<typeof quizBody>;

const FULL_INCLUDE = {
  category: true,
  questions: { orderBy: { position: 'asc' }, include: { options: { orderBy: { position: 'asc' } } } },
  _count: { select: { attempts: true } },
} satisfies Prisma.QuizInclude;

type FullQuiz = Prisma.QuizGetPayload<{ include: typeof FULL_INCLUDE }>;

function adminQuizDto(q: FullQuiz) {
  return {
    id: q.id,
    title: q.title,
    description: q.description,
    category: { id: q.category.id, ...categoryRef(q.category) },
    passMarkPercent: q.passMarkPercent,
    status: q.status,
    attemptCount: q._count.attempts,
    questions: q.questions.map((x) => ({
      id: x.id,
      type: x.type,
      text: x.text,
      imageUrl: x.imageUrl,
      explanation: x.explanation,
      options: x.options.map((o) => ({ id: o.id, text: o.text, isCorrect: o.isCorrect })),
    })),
    publishedAt: q.publishedAt,
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
  };
}

async function loadQuiz(id: string): Promise<FullQuiz> {
  const q = await prisma.quiz.findUnique({ where: { id }, include: FULL_INCLUDE });
  if (!q) throw Errors.notFound('Quiz');
  return q;
}

async function checkCategory(categoryId: string) {
  if (!(await prisma.category.findUnique({ where: { id: categoryId } }))) {
    throw Errors.validation([{ field: 'categoryId', message: 'Category not found.' }]);
  }
}

/** Replace a quiz's questions, keeping the IDs the client sent back for questions and options that already belonged to it. */
async function writeQuestions(tx: Prisma.TransactionClient, quizId: string, questions: QuizInput['questions'], existing?: FullQuiz) {
  const ownQuestionIds = new Set(existing?.questions.map((q) => q.id));
  const ownOptionIds = new Set(existing?.questions.flatMap((q) => q.options.map((o) => o.id)));
  await tx.question.deleteMany({ where: { quizId } });
  for (const [qi, q] of questions.entries()) {
    await tx.question.create({
      data: {
        ...(q.id && ownQuestionIds.has(q.id) ? { id: q.id } : {}),
        quizId,
        type: q.type,
        text: q.text,
        imageUrl: q.imageUrl ?? null,
        explanation: q.explanation,
        position: qi,
        options: {
          create: q.options.map((o, oi) => ({
            ...(o.id && ownOptionIds.has(o.id) ? { id: o.id } : {}),
            text: o.text,
            isCorrect: o.isCorrect,
            position: oi,
          })),
        },
      },
    });
  }
}

adminQuizzesRouter.get('/', async (req, res) => {
  const q = parseQuery(
    z.object({
      ...paginationSchema,
      status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
      category: z.string().trim().max(100).optional(),
      q: z.string().trim().max(200).optional(),
      sort: sortSchema(['updatedAt', 'createdAt', 'publishedAt', 'title'], '-updatedAt'),
    }),
    req,
  );
  const where: Prisma.QuizWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.category ? { category: { slug: q.category } } : {}),
    ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.quiz.findMany({
      where,
      orderBy: q.sort,
      include: { category: true, _count: { select: { questions: true, attempts: true } } },
      ...pageArgs(q),
    }),
    prisma.quiz.count({ where }),
  ]);
  res.json({
    data: rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      category: { id: r.category.id, ...categoryRef(r.category) },
      passMarkPercent: r.passMarkPercent,
      status: r.status,
      questionCount: r._count.questions,
      attemptCount: r._count.attempts,
      publishedAt: r.publishedAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    meta: pageMeta(q, total),
  });
});

adminQuizzesRouter.get('/:id', async (req, res) => {
  res.json({ data: adminQuizDto(await loadQuiz(idParam(req))) });
});

adminQuizzesRouter.post('/', async (req, res) => {
  const body = parseBody(quizBody, req);
  await checkCategory(body.categoryId);
  const id = await prisma.$transaction(async (tx) => {
    const quiz = await tx.quiz.create({
      data: {
        title: body.title,
        description: body.description,
        categoryId: body.categoryId,
        passMarkPercent: body.passMarkPercent,
        createdById: req.user!.id,
        updatedById: req.user!.id,
      },
    });
    await writeQuestions(tx, quiz.id, body.questions);
    await audit(req, { action: 'QUIZ_CREATED', entityType: 'QUIZ', entityId: quiz.id, summary: `Created quiz "${quiz.title}"` }, tx);
    return quiz.id;
  });
  res.status(201).json({ data: adminQuizDto(await loadQuiz(id)) });
});

adminQuizzesRouter.put('/:id', async (req, res) => {
  const id = idParam(req);
  const body = parseBody(quizBody, req);
  const existing = await loadQuiz(id);
  await checkCategory(body.categoryId);
  await prisma.$transaction(async (tx) => {
    await tx.quiz.update({
      where: { id },
      data: {
        title: body.title,
        description: body.description,
        categoryId: body.categoryId,
        passMarkPercent: body.passMarkPercent,
        updatedById: req.user!.id,
      },
    });
    await writeQuestions(tx, id, body.questions, existing);
    await audit(
      req,
      {
        action: 'QUIZ_UPDATED',
        entityType: 'QUIZ',
        entityId: id,
        summary: `Updated quiz "${body.title}"`,
        metadata: { questionCountBefore: existing.questions.length, questionCountAfter: body.questions.length },
      },
      tx,
    );
  });
  res.json({ data: adminQuizDto(await loadQuiz(id)) });
});

for (const action of Object.keys(TRANSITIONS) as (keyof typeof TRANSITIONS)[]) {
  adminQuizzesRouter.post(`/:id/${action}`, async (req, res) => {
    const id = idParam(req);
    const before = await loadQuiz(id);
    const to = checkTransition(before.status, action);
    await prisma.quiz.update({
      where: { id },
      data: { status: to, updatedById: req.user!.id, ...(to === 'PUBLISHED' ? { publishedAt: new Date() } : {}) },
    });
    const auditAction = ({ publish: 'QUIZ_PUBLISHED', unpublish: 'QUIZ_UNPUBLISHED', archive: 'QUIZ_ARCHIVED' } as const)[action];
    await audit(req, { action: auditAction, entityType: 'QUIZ', entityId: id, summary: `${PAST[action]} quiz "${before.title}"` });
    res.json({ data: adminQuizDto(await loadQuiz(id)) });
  });
}

adminQuizzesRouter.delete('/:id', async (req, res) => {
  const id = idParam(req);
  const q = await loadQuiz(id);
  if (q.status !== 'DRAFT') throw Errors.unprocessable('INVALID_STATUS_TRANSITION', 'Only draft quizzes can be deleted. Archive it instead.');
  if (q._count.attempts > 0) throw Errors.unprocessable('QUIZ_HAS_ATTEMPTS', 'This quiz has been taken by users. Archive it instead.');
  await prisma.$transaction([
    prisma.article.updateMany({ where: { relatedQuizId: id }, data: { relatedQuizId: null } }),
    prisma.quiz.delete({ where: { id } }),
  ]);
  await audit(req, { action: 'QUIZ_DELETED', entityType: 'QUIZ', entityId: id, summary: `Deleted draft quiz "${q.title}"` });
  res.status(204).end();
});
