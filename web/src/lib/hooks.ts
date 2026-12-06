import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, fieldErrors } from './api';

/** Load data with an effect. `fn` receives an AbortSignal; re-runs when deps change or on reload(). */
export function useFetch<T>(fn: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError(null);
    fnRef
      .current(ctl.signal)
      .then((d) => {
        if (!ctl.signal.aborted) setData(d);
      })
      .catch((e) => {
        if (ctl.signal.aborted || (e as Error).name === 'AbortError') return;
        setError(e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', String(e)));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}

export interface ActionExtra {
  captchaToken?: string;
}

/**
 * Wrap a mutation: busy state, error + field errors, 429 countdown (Retry-After) and CAPTCHA_REQUIRED.
 * When CAPTCHA is required, `needCaptcha` turns true; render <Captcha> and store the token with setCaptchaToken,
 * then submit again — the token is passed to `fn` automatically.
 */
export function useAction<A extends unknown[], R>(fn: (extra: ActionExtra, ...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [retryIn, setRetryIn] = useState(0);
  const [needCaptcha, setNeedCaptcha] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | undefined>();
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearInterval(timer.current), []);

  const startCountdown = (secs: number) => {
    setRetryIn(secs);
    window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      setRetryIn((s) => {
        if (s <= 1) {
          window.clearInterval(timer.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  };

  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setBusy(true);
      setError(null);
      setFields({});
      try {
        const r = await fn({ captchaToken }, ...args);
        setNeedCaptcha(false);
        setCaptchaToken(undefined);
        return r;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', 'Something went wrong. Please try again.');
        if (err.code === 'CAPTCHA_REQUIRED') {
          setNeedCaptcha(true);
          setCaptchaToken(undefined);
        }
        if (err.status === 429) startCountdown(err.retryAfter ?? 60);
        setError(err);
        setFields(fieldErrors(err));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn, captchaToken],
  );

  const reset = useCallback(() => {
    setError(null);
    setFields({});
  }, []);

  return { run, busy, error, fields, retryIn, needCaptcha, captchaToken, setCaptchaToken, reset, blocked: busy || retryIn > 0 };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Action = Omit<ReturnType<typeof useAction>, 'run'> & { run: (...args: any[]) => Promise<unknown> };

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · Sentry` : 'Sentry · Think before you click';
  }, [title]);
}
