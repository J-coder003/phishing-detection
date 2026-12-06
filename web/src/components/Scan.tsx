import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { RISK_LABEL, REASON_LABEL, fmtDateTime } from '../lib/format';
import type { ReportReason, ScanResult } from '../lib/types';
import { ActionFeedback, Field, Modal, RiskIcon, SubmitButton } from './ui';
import { InfoIcon, LockIcon, WarnIcon } from './Icons';

/** URL input (§15 rule 9): visible label, Enter submits, loading state. */
export function ScanForm({ autoFocus }: { autoFocus?: boolean }) {
  const { config, user } = useAuth();
  const nav = useNavigate();
  const [url, setUrl] = useState('');
  const [localErr, setLocalErr] = useState<string | null>(null);
  const action = useAction(async (extra, value: string) =>
    (await api.post<{ data: ScanResult }>('/scans', { url: value, ...(extra.captchaToken ? { captchaToken: extra.captchaToken } : {}) })).data,
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = url.trim();
    if (!v) return setLocalErr('Paste a link to check.');
    if (v.length > config.maxUrlLength) return setLocalErr(`That link is too long. The limit is ${config.maxUrlLength} characters.`);
    setLocalErr(null);
    const r = await action.run(v);
    if (r) {
      // Never keep the raw input after submission (§4.1): clear it and show only submittedUrl.
      setUrl('');
      nav('/result', { state: { scan: r } });
    }
  };

  const err = localErr ?? action.fields.url ?? (action.error?.code?.startsWith('URL_') ? action.error.message : undefined);
  return (
    <form onSubmit={submit} noValidate className="stack" aria-busy={action.busy}>
      <Field label="Website link" htmlFor="scan-url" error={err}>
        <input
          id="scan-url"
          className={`input url${err ? ' invalid' : ''}`}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="Paste a link, e.g. https://example.com"
          value={url}
          autoFocus={autoFocus}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={!!err}
          aria-describedby={err ? 'scan-url-err' : 'scan-note'}
        />
      </Field>
      {action.error && !action.error.code.startsWith('URL_') && <ActionFeedback action={action} />}
      {!action.error && action.needCaptcha && <ActionFeedback action={action} />}
      <SubmitButton action={action} className="btn block">
        {action.busy ? 'Checking…' : 'Check link'}
      </SubmitButton>
      <p className="checker-note" id="scan-note">
        <LockIcon size={16} />
        <span>We never visit the link. We only analyse its text.{user ? ' Your scans are saved to your history.' : ' Signed-in scans are saved to your history.'}</span>
      </p>
    </form>
  );
}

function bannerText(scan: ScanResult) {
  if (scan.riskLevel === 'LOW') {
    // §15 rules 2 and 3 — never "safe".
    return scan.indicators.length === 0
      ? { title: 'Low risk', sub: 'Low risk. No warning signs were detected by our checks.' }
      : { title: 'Low risk', sub: 'Low risk. We found a few minor warning signs.' };
  }
  return { title: RISK_LABEL[scan.riskLevel], sub: scan.recommendations[0] ?? '' };
}

/** Scan result (design screen 2). `actions=false` for admin views. */
export function ScanResultView({ scan, actions = true, showScore }: { scan: ScanResult; actions?: boolean; showScore?: boolean }) {
  const { user } = useAuth();
  const [reporting, setReporting] = useState<null | 'report' | 'wrong'>(null);
  const [reported, setReported] = useState<string | null>(null);
  const b = bannerText(scan);

  return (
    <div className="stack lg" aria-live="polite">
      <div className={`risk-banner ${scan.riskLevel}`}>
        <RiskIcon level={scan.riskLevel} size={28} />
        <div style={{ flex: 1 }}>
          <h2>{b.title}</h2>
          <p>{b.sub}</p>
          {showScore && <p className="small">Rule set v{scan.ruleSetVersion}</p>}
        </div>
        <div className={`score-meter ${scan.riskLevel}`} aria-label={`Risk score ${scan.score} out of 100`}>
          <span className="score-num">{scan.score}</span>
          <span className="score-of">/ 100</span>
          <span className="score-label">Risk score</span>
          <span className="score-bar" aria-hidden="true">
            <span style={{ width: `${Math.max(2, scan.score)}%` }} />
          </span>
        </div>
      </div>

      <section className="stack sm">
        <h3 style={{ fontSize: 15 }}>Scanned URL (shown as text)</h3>
        {/* §15 rule 7: never a link, plain monospace text. */}
        <div className="card tight mono" style={{ fontSize: 14 }}>
          {scan.submittedUrl}
        </div>
        <p className="small muted">
          Checked {fmtDateTime(scan.createdAt)} · Real domain: <span className="mono">{scan.registrableDomain || scan.host}</span>
        </p>
      </section>

      <section className="stack sm">
        <h3 style={{ fontSize: 18 }}>{scan.indicators.length ? (scan.riskLevel === 'LOW' ? 'Minor warning signs' : 'Why this link was flagged') : 'What we checked'}</h3>
        {scan.indicators.length === 0 ? (
          <div className="indicator">
            <InfoIcon color="#1E7B34" />
            <div>
              <b>No warning signs were detected by our checks.</b>
              <span className="muted">This doesn't mean the site is safe. Scammers change tactics, so still be careful with what you share.</span>
            </div>
          </div>
        ) : (
          scan.indicators.map((i, n) => (
            <div className="indicator" key={i.code + n}>
              <RiskIcon level={i.severity} />
              <div>
                {/* §15 rule 8: plain text only. */}
                <b>{i.title}</b>
                <span className="muted">{i.explanation}</span>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="stack sm">
        <h3 style={{ fontSize: 18 }}>What you can do</h3>
        <ul className="bullets">
          {scan.recommendations.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      </section>

      <div className="alert info">
        <InfoIcon color="#1F5FD6" />
        <div>
          <b>Disclaimer:</b> {scan.disclaimer}
        </div>
      </div>

      {actions && (
        <>
          {reported && (
            <div className="alert ok" role="status">
              <InfoIcon />
              <div>{reported}</div>
            </div>
          )}
          <div className="row">
            <button className="btn danger outline" onClick={() => setReporting('report')}>
              <WarnIcon size={18} />
              Report this site
            </button>
            <button className="btn outline" onClick={() => setReporting('wrong')}>
              This looks wrong
            </button>
            <Link className="btn" to="/check">
              Check another link
            </Link>
          </div>
          {!scan.saved && !user && (
            <p className="muted">
              <Link to="/login">Sign in</Link> to save your scan history and track your progress.
            </p>
          )}
        </>
      )}

      {reporting && (
        <ReportDialog
          url={scan.normalizedUrl}
          displayUrl={scan.submittedUrl}
          scanId={scan.id}
          falsePositive={reporting === 'wrong'}
          onClose={() => setReporting(null)}
          onDone={(msg) => {
            setReporting(null);
            setReported(msg);
          }}
        />
      )}
    </div>
  );
}

const REASONS: ReportReason[] = ['PHISHING', 'SCAM', 'MALWARE', 'IMPERSONATION', 'OTHER'];

export function ReportDialog({
  url,
  displayUrl,
  scanId,
  falsePositive,
  onClose,
  onDone,
}: {
  url: string;
  displayUrl: string;
  scanId: string | null;
  falsePositive?: boolean;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [reason, setReason] = useState<ReportReason>(falsePositive ? 'FALSE_POSITIVE' : 'PHISHING');
  const [comment, setComment] = useState('');
  const action = useAction(async (extra) =>
    api.post('/reports', {
      url,
      reason,
      ...(comment.trim() ? { comment: comment.trim() } : {}),
      ...(scanId ? { scanId } : {}),
      ...(extra.captchaToken ? { captchaToken: extra.captchaToken } : {}),
    }),
  );
  return (
    <Modal title={falsePositive ? 'Tell us this looks wrong' : 'Report this site'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await action.run();
          if (ok) onDone(falsePositive ? 'Thanks. Our team will review this result.' : 'Thanks for your report. Our team reviews every report.');
        }}
      >
        <div className="card tight mono small">{displayUrl}</div>
        {falsePositive ? (
          <p className="lead">If you believe this site is legitimate but was flagged, let us know. Our security team will review the rules.</p>
        ) : (
          <fieldset className="stack sm" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label" style={{ marginBottom: 8 }}>
              What's wrong with this site?
            </legend>
            {REASONS.map((r) => (
              <label key={r} className={`option${reason === r ? ' on' : ''}`}>
                <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} />
                {REASON_LABEL[r]}
              </label>
            ))}
          </fieldset>
        )}
        <Field label="Comment (optional)" htmlFor="rep-comment" error={action.fields.comment} hint={`${comment.length}/1000`}>
          <textarea id="rep-comment" className="textarea" maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Where did you get this link?" />
        </Field>
        <ActionFeedback action={action} />
        <div className="row end">
          <button type="button" className="btn outline" onClick={onClose}>
            Cancel
          </button>
          <SubmitButton action={action}>Send report</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
