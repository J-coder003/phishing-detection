import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, api, auth, createUser, resetDb, type TestUser } from './helpers';
import { prisma } from '../src/lib/prisma';

let content: TestUser;
let user: TestUser;
let categoryId: string;
let articleId: string;
let quizId: string;

const quizPayload = () => ({
  title: 'Spot the Phish',
  description: '3 questions',
  categoryId,
  passMarkPercent: 60,
  questions: [
    {
      type: 'SINGLE_CHOICE',
      text: 'Real domain of login.bank.com.evil.net?',
      explanation: 'evil.net is the registrable domain.',
      options: [
        { text: 'bank.com', isCorrect: false },
        { text: 'evil.net', isCorrect: true },
      ],
    },
    {
      type: 'TRUE_FALSE',
      text: 'HTTPS means the site is genuine.',
      explanation: 'Only encryption.',
      options: [
        { text: 'True', isCorrect: false },
        { text: 'False', isCorrect: true },
      ],
    },
    {
      type: 'MULTIPLE_CHOICE',
      text: 'Pick the warning signs.',
      explanation: 'Urgency and OTP requests.',
      options: [
        { text: 'Urgency', isCorrect: true },
        { text: 'Asks for OTP', isCorrect: true },
        { text: 'Uses your name', isCorrect: false },
      ],
    },
  ],
});

beforeAll(async () => {
  await resetDb({ rules: false });
  content = await createUser('CONTENT_ADMIN');
  user = await createUser('USER');
});

describe('admin content workflow → public content', () => {
  it('creates a category with an auto slug', async () => {
    const res = await api().post(`${BASE}/admin/categories`).set(auth(content)).send({ name: 'Phishing Basics', sortOrder: 1 }).expect(201);
    expect(res.body.data.slug).toBe('phishing-basics');
    categoryId = res.body.data.id;
    const dup = await api().post(`${BASE}/admin/categories`).set(auth(content)).send({ name: 'Phishing Basics' }).expect(409);
    expect(dup.body.error.code).toBe('SLUG_TAKEN');
  });

  it('creates a draft article that is not public yet', async () => {
    const res = await api()
      .post(`${BASE}/admin/articles`)
      .set(auth(content))
      .send({ title: 'How to spot a fake login page', summary: 'Five checks', body: '## Check the domain\n\n'.concat('word '.repeat(450)), categoryId })
      .expect(201);
    expect(res.body.data).toMatchObject({ slug: 'how-to-spot-a-fake-login-page', status: 'DRAFT', readingTimeMinutes: 3 });
    articleId = res.body.data.id;
    await api().get(`${BASE}/articles/how-to-spot-a-fake-login-page`).expect(404);
    expect((await api().get(`${BASE}/articles`)).body.data).toHaveLength(0);
    expect((await api().get(`${BASE}/categories`)).body.data).toHaveLength(0);
  });

  it('publishes and the article becomes visible', async () => {
    const res = await api().post(`${BASE}/admin/articles/${articleId}/publish`).set(auth(content)).expect(200);
    expect(res.body.data.status).toBe('PUBLISHED');
    expect(res.body.data.publishedAt).toBeTruthy();

    const list = await api().get(`${BASE}/articles?category=phishing-basics`).expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).not.toHaveProperty('body');
    const detail = await api().get(`${BASE}/articles/how-to-spot-a-fake-login-page`).expect(200);
    expect(detail.body.data.body).toContain('Check the domain');
    expect(detail.body.data.author.displayName).toMatch(/CONTENT_ADMIN/);
    const cats = await api().get(`${BASE}/categories`).expect(200);
    expect(cats.body.data[0]).toMatchObject({ slug: 'phishing-basics', articleCount: 1 });
  });

  it('rejects invalid transitions and deleting non-drafts', async () => {
    const res = await api().post(`${BASE}/admin/articles/${articleId}/publish`).set(auth(content)).expect(422);
    expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    await api().delete(`${BASE}/admin/articles/${articleId}`).set(auth(content)).expect(422);
  });

  it('cannot delete a category that still has articles', async () => {
    const res = await api().delete(`${BASE}/admin/categories/${categoryId}`).set(auth(content)).expect(409);
    expect(res.body.error.code).toBe('CATEGORY_NOT_EMPTY');
  });

  it('records audit entries for content changes', async () => {
    const actions = (await prisma.auditLog.findMany({ where: { actorId: content.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['CATEGORY_CREATED', 'ARTICLE_CREATED', 'ARTICLE_PUBLISHED']));
  });

  it('marks an article as read (idempotent)', async () => {
    await api().post(`${BASE}/articles/how-to-spot-a-fake-login-page/read`).set(auth(user)).expect(204);
    await api().post(`${BASE}/articles/how-to-spot-a-fake-login-page/read`).set(auth(user)).expect(204);
    await api().post(`${BASE}/articles/how-to-spot-a-fake-login-page/read`).expect(401);
  });

  it('a regular user cannot use admin content endpoints', async () => {
    await api().post(`${BASE}/admin/categories`).set(auth(user)).send({ name: 'Hack' }).expect(403);
    await api().get(`${BASE}/admin/articles`).set(auth(user)).expect(403);
  });
});

describe('uploads', () => {
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex');

  it('accepts a real PNG and serves it', async () => {
    const res = await api().post(`${BASE}/admin/uploads`).set(auth(content)).attach('file', PNG, 'x.png').expect(201);
    expect(res.body.data.url).toMatch(/\/uploads\/[\w-]+\.png$/);
    const path = new URL(res.body.data.url).pathname;
    await api().get(path).expect(200).expect('content-type', /image\/png/);
  });

  it('rejects non-images even when named .png', async () => {
    const res = await api().post(`${BASE}/admin/uploads`).set(auth(content)).attach('file', Buffer.from('<script>alert(1)</script>'), 'x.png').expect(400);
    expect(res.body.error.details[0].field).toBe('file');
  });
});

describe('quizzes', () => {
  it('validates quiz structure', async () => {
    const bad = quizPayload();
    bad.questions[0].options = bad.questions[0].options.map((o) => ({ ...o, isCorrect: true }));
    bad.questions[1].options.push({ text: 'Maybe', isCorrect: false });
    const res = await api().post(`${BASE}/admin/quizzes`).set(auth(content)).send(bad).expect(400);
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['questions.0.options', 'questions.1.options']));
  });

  it('creates and publishes a quiz', async () => {
    const res = await api().post(`${BASE}/admin/quizzes`).set(auth(content)).send(quizPayload()).expect(201);
    quizId = res.body.data.id;
    expect(res.body.data.questions).toHaveLength(3);
    expect(res.body.data.questions[0].options[1].isCorrect).toBe(true);
    await api().get(`${BASE}/quizzes/${quizId}`).expect(404);
    await api().post(`${BASE}/admin/quizzes/${quizId}/publish`).set(auth(content)).expect(200);
  });

  it('public quiz never includes correct answers', async () => {
    const res = await api().get(`${BASE}/quizzes/${quizId}`).expect(200);
    const s = JSON.stringify(res.body);
    expect(s).not.toContain('isCorrect');
    expect(s).not.toContain('explanation');
    expect(res.body.data.questions).toHaveLength(3);
  });

  async function answers(correct: boolean) {
    const admin = await api().get(`${BASE}/admin/quizzes/${quizId}`).set(auth(content)).expect(200);
    return admin.body.data.questions.map((q: { id: string; options: { id: string; isCorrect: boolean }[] }) => ({
      questionId: q.id,
      optionIds: correct ? q.options.filter((o) => o.isCorrect).map((o) => o.id) : [q.options.find((o) => !o.isCorrect)!.id],
    }));
  }

  it('requires every question to be answered', async () => {
    const a = await answers(true);
    const res = await api().post(`${BASE}/quizzes/${quizId}/attempts`).send({ answers: a.slice(0, 1) }).expect(400);
    expect(res.body.error.code).toBe('QUIZ_INCOMPLETE');
    expect(res.body.error.details).toHaveLength(2);
  });

  it('rejects options from another question', async () => {
    const a = await answers(true);
    a[0].optionIds = a[1].optionIds;
    await api().post(`${BASE}/quizzes/${quizId}/attempts`).send({ answers: a }).expect(400);
  });

  it('guest attempts are scored with feedback but not saved', async () => {
    const res = await api().post(`${BASE}/quizzes/${quizId}/attempts`).send({ answers: await answers(true) }).expect(201);
    expect(res.body.data).toMatchObject({ scorePercent: 100, correctCount: 3, totalCount: 3, passed: true, saved: false, attemptId: null });
    expect(res.body.data.results[0]).toMatchObject({ correct: true, explanation: expect.any(String), correctOptionIds: expect.any(Array) });
  });

  it('user attempts are saved and appear in history and progress', async () => {
    const first = await api().post(`${BASE}/quizzes/${quizId}/attempts`).set(auth(user)).send({ answers: await answers(false), startedAt: new Date(Date.now() - 60_000).toISOString() }).expect(201);
    expect(first.body.data).toMatchObject({ scorePercent: 0, passed: false, saved: true });
    await api().post(`${BASE}/quizzes/${quizId}/attempts`).set(auth(user)).send({ answers: await answers(true) }).expect(201);

    const list = await api().get(`${BASE}/me/quiz-attempts`).set(auth(user)).expect(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data[0].quiz.title).toBe('Spot the Phish');

    const detail = await api().get(`${BASE}/me/quiz-attempts/${first.body.data.attemptId}`).set(auth(user)).expect(200);
    expect(detail.body.data.scorePercent).toBe(0);
    const stranger = await createUser();
    await api().get(`${BASE}/me/quiz-attempts/${first.body.data.attemptId}`).set(auth(stranger)).expect(404);

    const quizzes = await api().get(`${BASE}/quizzes`).set(auth(user)).expect(200);
    expect(quizzes.body.data[0]).toMatchObject({ myBestScorePercent: 100, myAttemptCount: 2, questionCount: 3 });
    const guestList = await api().get(`${BASE}/quizzes`).expect(200);
    expect(guestList.body.data[0]).toMatchObject({ myBestScorePercent: null, myAttemptCount: null });

    const progress = await api().get(`${BASE}/me/progress`).set(auth(user)).expect(200);
    expect(progress.body.data).toMatchObject({
      articlesRead: 1,
      articlesTotal: 1,
      quizzesPassed: 1,
      quizzesTotal: 1,
      averageScorePercent: 50,
      firstAttemptAveragePercent: 0,
      latestAttemptAveragePercent: 100,
    });
    expect(progress.body.data.byCategory[0]).toMatchObject({ slug: 'phishing-basics', articlesRead: 1, bestQuizScorePercent: 100 });
  });

  it('editing a quiz keeps question IDs and does not change past attempt scores', async () => {
    const before = await api().get(`${BASE}/admin/quizzes/${quizId}`).set(auth(content)).expect(200);
    const payload = { ...quizPayload(), questions: before.body.data.questions.map((q: Record<string, unknown>) => ({ ...q, imageUrl: null })) };
    payload.questions[0].text = 'Edited question text?';
    const after = await api().put(`${BASE}/admin/quizzes/${quizId}`).set(auth(content)).send(payload).expect(200);
    expect(after.body.data.questions[0].id).toBe(before.body.data.questions[0].id);
    expect(after.body.data.questions[0].text).toBe('Edited question text?');

    const list = await api().get(`${BASE}/me/quiz-attempts`).set(auth(user)).expect(200);
    expect(list.body.data.map((a: { scorePercent: number }) => a.scorePercent).sort()).toEqual([0, 100]);
  });

  it('quizzes with attempts cannot be deleted', async () => {
    await api().post(`${BASE}/admin/quizzes/${quizId}/unpublish`).set(auth(content)).expect(200);
    const res = await api().delete(`${BASE}/admin/quizzes/${quizId}`).set(auth(content)).expect(422);
    expect(res.body.error.code).toBe('QUIZ_HAS_ATTEMPTS');
  });
});
