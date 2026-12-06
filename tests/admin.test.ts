import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, api, auth, createUser, resetDb, tokenFromMail, type TestUser } from './helpers';
import { prisma } from '../src/lib/prisma';
import { runRetention } from '../src/jobs/retention';

let superAdmin: TestUser;
let security: TestUser;
let content: TestUser;
let user: TestUser;

beforeAll(async () => {
  await resetDb();
  superAdmin = await createUser('SUPER_ADMIN');
  security = await createUser('SECURITY_ADMIN');
  content = await createUser('CONTENT_ADMIN');
  user = await createUser('USER');
});

describe('role-based access', () => {
  const cases: [string, string, Record<string, number>][] = [
    // [method path, label, expected status per role]
    ['GET /admin/rules', 'rules', { USER: 403, CONTENT_ADMIN: 403, SECURITY_ADMIN: 200, SUPER_ADMIN: 200 }],
    ['GET /admin/reports', 'reports', { USER: 403, CONTENT_ADMIN: 403, SECURITY_ADMIN: 200, SUPER_ADMIN: 200 }],
    ['GET /admin/scans', 'scans', { USER: 403, CONTENT_ADMIN: 403, SECURITY_ADMIN: 200, SUPER_ADMIN: 200 }],
    ['GET /admin/articles', 'articles', { USER: 403, CONTENT_ADMIN: 200, SECURITY_ADMIN: 403, SUPER_ADMIN: 200 }],
    ['GET /admin/quizzes', 'quizzes', { USER: 403, CONTENT_ADMIN: 200, SECURITY_ADMIN: 403, SUPER_ADMIN: 200 }],
    ['GET /admin/users', 'users', { USER: 403, CONTENT_ADMIN: 403, SECURITY_ADMIN: 403, SUPER_ADMIN: 200 }],
    ['GET /admin/settings', 'settings', { USER: 403, CONTENT_ADMIN: 403, SECURITY_ADMIN: 403, SUPER_ADMIN: 200 }],
    ['GET /admin/audit-logs', 'audit', { USER: 403, CONTENT_ADMIN: 403, SECURITY_ADMIN: 200, SUPER_ADMIN: 200 }],
    ['GET /admin/stats/overview', 'stats', { USER: 403, CONTENT_ADMIN: 200, SECURITY_ADMIN: 200, SUPER_ADMIN: 200 }],
  ];
  it.each(cases)('%s (%s)', async (route, _label, expected) => {
    const [, path] = route.split(' ');
    for (const u of [user, content, security, superAdmin]) {
      const res = await api().get(`${BASE}${path}`).set(auth(u));
      expect(res.status, `${u.role} → ${path}`).toBe(expected[u.role]);
    }
    expect((await api().get(`${BASE}${path}`)).status).toBe(401);
  });

  it('content admins only see the learning part of stats', async () => {
    const res = await api().get(`${BASE}/admin/stats/overview`).set(auth(content)).expect(200);
    expect(Object.keys(res.body.data).sort()).toEqual(['learning', 'range', 'users']);
    await api().get(`${BASE}/admin/stats/timeseries?metric=scans`).set(auth(content)).expect(403);
    await api().get(`${BASE}/admin/stats/timeseries?metric=quizAttempts`).set(auth(content)).expect(200);
  });
});

describe('detection rules', () => {
  let ruleId: string;

  it('lists rule types with form metadata', async () => {
    const res = await api().get(`${BASE}/admin/rules/types`).set(auth(security)).expect(200);
    expect(res.body.data).toHaveLength(17);
    const kw = res.body.data.find((t: { type: string }) => t.type === 'KEYWORD');
    expect(kw.fields.map((f: { name: string }) => f.name)).toEqual(['keywords', 'location', 'minMatches']);
  });

  it('lists seeded rules with match counts', async () => {
    const res = await api().get(`${BASE}/admin/rules`).set(auth(security)).expect(200);
    expect(res.body.meta.total).toBe(17);
    expect(res.body.data[0]).toHaveProperty('matchCount30d');
  });

  it('validates config against the rule type', async () => {
    const res = await api()
      .post(`${BASE}/admin/rules`)
      .set(auth(security))
      .send({ type: 'SUSPICIOUS_TLD', name: 'Bad', userTitle: 'x x x', userExplanation: 'y y y', severity: 'LOW', score: 10, config: { tlds: 'xyz' } })
      .expect(400);
    expect(res.body.error.details[0].field).toBe('config.tlds');
  });

  it('acceptance: creating a rule changes results; disabling it removes its effect', async () => {
    const url = 'https://totally-normal.example/some/page';
    const before = await api().post(`${BASE}/scans`).send({ url }).expect(201);
    expect(before.body.data.indicators.map((i: { code: string }) => i.code)).not.toContain('SUSPICIOUS_TLD');

    const created = await api()
      .post(`${BASE}/admin/rules`)
      .set(auth(security))
      .send({
        type: 'SUSPICIOUS_TLD',
        name: 'Test TLD',
        userTitle: 'Test ending .{tld}',
        userExplanation: 'The ending .{tld} is under test.',
        severity: 'HIGH',
        score: 70,
        config: { tlds: ['.EXAMPLE'] },
      })
      .expect(201);
    ruleId = created.body.data.id;
    expect(created.body.data.config.tlds).toEqual(['example']);

    const after = await api().post(`${BASE}/scans`).send({ url }).expect(201);
    expect(after.body.data.riskLevel).toBe('HIGH');
    expect(after.body.data.indicators[0]).toMatchObject({ title: 'Test ending .example', explanation: 'The ending .example is under test.' });
    expect(after.body.data.ruleSetVersion).toBeGreaterThan(before.body.data.ruleSetVersion);

    await api().post(`${BASE}/admin/rules/${ruleId}/disable`).set(auth(security)).expect(200);
    const disabled = await api().post(`${BASE}/scans`).send({ url }).expect(201);
    expect(disabled.body.data.riskLevel).toBe('LOW');
  });

  it('keeps version history and audits rule changes', async () => {
    await api().patch(`${BASE}/admin/rules/${ruleId}`).set(auth(security)).send({ score: 40 }).expect(200);
    const hist = await api().get(`${BASE}/admin/rules/${ruleId}/history`).set(auth(security)).expect(200);
    expect(hist.body.data.map((h: { version: number }) => h.version)).toEqual([3, 2, 1]);
    expect(hist.body.data[0].changes).toEqual({ score: [70, 40] });
    expect(hist.body.data[0].changedBy.id).toBe(security.id);

    const logs = await api().get(`${BASE}/admin/audit-logs?entityId=${ruleId}`).set(auth(security)).expect(200);
    expect(logs.body.data.map((l: { action: string }) => l.action)).toEqual(['RULE_UPDATED', 'RULE_DISABLED', 'RULE_CREATED']);
    expect(logs.body.data[0].summary).toContain('score from 70 to 40');
    expect(logs.body.data[0].actor).toMatchObject({ id: security.id, role: 'SECURITY_ADMIN' });
  });

  it('dry-run tester evaluates an unsaved rule without saving a scan', async () => {
    const count = await prisma.scan.count();
    const res = await api()
      .post(`${BASE}/admin/rules/test`)
      .set(auth(security))
      .send({
        url: 'https://draft-test.zzz/',
        rule: { type: 'SUSPICIOUS_TLD', userTitle: 'Draft', userExplanation: 'Draft .{tld}', severity: 'HIGH', score: 90, config: { tlds: ['zzz'] } },
      })
      .expect(200);
    expect(res.body.data).toMatchObject({ riskLevel: 'HIGH', id: null, saved: false });
    expect(await prisma.scan.count()).toBe(count);
  });

  it('updates scoring thresholds with validation', async () => {
    const bad = await api().put(`${BASE}/admin/scoring`).set(auth(security)).send({ mediumThreshold: 70, highThreshold: 50 }).expect(400);
    expect(bad.body.error.details[0].field).toBe('mediumThreshold');
    await api().put(`${BASE}/admin/scoring`).set(auth(security)).send({ mediumThreshold: 5, highThreshold: 90 }).expect(200);
    const scan = await api().post(`${BASE}/scans`).send({ url: 'http://example.org' }).expect(201); // NO_HTTPS = 5
    expect(scan.body.data.riskLevel).toBe('MEDIUM');
    const s = await api().get(`${BASE}/admin/scoring`).set(auth(security)).expect(200);
    expect(s.body.data).toMatchObject({ mediumThreshold: 5, highThreshold: 90, updatedBy: { id: security.id } });
    await api().put(`${BASE}/admin/scoring`).set(auth(security)).send({ mediumThreshold: 30, highThreshold: 60 }).expect(200);
  });

  it('updates recommendations used in results', async () => {
    const recs = { LOW: ['Low tip one'], MEDIUM: ['Medium tip one'], HIGH: ['High tip one'] };
    await api().put(`${BASE}/admin/recommendations`).set(auth(security)).send(recs).expect(200);
    const scan = await api().post(`${BASE}/scans`).send({ url: 'https://example.org' }).expect(201);
    expect(scan.body.data.recommendations).toEqual(['Low tip one']);
    await api().put(`${BASE}/admin/recommendations`).set(auth(security)).send({ ...recs, LOW: [] }).expect(400);
  });
});

describe('reports review and blocklist', () => {
  it('confirming a report with addToBlocklist makes that domain HIGH', async () => {
    await api().post(`${BASE}/reports`).set(auth(user)).send({ url: 'https://innocent-looking.com/login', reason: 'PHISHING' }).expect(201);
    const before = await api().post(`${BASE}/scans`).send({ url: 'https://innocent-looking.com/' }).expect(201);
    expect(before.body.data.riskLevel).toBe('LOW');

    const queue = await api().get(`${BASE}/admin/reports`).set(auth(security)).expect(200);
    const report = queue.body.data.find((r: { domain: string }) => r.domain === 'innocent-looking.com');
    expect(report).toMatchObject({ status: 'PENDING', sameDomainReportCount: 1, reporter: { id: user.id } });

    const invalid = await api().post(`${BASE}/admin/reports/${report.id}/review`).set(auth(security)).send({ decision: 'REJECTED', addToBlocklist: true }).expect(400);
    expect(invalid.body.error.details[0].field).toBe('addToBlocklist');

    const reviewed = await api()
      .post(`${BASE}/admin/reports/${report.id}/review`)
      .set(auth(security))
      .send({ decision: 'CONFIRMED', reviewNotes: 'Credential harvesting', addToBlocklist: true })
      .expect(200);
    expect(reviewed.body.data).toMatchObject({ status: 'CONFIRMED', reviewNotes: 'Credential harvesting', reviewedBy: { id: security.id } });

    const after = await api().post(`${BASE}/scans`).send({ url: 'https://www.innocent-looking.com/' }).expect(201);
    expect(after.body.data.riskLevel).toBe('HIGH');
    expect(after.body.data.indicators[0].code).toBe('DOMAIN_BLOCKLIST');

    const mine = await api().get(`${BASE}/me/reports`).set(auth(user)).expect(200);
    expect(mine.body.data[0].status).toBe('CONFIRMED');
  });

  it('manages the blocklist manually', async () => {
    const res = await api().post(`${BASE}/admin/blocklist`).set(auth(security)).send({ domain: 'https://bad-manual.xyz/path', note: 'seen in SMS' }).expect(201);
    expect(res.body.data.domain).toBe('bad-manual.xyz');
    await api().post(`${BASE}/admin/blocklist`).set(auth(security)).send({ domain: 'bad-manual.xyz' }).expect(409);
    const list = await api().get(`${BASE}/admin/blocklist`).set(auth(security)).expect(200);
    expect(list.body.data.map((b: { domain: string }) => b.domain)).toEqual(expect.arrayContaining(['bad-manual.xyz', 'innocent-looking.com']));
    await api().delete(`${BASE}/admin/blocklist/${res.body.data.id}`).set(auth(security)).expect(204);
  });

  it('lists all scans with user info and indicator filter', async () => {
    await api().post(`${BASE}/scans`).set(auth(user)).send({ url: 'https://bit.ly/x' }).expect(201);
    const res = await api().get(`${BASE}/admin/scans?indicator=URL_SHORTENER`).set(auth(security)).expect(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data[0].user).toMatchObject({ id: user.id });
    const detail = await api().get(`${BASE}/admin/scans/${res.body.data[0].id}`).set(auth(security)).expect(200);
    expect(detail.body.data.indicators.length).toBeGreaterThan(0);
  });
});

describe('user management', () => {
  it('creates an admin account and emails a set-password link', async () => {
    const res = await api().post(`${BASE}/admin/users`).set(auth(superAdmin)).send({ displayName: 'New Editor', email: 'editor@test.local', role: 'CONTENT_ADMIN' }).expect(201);
    expect(res.body.data).toMatchObject({ role: 'CONTENT_ADMIN', email: 'editor@test.local' });
    const token = tokenFromMail(/administrator account/);
    await api().post(`${BASE}/auth/login`).send({ email: 'editor@test.local', password: 'Whatever1' }).expect(401);
    await api().post(`${BASE}/auth/reset-password`).send({ token, newPassword: 'EditorPass1' }).expect(204);
    await api().post(`${BASE}/auth/login`).send({ email: 'editor@test.local', password: 'EditorPass1' }).expect(200);
  });

  it('changes a role and the change applies immediately', async () => {
    const target = await createUser('USER');
    await api().get(`${BASE}/admin/rules`).set(auth(target)).expect(403);
    await api().patch(`${BASE}/admin/users/${target.id}/role`).set(auth(superAdmin)).send({ role: 'SECURITY_ADMIN' }).expect(200);
    await api().get(`${BASE}/admin/rules`).set(auth(target)).expect(200);
  });

  it('suspending signs the user out everywhere', async () => {
    const target = await createUser('USER');
    await api().patch(`${BASE}/admin/users/${target.id}/status`).set(auth(superAdmin)).send({ status: 'SUSPENDED', reason: 'abuse' }).expect(200);
    await api().get(`${BASE}/auth/me`).set(auth(target)).expect(401);
    await api().post(`${BASE}/auth/refresh`).set('Cookie', target.cookie).expect(401);
    await api().patch(`${BASE}/admin/users/${target.id}/status`).set(auth(superAdmin)).send({ status: 'ACTIVE' }).expect(200);
    await api().post(`${BASE}/auth/login`).send({ email: target.email, password: target.password }).expect(200);
  });

  it('guards against self-modification; another super admin can be demoted', async () => {
    const self = await api().patch(`${BASE}/admin/users/${superAdmin.id}/role`).set(auth(superAdmin)).send({ role: 'USER' }).expect(422);
    expect(self.body.error.code).toBe('CANNOT_MODIFY_SELF');
    const selfSuspend = await api().patch(`${BASE}/admin/users/${superAdmin.id}/status`).set(auth(superAdmin)).send({ status: 'SUSPENDED' }).expect(422);
    expect(selfSuspend.body.error.code).toBe('CANNOT_MODIFY_SELF');

    const other = await createUser('SUPER_ADMIN');
    await api().patch(`${BASE}/admin/users/${other.id}/role`).set(auth(superAdmin)).send({ role: 'USER' }).expect(200);
    // (LAST_SUPER_ADMIN is a safety net: the acting super admin always counts as one remaining, so the API can't reach it.)
  });

  it('lists users with search and shows stats', async () => {
    const res = await api().get(`${BASE}/admin/users?q=editor`).set(auth(superAdmin)).expect(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).not.toHaveProperty('passwordHash');
    const detail = await api().get(`${BASE}/admin/users/${user.id}`).set(auth(superAdmin)).expect(200);
    expect(detail.body.data.stats.reports).toBe(1);
  });
});

describe('settings', () => {
  it('patches nested settings and validates', async () => {
    const res = await api().patch(`${BASE}/admin/settings`).set(auth(superAdmin)).send({ retention: { guestScansDays: 14 } }).expect(200);
    expect(res.body.data.retention).toMatchObject({ guestScansDays: 14, userScansDays: 365 });
    await api().patch(`${BASE}/admin/settings`).set(auth(superAdmin)).send({ retention: { guestScansDays: -1 } }).expect(400);
    await api().patch(`${BASE}/admin/settings`).set(auth(superAdmin)).send({ unknownKey: 1 }).expect(400);
  });

  it('refuses to enable CAPTCHA when keys are not configured', async () => {
    const res = await api().patch(`${BASE}/admin/settings`).set(auth(superAdmin)).send({ captchaEnabled: { scans: true } }).expect(422);
    expect(res.body.error.code).toBe('CAPTCHA_NOT_CONFIGURED');
  });

  it('a new disclaimer appears on scan results and public config', async () => {
    const text = 'Custom disclaimer: this is only an automated assessment and never a guarantee.';
    await api().patch(`${BASE}/admin/settings`).set(auth(superAdmin)).send({ disclaimerText: text }).expect(200);
    expect((await api().get(`${BASE}/config/public`)).body.data.disclaimerText).toBe(text);
    expect((await api().post(`${BASE}/scans`).send({ url: 'https://example.org' })).body.data.disclaimer).toBe(text);
  });
});

describe('statistics', () => {
  it('returns the overview for security admins', async () => {
    const res = await api().get(`${BASE}/admin/stats/overview`).set(auth(security)).expect(200);
    const d = res.body.data;
    expect(d.scans.total).toBeGreaterThan(0);
    expect(d.scans.byRisk).toHaveProperty('HIGH');
    expect(d.scans.medianResponseMs).toEqual(expect.any(Number));
    expect(d.scans.topIndicators[0]).toHaveProperty('title');
    expect(d.reports.total).toBeGreaterThan(0);
    expect(d.reports.reviewedPercent).toEqual(expect.any(Number));
  });

  it('returns a gap-free daily time series', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 6 * 86_400_000);
    const res = await api()
      .get(`${BASE}/admin/stats/timeseries?metric=scans&interval=day&from=${from.toISOString().slice(0, 10)}&to=${to.toISOString().slice(0, 10)}`)
      .set(auth(security))
      .expect(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(7);
    const total = res.body.data.reduce((s: number, p: { value: number }) => s + p.value, 0);
    expect(total).toBeGreaterThan(0);
    expect(res.body.data[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('rejects unknown metrics', async () => {
    await api().get(`${BASE}/admin/stats/timeseries?metric=passwords`).set(auth(security)).expect(400);
  });
});

describe('retention job', () => {
  it('deletes guest scans older than the retention period', async () => {
    const old = await prisma.scan.create({
      data: {
        submittedUrl: 'https://old.example/', normalizedUrl: 'https://old.example/', host: 'old.example', riskLevel: 'LOW', score: 0,
        indicators: [], indicatorCodes: [], recommendations: [], ruleSetVersion: 1, responseMs: 1,
        createdAt: new Date(Date.now() - 400 * 86_400_000),
      },
    });
    const result = await runRetention();
    expect(result.guestScans).toBeGreaterThanOrEqual(1);
    expect(await prisma.scan.findUnique({ where: { id: old.id } })).toBeNull();
  });
});
