import { afterAll } from 'vitest';
import { prisma } from '../src/lib/prisma';

if (process.env.NODE_ENV !== 'test' || !process.env.DATABASE_URL?.includes('test')) {
  throw new Error('Tests must run with .env.test (NODE_ENV=test and a *_test database). Use `npm test`.');
}

afterAll(async () => {
  await prisma.$disconnect();
});
