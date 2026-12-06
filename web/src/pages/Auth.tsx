import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { can, useAuth } from '../auth/AuthContext';
import { ActionFeedback, ErrorAlert, Field, Loading, SubmitButton } from '../components/ui';
import { CheckIcon, InfoIcon } from '../components/Icons';
import { api, ApiError } from '../lib/api';
import { useAction, useDocumentTitle } from '../lib/hooks';

function AuthCard({ title, sub, children }: { title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="page-auth">
      <div className="card" style={{ padding: 32 }}>
        <h1 style={{ fontSize: 26, fontWeight: 700 }}>{title}</h1>
        {sub && <p className="lead" style={{ marginTop: 6, marginBottom: 24 }}>{sub}</p>}
        {children}
      </div>
    </div>
  );
}

/** Password rule from §2.1: ≥ 8 characters with a letter and a number. */
export function passwordProblem(p: string) {
  if (p.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Include at least one letter and one number.';
  return null;
}

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { login, user } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction(async (_x, e: string, p: string) => login(e, p));

  if (user) return <Navigate to={from || (can(user).admin ? '/admin' : '/dashboard')} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const u = await action.run(email.trim(), password);
    if (u) nav(from || (can(u).admin ? '/admin' : '/dashboard'), { replace: true });
  };

  return (
    <AuthCard title="Sign in" sub="Welcome back. Sign in to see your scan history and progress.">
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Email" htmlFor="email" error={action.fields.email}>
          <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field label="Password" htmlFor="password" error={action.fields.password}>
          <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <div className="row end" style={{ marginTop: -6 }}>
          <Link to="/forgot-password" className="small">
            Forgot your password?
          </Link>
        </div>
        <ActionFeedback action={action} />
        <SubmitButton action={action} className="btn block">
          Sign in
        </SubmitButton>
        <p className="muted" style={{ textAlign: 'center' }}>
          New here? <Link to="/register">Create an account</Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function RegisterPage() {
  useDocumentTitle('Sign up');
  const { register, user } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ displayName: '', email: '', password: '', acceptPrivacyNotice: false });
  const [local, setLocal] = useState<Record<string, string>>({});
  const action = useAction(async (x) => register({ ...f, displayName: f.displayName.trim(), email: f.email.trim(), ...(x.captchaToken ? { captchaToken: x.captchaToken } : {}) }));

  if (user && !action.busy) return <Navigate to="/dashboard" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const n = f.displayName.trim();
    if (n.length < 2 || n.length > 50) errs.displayName = 'Use 2 to 50 characters.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errs.email = 'Enter a valid email address.';
    const pp = passwordProblem(f.password);
    if (pp) errs.password = pp;
    if (!f.acceptPrivacyNotice) errs.acceptPrivacyNotice = 'You need to accept the privacy notice to create an account.';
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const u = await action.run();
    if (u) nav('/dashboard', { replace: true });
  };
  const err = (k: string) => local[k] ?? action.fields[k] ?? (k === 'email' && action.error?.code === 'EMAIL_TAKEN' ? action.error.message : undefined);

  return (
    <AuthCard title="Create your account" sub="Save your scans, track your learning and see how your awareness improves.">
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="Display name" htmlFor="displayName" error={err('displayName')}>
          <input id="displayName" className="input" autoComplete="nickname" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
        </Field>
        <Field label="Email" htmlFor="email" error={err('email')}>
          <input id="email" className="input" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Password" htmlFor="password" error={err('password')} hint="At least 8 characters, with a letter and a number.">
          <input id="password" className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        </Field>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={f.acceptPrivacyNotice} onChange={(e) => setF({ ...f, acceptPrivacyNotice: e.target.checked })} />
            <span>
              I have read and accept the{' '}
              <Link to="/privacy" target="_blank">
                privacy notice
              </Link>
              .
            </span>
          </label>
          {err('acceptPrivacyNotice') && <span className="err">{err('acceptPrivacyNotice')}</span>}
        </div>
        {action.error?.code !== 'EMAIL_TAKEN' && <ActionFeedback action={action} />}
        {action.error?.code === 'EMAIL_TAKEN' && action.needCaptcha && <ActionFeedback action={action} />}
        <SubmitButton action={action} className="btn block">
          Create account
        </SubmitButton>
        <p className="muted" style={{ textAlign: 'center' }}>
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  useDocumentTitle('Forgot password');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const action = useAction(async () => {
    await api.post('/auth/forgot-password', { email: email.trim() });
    return true;
  });
  return (
    <AuthCard title="Reset your password" sub="Enter your email and we'll send you a link to choose a new password.">
      {sent ? (
        <div className="stack">
          <div className="alert ok" role="status">
            <CheckIcon />
            <div>If an account exists for that email, we've sent a reset link. The link is valid for 1 hour.</div>
          </div>
          <Link to="/login" className="btn outline block">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form
          className="stack"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            // Always 204 (§2.8), so success shows the neutral message.
            if (await action.run()) setSent(true);
          }}
        >
          <Field label="Email" htmlFor="email" error={action.fields.email}>
            <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <ActionFeedback action={action} />
          <SubmitButton action={action} className="btn block">
            Send reset link
          </SubmitButton>
          <p className="muted" style={{ textAlign: 'center' }}>
            <Link to="/login">Back to sign in</Link>
          </p>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  useDocumentTitle('Choose a new password');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const action = useAction(async () => {
    await api.post('/auth/reset-password', { token, newPassword: pw });
    return true;
  });

  if (!token)
    return (
      <AuthCard title="Link not valid">
        <div className="stack">
          <p className="lead">This reset link is missing its token. Request a new link.</p>
          <Link className="btn" to="/forgot-password">
            Request a new link
          </Link>
        </div>
      </AuthCard>
    );

  return (
    <AuthCard title="Choose a new password" sub="After you reset it, you'll be signed out everywhere.">
      {done ? (
        <div className="stack">
          <div className="alert ok">
            <CheckIcon />
            <div>Your password has been changed. You can now sign in.</div>
          </div>
          <Link className="btn block" to="/login">
            Sign in
          </Link>
        </div>
      ) : (
        <form
          className="stack"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            const p = passwordProblem(pw) ?? (pw !== pw2 ? "The passwords don't match." : null);
            setLocal(p);
            if (p) return;
            if (await action.run()) setDone(true);
          }}
        >
          <Field label="New password" htmlFor="pw" error={local ?? action.fields.newPassword} hint="At least 8 characters, with a letter and a number.">
            <input id="pw" className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
          <Field label="Confirm new password" htmlFor="pw2">
            <input id="pw2" className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </Field>
          {action.error?.code === 'RESET_TOKEN_INVALID' || action.fields.token ? (
            <div className="alert error">
              <InfoIcon />
              <div>
                This link has expired or was already used. <Link to="/forgot-password">Request a new link</Link>.
              </div>
            </div>
          ) : (
            <ActionFeedback action={action} />
          )}
          <SubmitButton action={action} className="btn block">
            Reset password
          </SubmitButton>
        </form>
      )}
    </AuthCard>
  );
}

export function VerifyEmailPage() {
  useDocumentTitle('Verify email');
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { user, setUser } = useAuth();
  const [state, setState] = useState<'working' | 'ok' | 'bad'>('working');
  const [err, setErr] = useState<ApiError | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (!token) return setState('bad');
    api
      .post('/auth/verify-email', { token })
      .then(() => setState('ok'))
      .catch((e: ApiError) => {
        setErr(e.code === 'VERIFY_TOKEN_INVALID' || e.details?.some((d) => d.field === 'token') ? null : e);
        setState('bad');
      });
  }, [token]);

  useEffect(() => {
    if (state === 'ok' && user && !user.emailVerified) setUser({ ...user, emailVerified: true });
  }, [state, user, setUser]);

  return (
    <AuthCard title="Verify your email">
      {state === 'working' && <Loading />}
      {state === 'ok' && (
        <div className="stack">
          <div className="alert ok">
            <CheckIcon />
            <div>Your email is verified. Thank you!</div>
          </div>
          <Link className="btn block" to={user ? '/dashboard' : '/login'}>
            {user ? 'Go to dashboard' : 'Sign in'}
          </Link>
        </div>
      )}
      {state === 'bad' && (
        <div className="stack">
          {err ? (
            <ErrorAlert error={err} />
          ) : (
            <div className="alert error">
              <InfoIcon />
              <div>This verification link has expired or was already used.</div>
            </div>
          )}
          {user ? (
            <ResendButton />
          ) : (
            <p className="lead">
              <Link to="/login">Sign in</Link> to request a new verification email.
            </p>
          )}
        </div>
      )}
    </AuthCard>
  );
}

function ResendButton() {
  const [sent, setSent] = useState(false);
  const action = useAction(async () => {
    await api.post('/auth/resend-verification');
    return true;
  });
  return sent ? (
    <div className="alert ok">
      <CheckIcon />
      <div>We've sent a new verification email.</div>
    </div>
  ) : (
    <>
      <ActionFeedback action={action} />
      <button
        className="btn block"
        disabled={action.blocked}
        onClick={async () => {
          if (await action.run()) setSent(true);
        }}
      >
        Send a new link
      </button>
    </>
  );
}
