import type { NextFunction, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { MulterError } from 'multer';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

export function requestId(req: Request, res: Response, next: NextFunction) {
  req.requestId = `req_${randomBytes(6).toString('hex')}`;
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.', requestId: req.requestId } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong on our side. Please try again.';
  let details: AppError['details'];

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err instanceof SyntaxError && 'body' in err) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'The request body is not valid JSON.';
  } else if (err instanceof MulterError) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = err.code === 'LIMIT_FILE_SIZE' ? 'The file is too large (maximum 2 MB).' : 'The upload is invalid.';
    details = [{ field: 'file', message }];
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
    status = 404;
    code = 'NOT_FOUND';
    message = 'Resource not found.';
  } else if (typeof err === 'object' && err && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
    status = 413;
    code = 'VALIDATION_ERROR';
    message = 'The request body is too large.';
  }

  if (status >= 500) logger.error({ err, requestId: req.requestId, path: req.path }, 'Unhandled error');

  res.status(status).json({
    error: { code, message, ...(details ? { details } : {}), requestId: req.requestId },
  });
}
