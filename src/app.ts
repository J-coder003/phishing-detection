import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { runRetention } from './jobs/retention';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { authenticate } from './middleware/auth';
import { errorHandler, notFoundHandler, requestId } from './middleware/errors';
import { authRouter } from './modules/auth/routes';
import { configRouter } from './modules/config/routes';
import { scansRouter } from './modules/scans/routes';
import { articlesRouter, categoriesRouter } from './modules/content/routes';
import { quizzesRouter } from './modules/quizzes/routes';
import { reportsRouter } from './modules/reports/routes';
import { meRouter } from './modules/me/routes';
import { adminRouter } from './modules/admin';

export function createApp() {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as Request).requestId,
      autoLogging: { ignore: (req) => req.url === '/health' },
      serializers: {
        // Never log submitted URLs in query strings or bodies.
        req: (req) => ({ id: req.id, method: req.method, url: req.url?.split('?')[0] }),
      },
    }),
  );
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || env.CORS_ORIGINS.includes(origin)),
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'Retry-After'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  // Uploaded images
  app.use('/uploads', express.static(path.resolve(env.UPLOAD_DIR), { maxAge: '7d', index: false, dotfiles: 'deny' }));

  app.get('/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  });

  const api = express.Router();

  // Public auth endpoints skip access-token parsing: a stale token must not block login or refresh.
  const SKIP_AUTH = new Set(['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password', '/auth/verify-email']);
  api.use((req: Request, res: Response, next: NextFunction) => (SKIP_AUTH.has(req.path) ? next() : authenticate(req, res, next)));

  api.use('/auth', authRouter);
  api.use('/config', configRouter);
  api.use('/scans', scansRouter);
  api.use('/categories', categoriesRouter);
  api.use('/articles', articlesRouter);
  api.use('/quizzes', quizzesRouter);
  api.use('/reports', reportsRouter);
  api.use('/me', meRouter);
  api.use('/admin', adminRouter);

  // Daily data-retention cleanup for serverless hosts (Vercel Cron). Mounted outside the API router
  // because the cron's bearer secret is not a user access token.
  app.get('/api/v1/internal/cron/retention', async (req, res) => {
    const expected = `Bearer ${env.CRON_SECRET}`;
    const got = req.get('authorization') ?? '';
    if (!env.CRON_SECRET || got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Not allowed.', requestId: req.requestId } });
      return;
    }
    res.json({ data: await runRetention() });
  });

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
