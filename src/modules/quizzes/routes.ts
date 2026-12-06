import { Router } from 'express';
import { z } from 'zod';
import type { Prisma, QuestionType } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { Errors } from '../../lib/errors';
import { idParam, pageArgs, pageMeta, paginationSchema, parseBody, parseQuery } from '../../lib/http';
import { categoryRef } from '../../lib/serializers';

export const quizzesRouter = Router();

// ── GET /quizzes ──
quizzesRouter.get('/', async (req, res) => {
  const q = parseQuery(z.object({ ...paginationSchema, category: z.string().trim().max(100).optional() }), req);
  const where: Prisma.QuizWhereInput = { status: 'PUBLISHED', ...(q.category ? { category: { slug: q.category } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.quiz.findMany({
      where,
      orderBy: [{ category: { sortOrder: 'asc' } }, { publishedAt: 'asc' }],
      include: { category: true, _count: { select: { questions: true } } },
      ...pageArgs(q),
    }),
    prisma.quiz.count({ where }),
  ]);

  // Signed-in users: best score and attempt count per quiz.
  const mine = new Map<string, { best: number; count: number }>();
  if (req.user && rows.length) {
    const stats = await prisma.quizAttempt.groupBy({
      by: ['quizId'],
      where: { userId: req.user.id, quizId: { in: rows.map((r) => r.id) } },
      _max: { scorePercent: true },
      _count: { _all: true },
    });
    for (const s of stats) mine.set(s.quizId, { best: s._max.scorePercent ?? 0, count: s._count._all });
  }

  res.json({
    data: rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      category: categoryRef(r.category),
      questionCount: r._count.questions,
      passMarkPercent: r.passMarkPercent,
      myBestScorePercent: req.user ? (mine.get(r.id)?.best ?? null) : null,
      myAttemptCount: req.user ? (mine.get(r.id)?.count ?? 0) : null,
    })),
    meta: pageMeta(q, total),
  });
});

async function loadPublishedQuiz(id: string) {
  const quiz = await prisma.quiz.findFirst({
    where: { id, status: 'PUBLISHED' },
    include: {
      category: true,
      questions: { orderBy: { position: 'asc' }, include: { options: { orderBy: { position: 'asc' } } } },
    },
  });
  if (!quiz) throw Errors.notFound('Quiz');
  return quiz;
}

// ── GET /quizzes/:id: no correct answers ──
quizzesRouter.get('/:id', async (req, res) => {
  const quiz = await loadPublishedQuiz(idParam(req));
  res.json({
    data: {
      id: quiz.id,
      title: quiz.title,
      description: quiz.description,
      category: categoryRef(quiz.category),
      passMarkPercent: quiz.passMarkPercent,
      questions: quiz.questions.map((q) => ({
        id: q.id,
        type: q.type,
        text: q.text,
        imageUrl: q.imageUrl,
        options: q.options.map((o) => ({ id: o.id, text: o.text })),
      })),
    },
  });
});

export interface QuestionResult {
  questionId: string;
  questionText: string;
  type: QuestionType;
  correct: boolean;
  selectedOptionIds: string[];
  correctOptionIds: string[];
  explanation: string;
  options: { id: string; text: string }[];
}

export function attemptDto(a: {
  id: string;
  quizId: string;
  scorePercent: number;
  correctCount: number;
  totalCount: number;
  passed: boolean;
  results: unknown;
  completedAt: Date;
}, saved: boolean) {
  return {
    attemptId: saved ? a.id : null,
    quizId: a.quizId,
    scorePercent: a.scorePercent,
    correctCount: a.correctCount,
    totalCount: a.totalCount,
    passed: a.passed,
    saved,
    results: a.results as QuestionResult[],
    completedAt: a.completedAt,
  };
}

// ── POST /quizzes/:id/attempts ──
quizzesRouter.post('/:id/attempts', async (req, res) => {
  const quiz = await loadPublishedQuiz(idParam(req));
  const body = parseBody(
    z.object({
      answers: z
        .array(z.object({ questionId: z.string().uuid(), optionIds: z.array(z.string().uuid()).max(10) }))
        .max(500),
      startedAt: z.coerce.date().optional(),
    }),
    req,
  );

  const answers = new Map(body.answers.map((a) => [a.questionId, [...new Set(a.optionIds)]]));
  const missing = quiz.questions.filter((q) => !(answers.get(q.id)?.length));
  if (missing.length) {
    throw Errors.badRequest(
      'QUIZ_INCOMPLETE',
      'Please answer every question before submitting.',
      missing.map((q) => ({ field: q.id, message: 'This question has not been answered.' })),
    );
  }

  const results: QuestionResult[] = [];
  for (const q of quiz.questions) {
    const selected = answers.get(q.id)!;
    const validIds = new Set(q.options.map((o) => o.id));
    if (selected.some((id) => !validIds.has(id))) {
      throw Errors.validation([{ field: q.id, message: 'An answer option does not belong to this question.' }]);
    }
    if (q.type !== 'MULTIPLE_CHOICE' && selected.length !== 1) {
      throw Errors.validation([{ field: q.id, message: 'Choose exactly one answer for this question.' }]);
    }
    const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
    const correct = correctIds.length === selected.length && correctIds.every((id) => selected.includes(id));
    results.push({
      questionId: q.id,
      questionText: q.text,
      type: q.type,
      correct,
      selectedOptionIds: selected,
      correctOptionIds: correctIds,
      explanation: q.explanation,
      options: q.options.map((o) => ({ id: o.id, text: o.text })),
    });
  }

  const correctCount = results.filter((r) => r.correct).length;
  const totalCount = results.length;
  const scorePercent = totalCount ? Math.round((correctCount / totalCount) * 100) : 0;
  const passed = scorePercent >= quiz.passMarkPercent;
  const startedAt = body.startedAt && body.startedAt <= new Date() ? body.startedAt : null;

  if (req.user) {
    const attempt = await prisma.quizAttempt.create({
      data: {
        userId: req.user.id,
        quizId: quiz.id,
        quizTitle: quiz.title,
        scorePercent,
        correctCount,
        totalCount,
        passed,
        results: results as unknown as Prisma.InputJsonValue,
        startedAt,
      },
    });
    res.status(201).json({ data: attemptDto(attempt, true) });
    return;
  }

  res.status(201).json({
    data: attemptDto(
      { id: '', quizId: quiz.id, scorePercent, correctCount, totalCount, passed, results, completedAt: new Date() },
      false,
    ),
  });
});
