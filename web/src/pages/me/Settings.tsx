import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { ActionFeedback, Field, SubmitButton, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { ROLE_LABEL, fmtDate } from '../../lib/format';
import { useAction, useDocumentTitle } from '../../lib/hooks';
import type { User } from '../../lib/types';
import { passwordProblem } from '../Auth';

export default function SettingsPage() {
  useDocumentTitle('Settings');
  const { user, setUser, logout } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(user?.displayName ?? '');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [pwErr, setPwErr] = useState<string | null>(null);

  const profile = useAction(async () => (await api.patch<{ data: User }>('/auth/me', { displayName: name.trim() })).data);
  const change = useAction(async () => {
    await api.post('/auth/change-password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword });
    return true;
  });
  const resend = useAction(async () => {
    await api.post('/auth/resend-verification');
    return true;
  });

  if (!user) return null;

  return (
    <div className="stack lg" style={{ maxWidth: 720 }}>
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-sub">Manage your profile and password.</p>
      </div>

      <section className="card stack">
        <h2 style={{ fontSize: 18 }}>Account</h2>
        <dl className="kv">
          <dt>Email</dt>
          <dd>
            {user.email}{' '}
            {user.emailVerified ? (
              <span className="badge green">Verified</span>
            ) : (
              <span className="badge amber">Not verified</span>
            )}
          </dd>
          <dt>Role</dt>
          <dd>{ROLE_LABEL[user.role]}</dd>
          <dt>Member since</dt>
          <dd>{fmtDate(user.createdAt)}</dd>
        </dl>
        {!user.emailVerified && (
          <div className="row">
            <button
              className="btn outline sm"
              disabled={resend.blocked}
              onClick={async () => {
                if (await resend.run()) toast('Verification email sent.');
              }}
            >
              Resend verification email
            </button>
            <ActionFeedback action={resend} />
          </div>
        )}
      </section>

      <form
        className="card stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const n = name.trim();
          if (n.length < 2 || n.length > 50) return setNameErr('Use 2 to 50 characters.');
          setNameErr(null);
          const u = await profile.run();
          if (u) {
            setUser({ ...user, ...u });
            toast('Profile updated.');
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>Profile</h2>
        <Field label="Display name" htmlFor="dn" error={nameErr ?? profile.fields.displayName}>
          <input id="dn" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ActionFeedback action={profile} />
        <div className="row end">
          <SubmitButton action={profile}>Save changes</SubmitButton>
        </div>
      </form>

      <form
        className="card stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const p = passwordProblem(pw.newPassword) ?? (pw.newPassword !== pw.confirm ? "The new passwords don't match." : null);
          setPwErr(p);
          if (p) return;
          if (await change.run()) {
            setPw({ currentPassword: '', newPassword: '', confirm: '' });
            toast('Password changed. Other sessions have been signed out.');
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>Change password</h2>
        <p className="muted small">Changing your password signs you out on all other devices.</p>
        <Field
          label="Current password"
          htmlFor="cp"
          error={change.fields.currentPassword ?? (change.error?.code === 'INVALID_CURRENT_PASSWORD' ? change.error.message : undefined)}
        >
          <input id="cp" className="input" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
        </Field>
        <Field label="New password" htmlFor="np" error={pwErr ?? change.fields.newPassword} hint="At least 8 characters, with a letter and a number.">
          <input id="np" className="input" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
        </Field>
        <Field label="Confirm new password" htmlFor="np2">
          <input id="np2" className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
        </Field>
        {change.error?.code !== 'INVALID_CURRENT_PASSWORD' && <ActionFeedback action={change} />}
        <div className="row end">
          <SubmitButton action={change}>Change password</SubmitButton>
        </div>
      </form>

      <section className="card row between">
        <div>
          <h2 style={{ fontSize: 18 }}>Sign out</h2>
          <p className="muted small">Sign out of Sentry on this device.</p>
        </div>
        <button
          className="btn outline"
          onClick={async () => {
            await logout();
            nav('/');
          }}
        >
          Log out
        </button>
      </section>
    </div>
  );
}
