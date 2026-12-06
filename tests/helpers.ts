import request from 'supertest';
import type { Prisma, Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/password';
import { DEFAULTS, invalidateSettings, setSetting } from '../src/lib/settings';
import { DEFAULT_RULES } from '../src/detection/defaultRules';
import { invalidateEngine } from '../src/detection/engine';
import { sentMail } from '../src/lib/mailer';

export const app = createApp();
export const api = () => request(app);
export const BASE = '/api/v1';

/** Wipe every table and restore default settings and rules. */
export async function resetDb(opts: { rules?: boolean } = {}) {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  for (const [key, value] of Object.entries(DEFAULTS)) {
    await prisma.setting.create({ data: { key, value: value as Prisma.InputJsonValue } });
  }
  // Generous rate limits so tests don't trip them unless they mean to.
  await setSetting('system', {
    ...DEFAULTS.system,
    rateLimits: { scansGuestPerMinute: 1000, scansUserPerMinute: 1000, reportsGuestPerHour: 1000, reportsUserPerHour: 1000 },
  }, null);
  if (opts.rules !== false) {
    for (const r of DEFAULT_RULES) await prisma.rule.create({ data: r });
  }
  invalidateSettings();
  invalidateEngine();
  sentMail.length = 0;
}

const PASSWORD = 'Passw0rd!';
let counter = 0;

export interface TestUser {
  id: string;
  email: string;
  role: Role;
  token: string;
  cookie: string;
  password: string;
}

/** Create a user directly in the DB and sign in through the API. */
export async function createUser(role: Role = 'USER', overrides: { email?: string; displayName?: string } = {}): Promise<TestUser> {
  counter += 1;
  const email = overrides.email ?? `${role.toLowerCase()}${counter}-${Date.now()}@test.local`;
  const user = await prisma.user.create({
    data: { email, displayName: overrides.displayName ?? `${role} ${counter}`, role, passwordHash: await hashPassword(PASSWORD), emailVerified: true },
  });
  const res = await api().post(`${BASE}/auth/login`).send({ email, password: PASSWORD }).expect(200);
  return { id: user.id, email, role, token: res.body.data.accessToken, cookie: refreshCookie(res), password: PASSWORD };
}

export function refreshCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('rt='));
  return c ? c.split(';')[0] : '';
}

export const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

/** Pull the token from the most recent email whose subject matches. */
export function tokenFromMail(subject: RegExp): string {
  const mail = [...sentMail].reverse().find((m) => subject.test(m.subject));
  if (!mail) throw new Error(`No mail matching ${subject}`);
  const m = mail.text.match(/token=([A-Za-z0-9_\-%]+)/);
  if (!m) throw new Error('No token in mail');
  return decodeURIComponent(m[1]);
}
