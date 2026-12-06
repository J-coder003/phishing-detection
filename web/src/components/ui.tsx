import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import type { Action } from '../lib/hooks';
import type { ContentStatus, Meta, ReportStatus, RiskLevel, Severity } from '../lib/types';
import { REPORT_STATUS_LABEL, RISK_SHORT, STATUS_LABEL } from '../lib/format';
import { Captcha } from './Captcha';
import { CircleAlertIcon, InfoIcon, ShieldIcon, WarnIcon } from './Icons';

export function Logo({ light, admin, to = '/' }: { light?: boolean; admin?: boolean; to?: string }) {
  return (
    <Link to={to} className={`logo${light ? ' light' : ''}`} aria-label="Sentry home">
      <ShieldIcon size={26} color={light ? '#1F5FD6' : '#6FA0FF'} />
      <span>SENTRY</span>
      {admin && <small>Admin</small>}
    </Link>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}

export function Loading() {
  return (
    <div className="loading-block">
      <Spinner />
    </div>
  );
}

export function ErrorAlert({ error, onRetry }: { error: ApiError | Error | null | undefined; onRetry?: () => void }) {
  if (!error) return null;
  const e = error as ApiError;
  return (
    <div className="alert error" role="alert">
      <CircleAlertIcon />
      <div style={{ flex: 1 }}>
        <div>{e.message}</div>
        {e.requestId && <div className="req">Reference: {e.requestId}</div>}
      </div>
      {onRetry && (
        <button className="btn sm outline" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Generic form feedback for useAction: error, 429 countdown and CAPTCHA widget. Field errors are shown by <Field>. */
export function ActionFeedback({ action }: { action: Action }) {
  const { error, retryIn, needCaptcha, setCaptchaToken } = action;
  const showError = error && error.status !== 429 && error.code !== 'CAPTCHA_REQUIRED';
  return (
    <>
      {retryIn > 0 && (
        <div className="alert warn" role="status" aria-live="polite">
          <WarnIcon />
          <div>Too many attempts. Please wait {fmtWait(retryIn)} and try again.</div>
        </div>
      )}
      {showError && <ErrorAlert error={error} />}
      {needCaptcha && <Captcha onToken={setCaptchaToken} />}
    </>
  );
}

function fmtWait(secs: number) {
  if (secs <= 90) return `${secs} second${secs === 1 ? '' : 's'}`;
  const m = Math.ceil(secs / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && (
        <span className="err" id={htmlFor ? `${htmlFor}-err` : undefined} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function SubmitButton({ action, children, className = 'btn', ...rest }: { action: Action; children: ReactNode; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="submit" className={className} disabled={action.blocked || (action.needCaptcha && !action.captchaToken)} {...rest}>
      {action.busy && <Spinner label="Working" />}
      {action.retryIn > 0 ? `Wait ${action.retryIn > 90 ? fmtWait(action.retryIn) : action.retryIn + 's'}` : children}
    </button>
  );
}

export function Pagination({ meta, onPage }: { meta: Meta | undefined; onPage: (p: number) => void }) {
  if (!meta || meta.totalPages <= 1) {
    return meta && meta.total > 0 ? <p className="small muted" style={{ marginTop: 12 }}>{meta.total} item{meta.total === 1 ? '' : 's'}</p> : null;
  }
  return (
    <nav className="pager" aria-label="Pagination">
      <span className="small muted">
        Page {meta.page} of {meta.totalPages} · {meta.total} items
      </span>
      <div className="row">
        <button className="btn sm outline" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
          Previous
        </button>
        <button className="btn sm outline" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>
          Next
        </button>
      </div>
    </nav>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <div>{children}</div>}
    </div>
  );
}

/** Risk is always shown with an icon + text, never colour alone (§13). */
export function RiskLabel({ level, long }: { level: RiskLevel; long?: boolean }) {
  return (
    <span className={`risk ${level}`}>
      <RiskIcon level={level} size={16} />
      {long ? { LOW: 'Low risk', MEDIUM: 'Medium risk', HIGH: 'High risk' }[level] : RISK_SHORT[level]}
    </span>
  );
}
export function RiskIcon({ level, size = 20 }: { level: Severity; size?: number }) {
  const color = level === 'HIGH' ? '#B3261E' : level === 'MEDIUM' ? '#9A5B00' : '#1E7B34';
  return level === 'LOW' ? <InfoIcon size={size} color={color} /> : <WarnIcon size={size} color={color} />;
}

export function StatusBadge({ status }: { status: ContentStatus }) {
  const cls = status === 'PUBLISHED' ? 'green' : status === 'DRAFT' ? 'grey' : 'amber';
  return <span className={`badge ${cls}`}>{STATUS_LABEL[status]}</span>;
}
export function ReportStatusBadge({ status }: { status: ReportStatus }) {
  const cls = { PENDING: 'blue', NEEDS_INFO: 'amber', CONFIRMED: 'red', REJECTED: 'grey' }[status];
  return <span className={`badge ${cls}`}>{REPORT_STATUS_LABEL[status]}</span>;
}
export function SeverityBadge({ s }: { s: Severity }) {
  const cls = s === 'HIGH' ? 'red' : s === 'MEDIUM' ? 'amber' : 'green';
  return <span className={`badge ${cls}`}>{RISK_SHORT[s]}</span>;
}

export function Stat({ k, v, sub, red }: { k: string; v: ReactNode; sub?: ReactNode; red?: boolean }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className={`v${red ? ' red' : ''}`}>{v}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function ProgressBar({ value, max = 100, label, green }: { value: number; max?: number; label: string; green?: boolean }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className={`progress${green ? ' green' : ''}`} role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{title}</h2>
        <div style={{ marginTop: 16 }}>{children}</div>
      </div>
    </div>
  );
}

export function Confirm({
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<unknown> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        <div className="lead">{message}</div>
        <ErrorAlert error={err} />
        <div className="row end">
          <button className="btn outline" onClick={onClose}>
            Cancel
          </button>
          <button
            className={`btn${danger ? ' danger' : ''}`}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await onConfirm();
                onClose();
              } catch (e) {
                setErr(e as ApiError);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Spinner />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ── Toasts ── */
interface ToastItem {
  id: number;
  text: string;
  error?: boolean;
}
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, error?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, error }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.error ? ' error' : ''}`}>
            <span>{t.text}</span>
            <button aria-label="Dismiss" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}>
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
/** Toast text for an API error, including the requestId for support. */
export function errText(e: unknown) {
  const err = e as ApiError;
  return err?.requestId ? `${err.message} (ref ${err.requestId})` : err?.message || 'Something went wrong.';
}

/** Editable list of strings shown as chips (rule config stringList, recommendations, etc.). */
export function TagInput({ value, onChange, placeholder, id, numeric }: { value: (string | number)[]; onChange: (v: (string | number)[]) => void; placeholder?: string; id?: string; numeric?: boolean }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const parts = draft
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    const vals = numeric ? parts.map(Number).filter((n) => !Number.isNaN(n)) : parts;
    onChange([...value, ...vals.filter((v) => !value.includes(v))]);
    setDraft('');
  };
  return (
    <div className="stack sm">
      {value.length > 0 && (
        <div className="tag-list">
          {value.map((v) => (
            <span className="tag" key={String(v)}>
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input
          id={id}
          className="input"
          value={draft}
          inputMode={numeric ? 'numeric' : undefined}
          placeholder={placeholder ?? 'Type and press Enter (comma-separate several)'}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn outline" onClick={add}>
          Add
        </button>
      </div>
    </div>
  );
}
