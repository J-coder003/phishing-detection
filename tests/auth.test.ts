import { beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { BASE, api, auth, createUser, refreshCookie, resetDb, tokenFromMail } from './helpers';
import { prisma } from '../src/lib/prisma';

beforeAll(() => resetDb({ rules: false }));

describe('register', () => {
  it('creates a user, returns an access token and sets an httpOnly refresh cookie', async () => {
    const res = await api()
      .post(`${BASE}/auth/register`)
      .send({ displayName: 'Ada O.', email: 'Ada@Example.com', password: 'S3cure-pass!', acceptPrivacyNotice: true })
      .expect(201);
    expect(res.body.data.user).toMatchObject({ displayName: 'Ada O.', email: 'ada@example.com', role: 'USER', emailVerified: false });
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.user.passwordHash).toBeUndefined();
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('rt='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('rejects a duplicate email (case-insensitive) with 409 EMAIL_TAKEN', async () => {
    const res = await api()
      .post(`${BASE}/auth/register`)
      .send({ displayName: 'Ada', email: 'ADA@example.com', password: 'S3cure-pass!', acceptPrivacyNotice: true })
      .expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('returns field-level validation errors', async () => {
    const res = await api().post(`${BASE}/auth/register`).send({ displayName: 'A', email: 'nope', password: 'short', acceptPrivacyNotice: false }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['displayName', 'email', 'password', 'acceptPrivacyNotice']));
    expect(res.body.error.requestId).toMatch(/^req_/);
  });

  it('verifies email with the emailed token', async () => {
    const token = tokenFromMail(/Verify/);
    await api().post(`${BASE}/auth/verify-email`).send({ token }).expect(204);
    expect((await prisma.user.findUnique({ where: { email: 'ada@example.com' } }))!.emailVerified).toBe(true);
    const again = await api().post(`${BASE}/auth/verify-email`).send({ token }).expect(400);
    expect(again.body.error.code).toBe('VERIFY_TOKEN_INVALID');
  });
});

describe('login, me, refresh, logout', () => {
  it('rejects wrong credentials with a generic message', async () => {
    const res = await api().post(`${BASE}/auth/login`).send({ email: 'ada@example.com', password: 'wrong-pass1' }).expect(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    const res2 = await api().post(`${BASE}/auth/login`).send({ email: 'nobody@example.com', password: 'wrong-pass1' }).expect(401);
    expect(res2.body.error.message).toBe(res.body.error.message);
  });

  it('logs in and returns the current user', async () => {
    const login = await api().post(`${BASE}/auth/login`).send({ email: 'ada@example.com', password: 'S3cure-pass!' }).expect(200);
    const me = await api().get(`${BASE}/auth/me`).set('Authorization', `Bearer ${login.body.data.accessToken}`).expect(200);
    expect(me.body.data.email).toBe('ada@example.com');
  });

  it('GET /auth/me without a token is 401 UNAUTHENTICATED', async () => {
    const res = await api().get(`${BASE}/auth/me`).expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('an expired token returns 401 TOKEN_EXPIRED', async () => {
    const u = await createUser();
    const expired = jwt.sign({ sub: u.id, role: 'USER', tv: 0, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_ACCESS_SECRET!);
    const res = await api().get(`${BASE}/auth/me`).set('Authorization', `Bearer ${expired}`).expect(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('a garbage token on a public route is 401 so the client can recover', async () => {
    await api().get(`${BASE}/articles`).set('Authorization', 'Bearer garbage').expect(401);
  });

  it('refresh rotates the cookie; the old cookie stops working', async () => {
    const u = await createUser();
    const r1 = await api().post(`${BASE}/auth/refresh`).set('Cookie', u.cookie).expect(200);
    expect(r1.body.data.accessToken).toBeTruthy();
    expect(r1.body.data.user.id).toBe(u.id);
    const newCookie = refreshCookie(r1);
    expect(newCookie).not.toBe(u.cookie);

    const reuse = await api().post(`${BASE}/auth/refresh`).set('Cookie', u.cookie).expect(401);
    expect(reuse.body.error.code).toBe('REFRESH_INVALID');
    await api().post(`${BASE}/auth/refresh`).set('Cookie', newCookie).expect(200);
  });

  it('refresh without a cookie is 401 REFRESH_INVALID (treat as guest)', async () => {
    const res = await api().post(`${BASE}/auth/refresh`).expect(401);
    expect(res.body.error.code).toBe('REFRESH_INVALID');
  });

  it('refresh still works when a stale access token is sent', async () => {
    const u = await createUser();
    await api().post(`${BASE}/auth/refresh`).set('Cookie', u.cookie).set('Authorization', 'Bearer stale.token.here').expect(200);
  });

  it('logout revokes the refresh token', async () => {
    const u = await createUser();
    await api().post(`${BASE}/auth/logout`).set('Cookie', u.cookie).set(auth(u)).expect(204);
    await api().post(`${BASE}/auth/refresh`).set('Cookie', u.cookie).expect(401);
  });

  it('updates the display name', async () => {
    const u = await createUser();
    const res = await api().patch(`${BASE}/auth/me`).set(auth(u)).send({ displayName: 'New Name' }).expect(200);
    expect(res.body.data.displayName).toBe('New Name');
    await api().patch(`${BASE}/auth/me`).set(auth(u)).send({ role: 'SUPER_ADMIN' }).expect(400);
  });
});

describe('passwords', () => {
  it('change-password checks the current password and signs out other sessions', async () => {
    const u = await createUser();
    const other = await api().post(`${BASE}/auth/login`).send({ email: u.email, password: u.password }).expect(200);
    const otherCookie = refreshCookie(other);

    const bad = await api().post(`${BASE}/auth/change-password`).set(auth(u)).send({ currentPassword: 'nope', newPassword: 'NewPass123' }).expect(400);
    expect(bad.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

    await api().post(`${BASE}/auth/change-password`).set(auth(u)).set('Cookie', u.cookie).send({ currentPassword: u.password, newPassword: 'NewPass123' }).expect(204);
    await api().post(`${BASE}/auth/refresh`).set('Cookie', otherCookie).expect(401);
    await api().post(`${BASE}/auth/refresh`).set('Cookie', u.cookie).expect(200);
    await api().post(`${BASE}/auth/login`).send({ email: u.email, password: 'NewPass123' }).expect(200);
  });

  it('forgot-password always returns 204 and reset works once', async () => {
    const u = await createUser();
    await api().post(`${BASE}/auth/forgot-password`).send({ email: 'unknown@example.com' }).expect(204);
    await api().post(`${BASE}/auth/forgot-password`).send({ email: u.email }).expect(204);
    const token = tokenFromMail(/Reset your password/);

    await api().post(`${BASE}/auth/reset-password`).send({ token, newPassword: 'Another1pass' }).expect(204);
    const again = await api().post(`${BASE}/auth/reset-password`).send({ token, newPassword: 'Another1pass' }).expect(400);
    expect(again.body.error.code).toBe('RESET_TOKEN_INVALID');

    // Old access token and refresh token are invalidated.
    await api().get(`${BASE}/auth/me`).set(auth(u)).expect(401);
    await api().post(`${BASE}/auth/refresh`).set('Cookie', u.cookie).expect(401);
    await api().post(`${BASE}/auth/login`).send({ email: u.email, password: 'Another1pass' }).expect(200);
  });
});

describe('suspension', () => {
  it('suspended users cannot log in or use existing tokens', async () => {
    const u = await createUser();
    await prisma.user.update({ where: { id: u.id }, data: { status: 'SUSPENDED' } });
    const res = await api().get(`${BASE}/auth/me`).set(auth(u)).expect(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
    const login = await api().post(`${BASE}/auth/login`).send({ email: u.email, password: u.password }).expect(403);
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('rate limiting', () => {
  it('limits failed logins per email+IP with Retry-After', async () => {
    const email = 'bruteforce@example.com';
    for (let i = 0; i < 5; i++) await api().post(`${BASE}/auth/login`).send({ email, password: 'x' }).expect(401);
    const res = await api().post(`${BASE}/auth/login`).send({ email, password: 'x' }).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBeDefined();
    expect(res.headers['x-ratelimit-limit']).toBe('5');
  });
});

describe('public config', () => {
  it('returns the disclaimer and max URL length', async () => {
    const res = await api().get(`${BASE}/config/public`).expect(200);
    expect(res.body.data).toMatchObject({ captchaSiteKey: null, maxUrlLength: 2048 });
    expect(res.body.data.disclaimerText).toMatch(/not a guarantee/);
  });
});
