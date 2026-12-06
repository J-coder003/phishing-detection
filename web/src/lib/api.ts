// API client for docs/API.md.
// - Access token lives in memory only (never localStorage).
// - Every request sends credentials so the httpOnly refresh cookie travels.
// - On 401 we refresh once (single in-flight refresh, other requests queue behind it) and retry.

import type { User } from './types';

// Dev talks to the local API; production builds use the same-domain /api/v1 unless overridden.
export const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || (import.meta.env.DEV ? 'http://localhost:4000/api/v1' : '/api/v1');

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: FieldError[];
  requestId?: string;
  retryAfter?: number;
  constructor(status: number, code: string, message: string, details?: FieldError[], requestId?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

let accessToken: string | null = null;
let onSessionChange: ((user: User | null) => void) | null = null;
let refreshInFlight: Promise<boolean> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}
export function hasAccessToken() {
  return accessToken !== null;
}
/** The auth provider registers this so the client can update the signed-in user after refresh or session loss. */
export function setSessionListener(fn: ((user: User | null) => void) | null) {
  onSessionChange = fn;
}

// Endpoints that ignore the Authorization header (§2), so a 401 from them is never a stale-token problem.
const NO_AUTH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password', '/auth/verify-email'];

type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Query) {
  // API_BASE may be absolute (dev) or relative like /api/v1 (same-domain production).
  const url = new URL(API_BASE + path, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function toError(res: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; details?: FieldError[]; requestId?: string } } | null = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error */
  }
  const e = body?.error;
  const retryAfter = res.headers.get('Retry-After');
  return new ApiError(
    res.status,
    e?.code ?? (res.status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_' + res.status),
    e?.message ?? (res.status >= 500 ? 'Something went wrong on our side. Please try again.' : 'The request failed.'),
    e?.details,
    e?.requestId ?? res.headers.get('X-Request-Id') ?? undefined,
    retryAfter ? Math.max(1, parseInt(retryAfter, 10) || 1) : undefined,
  );
}

async function rawFetch(method: string, path: string, opts: RequestOptions, withToken: boolean) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (withToken && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(buildUrl(path, opts.query), { method, headers, body, credentials: 'include', signal: opts.signal });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', "We couldn't reach the server. Check your connection and try again.");
  }
}

/** POST /auth/refresh. Returns true when signed in. Concurrent callers share one request. */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await rawFetch('POST', '/auth/refresh', {}, false);
        if (!res.ok) {
          accessToken = null;
          onSessionChange?.(null);
          return false;
        }
        const json = (await res.json()) as { data: { user: User; accessToken: string } };
        accessToken = json.data.accessToken;
        onSessionChange?.(json.data.user);
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshInFlight = null), 0);
      }
    })();
  }
  return refreshInFlight;
}

export async function request<T = unknown>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  // Queue behind a refresh that is already running.
  if (refreshInFlight) await refreshInFlight;
  const authed = !NO_AUTH_PATHS.includes(path);
  const sentToken = authed && accessToken !== null;
  let res = await rawFetch(method, path, opts, authed);

  if (res.status === 401 && sentToken) {
    // TOKEN_EXPIRED (or any invalid token): refresh once and retry.
    const ok = await refreshSession();
    res = await rawFetch(method, path, opts, authed && ok);
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Convenience wrappers. `get`/`post`… return the whole envelope ({ data, meta? }). */
export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>('GET', path, { query, signal }),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, { body }),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, { body }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body }),
  del: <T = void>(path: string) => request<T>('DELETE', path),
  upload: <T>(path: string, form: FormData) => request<T>('POST', path, { form }),
};

/** Map `details` to { field: message } for form inputs. */
export function fieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (err instanceof ApiError && err.details) for (const d of err.details) if (!out[d.field]) out[d.field] = d.message;
  return out;
}
