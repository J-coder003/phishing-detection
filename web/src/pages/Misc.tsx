import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { CheckIcon, LockIcon } from '../components/Icons';
import { ActionFeedback, Field, SubmitButton } from '../components/ui';
import { api } from '../lib/api';
import { REASON_LABEL } from '../lib/format';
import { useAction, useDocumentTitle } from '../lib/hooks';
import type { ReportReason } from '../lib/types';

const REASONS: ReportReason[] = ['PHISHING', 'SCAM', 'MALWARE', 'IMPERSONATION', 'FALSE_POSITIVE', 'OTHER'];

export function ReportPage() {
  useDocumentTitle('Report a site');
  const { user, config } = useAuth();
  const [params] = useSearchParams();
  const [url, setUrl] = useState(params.get('url') ?? '');
  const [reason, setReason] = useState<ReportReason>('PHISHING');
  const [comment, setComment] = useState('');
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const action = useAction(async (x) =>
    api.post('/reports', { url: url.trim(), reason, ...(comment.trim() ? { comment: comment.trim() } : {}), ...(x.captchaToken ? { captchaToken: x.captchaToken } : {}) }),
  );

  if (done)
    return (
      <div className="page-narrow">
        <div className="card stack" style={{ textAlign: 'center', alignItems: 'center' }}>
          <CheckIcon size={40} color="#1E7B34" style={{ margin: '0 auto' }} />
          <h1 className="page-title">Thanks for your report</h1>
          <p className="lead">Our team reviews every report. Confirmed scam sites are added to our blocklist so others get warned.</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button
              className="btn outline"
              onClick={() => {
                setDone(false);
                setUrl('');
                setComment('');
              }}
            >
              Report another site
            </button>
            {user ? (
              <Link className="btn" to="/my-reports">
                See my reports
              </Link>
            ) : (
              <Link className="btn" to="/check">
                Check a link
              </Link>
            )}
          </div>
        </div>
      </div>
    );

  const urlErr = localErr ?? action.fields.url ?? (action.error?.code?.startsWith('URL_') || action.error?.code === 'DUPLICATE_REPORT' ? action.error.message : undefined);

  return (
    <div className="page-narrow">
      <h1 className="page-title">Report a suspicious site</h1>
      <p className="page-sub">Help protect others. Our security team reviews every report.</p>
      <form
        className="card stack"
        style={{ marginTop: 24 }}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const v = url.trim();
          if (!v) return setLocalErr('Paste the link you want to report.');
          if (v.length > config.maxUrlLength) return setLocalErr(`That link is too long. The limit is ${config.maxUrlLength} characters.`);
          setLocalErr(null);
          if (await action.run()) setDone(true);
        }}
      >
        <Field label="Website link" htmlFor="rep-url" error={urlErr}>
          <input
            id="rep-url"
            className={`input url${urlErr ? ' invalid' : ''}`}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste a link, e.g. https://example.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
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
        <Field label="Comment (optional)" htmlFor="rep-c" error={action.fields.comment} hint={`${comment.length}/1000 · e.g. where you received it`}>
          <textarea id="rep-c" className="textarea" maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {!urlErr && <ActionFeedback action={action} />}
        {urlErr && action.needCaptcha && <ActionFeedback action={action} />}
        <p className="checker-note">
          <LockIcon size={16} /> We never visit the link you report. Query details are masked before storage.
        </p>
        <div className="row end">
          <SubmitButton action={action}>Send report</SubmitButton>
        </div>
      </form>
    </div>
  );
}

export function PrivacyPage() {
  useDocumentTitle('Privacy notice');
  return (
    <div className="page-narrow">
      <div className="card prose">
        <h1 className="page-title">Privacy notice</h1>
        <p className="muted">How Sentry handles your information.</p>
        <h2>What we collect</h2>
        <ul>
          <li>
            <b>Account details:</b> your display name, email address and a securely hashed password.
          </li>
          <li>
            <b>Links you check:</b> we store a privacy-filtered version of each link. Values in the query string and any password inside the link are masked before
            storage. We never visit or open the links you submit; we only analyse their text.
          </li>
          <li>
            <b>Learning activity:</b> articles you read and your quiz answers and scores, so we can show your progress.
          </li>
          <li>
            <b>Reports:</b> links you report, the reason and any comment you add.
          </li>
          <li>
            <b>Security logs:</b> limited technical data (such as a hashed IP address) used to prevent abuse and rate-limit requests.
          </li>
        </ul>
        <h2>How long we keep it</h2>
        <p>Guest scans are kept for a short period and saved scans for up to a year, unless you delete them sooner from your scan history. Retention periods are set by the platform administrators.</p>
        <h2>Your choices</h2>
        <ul>
          <li>You can delete individual scans or clear your entire scan history at any time.</li>
          <li>You can use the URL checker, articles and quizzes without an account.</li>
          <li>You can change your display name and password in Settings.</li>
        </ul>
        <h2>Important</h2>
        <p>Our results are automated assessments based on a link's structure only. They are not a guarantee that a website is safe or legitimate.</p>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <div className="page-narrow" style={{ textAlign: 'center' }}>
      <h1 className="page-title">Page not found</h1>
      <p className="lead" style={{ margin: '12px 0 24px' }}>
        The page you're looking for doesn't exist or has moved.
      </p>
      <Link className="btn" to="/">
        Go home
      </Link>
    </div>
  );
}

export function ForbiddenPage() {
  useDocumentTitle("You don't have access");
  return (
    <div className="page-narrow" style={{ textAlign: 'center' }}>
      <LockIcon size={40} color="#1F5FD6" />
      <h1 className="page-title" style={{ marginTop: 12 }}>
        You don't have access
      </h1>
      <p className="lead" style={{ margin: '12px 0 24px' }}>
        Your account doesn't have permission to view this page. If you think this is a mistake, contact an administrator.
      </p>
      <Link className="btn" to="/">
        Go home
      </Link>
    </div>
  );
}
