import { beforeAll, describe, expect, it } from 'vitest';
import { BASE, api, auth, createUser, resetDb, type TestUser } from './helpers';
import { prisma } from '../src/lib/prisma';
import { setSetting, DEFAULTS, invalidateSettings } from '../src/lib/settings';

let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  await resetDb();
  alice = await createUser();
  bob = await createUser();
});

describe('POST /scans', () => {
  it('assesses a URL for a guest without saving it to any history', async () => {
    const res = await api().post(`${BASE}/scans`).send({ url: 'http://paypa1-secure-login.com.verify-account.xyz/signin?session=abc123' }).expect(201);
    const d = res.body.data;
    expect(d.riskLevel).toBe('HIGH');
    expect(d.saved).toBe(false);
    expect(d.submittedUrl).toBe('http://paypa1-secure-login.com.verify-account.xyz/signin?session=***');
    expect(d.normalizedUrl).toBe('http://paypa1-secure-login.com.verify-account.xyz/signin');
    expect(d.registrableDomain).toBe('verify-account.xyz');
    expect(d.disclaimer).toMatch(/not a guarantee/);
    expect(d.recommendations.length).toBeGreaterThan(0);
    expect(d.indicators[0]).toEqual(
      expect.objectContaining({ code: expect.any(String), title: expect.any(String), explanation: expect.any(String), severity: expect.any(String), score: expect.any(Number) }),
    );
    // The raw secret must not be stored anywhere.
    const row = await prisma.scan.findUnique({ where: { id: d.id } });
    expect(JSON.stringify(row)).not.toContain('abc123');
  });

  it('a clean URL returns LOW with an empty indicator list, never "safe"', async () => {
    const res = await api().post(`${BASE}/scans`).send({ url: 'https://example.org/about' }).expect(201);
    expect(res.body.data.riskLevel).toBe('LOW');
    expect(res.body.data.indicators).toEqual([]);
    expect(JSON.stringify(res.body.data).toLowerCase()).not.toMatch(/"safe"|verified|guaranteed safe/);
  });

  it.each([
    [{}, 'URL_REQUIRED'],
    [{ url: '' }, 'URL_REQUIRED'],
    [{ url: 'javascript:alert(1)' }, 'URL_UNSUPPORTED_SCHEME'],
    [{ url: 'http://' }, 'URL_NO_HOST'],
    [{ url: 'not a url' }, 'URL_INVALID'],
    [{ url: `https://a.com/${'x'.repeat(3000)}` }, 'URL_TOO_LONG'],
  ])('rejects %j with 400 %s and a field error on "url"', async (body, code) => {
    const res = await api().post(`${BASE}/scans`).send(body).expect(400);
    expect(res.body.error.code).toBe(code);
    expect(res.body.error.details[0].field).toBe('url');
  });

  it('malformed JSON is rejected safely', async () => {
    const res = await api().post(`${BASE}/scans`).set('content-type', 'application/json').send('{"url": ').expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('counts rejected submissions for the success-rate metric', async () => {
    expect(await prisma.scanRejection.count()).toBeGreaterThan(0);
  });
});

describe('scan history', () => {
  let aliceScanId: string;

  it('signed-in scans are saved to history', async () => {
    const res = await api().post(`${BASE}/scans`).set(auth(alice)).send({ url: 'bit.ly/abc' }).expect(201);
    expect(res.body.data.saved).toBe(true);
    aliceScanId = res.body.data.id;
    await api().post(`${BASE}/scans`).set(auth(alice)).send({ url: 'http://192.168.1.1/login' }).expect(201);
  });

  it('lists only my scans, with filters and pagination meta', async () => {
    const res = await api().get(`${BASE}/scans`).set(auth(alice)).expect(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toEqual({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
    expect(res.body.data[0]).toHaveProperty('indicatorCount');

    const filtered = await api().get(`${BASE}/scans?q=bit.ly`).set(auth(alice)).expect(200);
    expect(filtered.body.data).toHaveLength(1);

    const bobs = await api().get(`${BASE}/scans`).set(auth(bob)).expect(200);
    expect(bobs.body.data).toHaveLength(0);
  });

  it('rejects invalid sort and pageSize', async () => {
    await api().get(`${BASE}/scans?sort=password`).set(auth(alice)).expect(400);
    await api().get(`${BASE}/scans?pageSize=1000`).set(auth(alice)).expect(400);
  });

  it("another user's scan is 404, not 403", async () => {
    await api().get(`${BASE}/scans/${aliceScanId}`).set(auth(bob)).expect(404);
    await api().delete(`${BASE}/scans/${aliceScanId}`).set(auth(bob)).expect(404);
    const mine = await api().get(`${BASE}/scans/${aliceScanId}`).set(auth(alice)).expect(200);
    expect(mine.body.data.id).toBe(aliceScanId);
  });

  it('guests cannot list history', async () => {
    await api().get(`${BASE}/scans`).expect(401);
  });

  it('deletes one scan and clears all', async () => {
    await api().delete(`${BASE}/scans/${aliceScanId}`).set(auth(alice)).expect(204);
    expect((await api().get(`${BASE}/scans`).set(auth(alice))).body.data).toHaveLength(1);
    await api().delete(`${BASE}/scans`).set(auth(alice)).expect(204);
    expect((await api().get(`${BASE}/scans`).set(auth(alice))).body.data).toHaveLength(0);
  });

  it('non-UUID ids are 404', async () => {
    await api().get(`${BASE}/scans/not-a-uuid`).set(auth(alice)).expect(404);
  });
});

describe('reports', () => {
  it('guests and users can report; duplicates within 24h are 409', async () => {
    const scan = await api().post(`${BASE}/scans`).send({ url: 'https://evil-report.xyz/login?x=1' }).expect(201);
    const res = await api()
      .post(`${BASE}/reports`)
      .send({ url: 'https://evil-report.xyz/login?x=1', reason: 'PHISHING', comment: 'Got it by SMS', scanId: scan.body.data.id })
      .expect(201);
    expect(res.body.data.status).toBe('PENDING');
    const dup = await api().post(`${BASE}/reports`).send({ url: 'https://www.evil-report.xyz/', reason: 'SCAM' }).expect(409);
    expect(dup.body.error.code).toBe('DUPLICATE_REPORT');

    await api().post(`${BASE}/reports`).set(auth(alice)).send({ url: 'https://evil-report.xyz/', reason: 'FALSE_POSITIVE' }).expect(201);
    const mine = await api().get(`${BASE}/me/reports`).set(auth(alice)).expect(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0]).not.toHaveProperty('reviewNotes');
    expect(mine.body.data[0].url).toBe('https://evil-report.xyz/');
  });

  it('validates reason and URL', async () => {
    const res = await api().post(`${BASE}/reports`).send({ url: 'https://x.com', reason: 'BAD' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const res2 = await api().post(`${BASE}/reports`).send({ url: 'javascript:x', reason: 'SCAM' }).expect(400);
    expect(res2.body.error.code).toBe('URL_UNSUPPORTED_SCHEME');
  });
});

describe('rate limiting on scans', () => {
  it('returns 429 with headers once the guest limit is reached', async () => {
    await setSetting('system', { ...DEFAULTS.system, rateLimits: { ...DEFAULTS.system.rateLimits, scansGuestPerMinute: 2 } }, null);
    invalidateSettings();
    // Earlier tests in this file already used up guest scans in this window.
    let res = await api().post(`${BASE}/scans`).send({ url: 'https://example.com' });
    for (let i = 0; i < 3 && res.status !== 429; i++) res = await api().post(`${BASE}/scans`).send({ url: 'https://example.com' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBeDefined();
    expect(res.headers['x-ratelimit-limit']).toBe('2');
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    // Signed-in users have their own bucket.
    await api().post(`${BASE}/scans`).set(auth(bob)).send({ url: 'https://example.com' }).expect(201);
  });
});
