import type { Request } from 'express';
import { z } from 'zod';
import { Errors, type FieldError } from './errors';

/** Turn a ZodError into the API's field-error list. */
export function zodDetails(error: z.ZodError): FieldError[] {
  return error.issues.map((i) => ({ field: i.path.join('.') || '_', message: i.message }));
}

export function parseBody<T extends z.ZodTypeAny>(schema: T, req: Request): z.infer<T> {
  const r = schema.safeParse(req.body ?? {});
  if (!r.success) throw Errors.validation(zodDetails(r.error));
  return r.data;
}

export function parseQuery<T extends z.ZodTypeAny>(schema: T, req: Request): z.infer<T> {
  const r = schema.safeParse(req.query ?? {});
  if (!r.success) throw Errors.validation(zodDetails(r.error), 'Some query parameters are invalid.');
  return r.data;
}

export const uuidParam = z.string().uuid();

export function param(req: Request, name: string): string {
  const v = req.params[name];
  return Array.isArray(v) ? v[0] : String(v ?? '');
}

export function idParam(req: Request, name = 'id'): string {
  const v = param(req, name);
  if (!uuidParam.safeParse(v).success) throw Errors.notFound();
  return v;
}

// ── Pagination & sorting ──

export const paginationSchema = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export function pageArgs(q: { page: number; pageSize: number }) {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}

export function pageMeta(q: { page: number; pageSize: number }, total: number) {
  return { page: q.page, pageSize: q.pageSize, total, totalPages: Math.ceil(total / q.pageSize) };
}

/**
 * Build a sort param schema limited to the given fields.
 * Accepts "field" (asc) or "-field" (desc) and returns a Prisma orderBy object.
 */
export function sortSchema<F extends string>(fields: readonly F[], defaultSort: string) {
  return z
    .string()
    .default(defaultSort)
    .refine((s) => (fields as readonly string[]).includes(s.replace(/^-/, '')), {
      message: `sort must be one of: ${fields.join(', ')} (prefix with - for descending)`,
    })
    .transform((s) => {
      const desc = s.startsWith('-');
      const field = s.replace(/^-/, '') as F;
      return { [field]: desc ? 'desc' : 'asc' } as Record<F, 'asc' | 'desc'>;
    });
}

export const optionalBool = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

export const isoDate = z.coerce.date();

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}
