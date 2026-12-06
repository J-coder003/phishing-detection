import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { ArrowLeftIcon } from '../../components/Icons';
import { ActionFeedback, Confirm, Empty, ErrorAlert, Field, Loading, Modal, Pagination, Stat, SubmitButton, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { ROLE_LABEL, fmtDateTime } from '../../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../../lib/hooks';
import type { AdminUser, AuditEntry, Paged, Role, SystemSettings, UserStatus } from '../../lib/types';
import { AdminHeader, SearchBox, Select, useListParams } from './common';

const ROLES: Role[] = ['USER', 'CONTENT_ADMIN', 'SECURITY_ADMIN', 'SUPER_ADMIN'];

/* ═════════ Users ═════════ */

export function UsersPage() {
  useDocumentTitle('Users');
  const nav = useNavigate();
  const toast = useToast();
  const lp = useListParams();
  const q = lp.get('q');
  const role = lp.get('role');
  const status = lp.get('status');
  const list = useFetch((s) => api.get<Paged<AdminUser>>('/admin/users', { q, role, status, page: lp.page }, s), [q, role, status, lp.page]);
  const [creating, setCreating] = useState(false);
  return (
    <div className="stack lg">
      <AdminHeader title="Users" sub="Manage accounts, roles and access.">
        <button className="btn" onClick={() => setCreating(true)}>
          Add admin
        </button>
      </AdminHeader>
      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} placeholder="Name or email" />
          <Select id="u-role" label="Role" value={role} onChange={(v) => lp.set('role', v)} options={[['', 'All roles'], ...ROLES.map((r) => [r, ROLE_LABEL[r]] as [string, string])]} />
          <Select id="u-st" label="Status" value={status} onChange={(v) => lp.set('status', v)} options={[['', 'All'], ['ACTIVE', 'Active'], ['SUSPENDED', 'Suspended']]} />
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No users found" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Last sign-in</th>
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((u) => (
                    <tr key={u.id} className="clickable" onClick={() => nav(`/admin/users/${u.id}`)}>
                      <td>
                        <b>{u.displayName}</b>
                        <div className="small muted">
                          {u.email} {!u.emailVerified && <span className="badge amber">Unverified</span>}
                        </div>
                      </td>
                      <td>{u.role === 'USER' ? ROLE_LABEL[u.role] : <span className="badge navy">{ROLE_LABEL[u.role]}</span>}</td>
                      <td>{u.status === 'ACTIVE' ? <span className="badge green">Active</span> : <span className="badge red">Suspended</span>}</td>
                      <td className="muted">{fmtDateTime(u.lastLoginAt)}</td>
                      <td className="muted">{fmtDateTime(u.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={lp.setPage} />
          </>
        )}
      </div>
      {creating && (
        <CreateAdmin
          onClose={() => setCreating(false)}
          onDone={(u) => {
            setCreating(false);
            toast(`${u.displayName} added. We've emailed them a link to set their password.`);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function CreateAdmin({ onClose, onDone }: { onClose: () => void; onDone: (u: AdminUser) => void }) {
  const [f, setF] = useState({ displayName: '', email: '', role: 'CONTENT_ADMIN' as Role });
  const save = useAction(async () => (await api.post<{ data: AdminUser }>('/admin/users', { ...f, displayName: f.displayName.trim(), email: f.email.trim() })).data);
  return (
    <Modal title="Add an admin account" onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const u = await save.run();
          if (u) onDone(u);
        }}
      >
        <p className="muted small">The new admin receives an email with a link to set their password.</p>
        <Field label="Display name" htmlFor="na-name" error={save.fields.displayName}>
          <input id="na-name" className="input" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
        </Field>
        <Field label="Email" htmlFor="na-email" error={save.fields.email ?? (save.error?.code === 'EMAIL_TAKEN' ? save.error.message : undefined)}>
          <input id="na-email" className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Role" htmlFor="na-role" error={save.fields.role}>
          <select id="na-role" className="select" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {ROLES.filter((r) => r !== 'USER').map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        {save.error?.code !== 'EMAIL_TAKEN' && <ActionFeedback action={save} />}
        <div className="row end">
          <button type="button" className="btn outline" onClick={onClose}>
            Cancel
          </button>
          <SubmitButton action={save}>Create account</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

export function UserDetailPage() {
  const { id = '' } = useParams();
  useDocumentTitle('User');
  const { user: me } = useAuth();
  const toast = useToast();
  const u = useFetch((s) => api.get<{ data: AdminUser }>(`/admin/users/${id}`, undefined, s), [id]);
  const [role, setRole] = useState<Role>('USER');
  const [statusDlg, setStatusDlg] = useState<UserStatus | null>(null);
  const [reason, setReason] = useState('');
  const [resetDlg, setResetDlg] = useState(false);
  useEffect(() => {
    if (u.data) setRole(u.data.data.role);
  }, [u.data]);

  const saveRole = useAction(async () => (await api.patch<{ data: AdminUser }>(`/admin/users/${id}/role`, { role })).data);
  const saveStatus = useAction(async (_x, s: UserStatus) => (await api.patch<{ data: AdminUser }>(`/admin/users/${id}/status`, { status: s, ...(reason.trim() ? { reason: reason.trim() } : {}) })).data);

  if (u.error) return <ErrorAlert error={u.error} onRetry={u.reload} />;
  if (!u.data) return <Loading />;
  const d = u.data.data;
  const self = me?.id === d.id;

  return (
    <div className="stack lg" style={{ maxWidth: 880 }}>
      <Link to="/admin/users" className="btn ghost" style={{ marginLeft: -14, alignSelf: 'flex-start' }}>
        <ArrowLeftIcon size={18} /> All users
      </Link>
      <AdminHeader title={d.displayName} sub={d.email}>
        {d.status === 'ACTIVE' ? <span className="badge green">Active</span> : <span className="badge red">Suspended</span>}
      </AdminHeader>
      {d.stats && (
        <div className="grid-4">
          <Stat k="Scans" v={d.stats.scans} />
          <Stat k="Quiz attempts" v={d.stats.quizAttempts} />
          <Stat k="Reports" v={d.stats.reports} />
          <Stat k="Email" v={d.emailVerified ? 'Verified' : 'Unverified'} />
        </div>
      )}
      <section className="card">
        <dl className="kv">
          <dt>Joined</dt>
          <dd>{fmtDateTime(d.createdAt)}</dd>
          <dt>Last sign-in</dt>
          <dd>{fmtDateTime(d.lastLoginAt)}</dd>
        </dl>
      </section>

      {self && (
        <div className="alert info">
          <span>This is your own account. You can't change your own role or status.</span>
        </div>
      )}

      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await saveRole.run();
          if (r) {
            toast('Role updated.');
            u.reload();
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>Role</h2>
        <Field label="Role" htmlFor="ud-role">
          <select id="ud-role" className="select" value={role} disabled={self} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <ActionFeedback action={saveRole} />
        <div className="row end">
          <SubmitButton action={saveRole} disabled={self || role === d.role || saveRole.blocked}>
            Save role
          </SubmitButton>
        </div>
      </form>

      <section className="card stack">
        <h2 style={{ fontSize: 18 }}>Access</h2>
        <ActionFeedback action={saveStatus} />
        <div className="row">
          {d.status === 'ACTIVE' ? (
            <button className="btn danger outline" disabled={self} onClick={() => setStatusDlg('SUSPENDED')}>
              Suspend account
            </button>
          ) : (
            <button className="btn" disabled={self} onClick={() => setStatusDlg('ACTIVE')}>
              Reactivate account
            </button>
          )}
          <button className="btn outline" onClick={() => setResetDlg(true)}>
            Send password reset email
          </button>
        </div>
      </section>

      {statusDlg && (
        <Modal title={statusDlg === 'SUSPENDED' ? `Suspend ${d.displayName}?` : `Reactivate ${d.displayName}?`} onClose={() => setStatusDlg(null)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await saveStatus.run(statusDlg);
              setStatusDlg(null);
              if (r) {
                toast(statusDlg === 'SUSPENDED' ? 'Account suspended and signed out everywhere.' : 'Account reactivated.');
                setReason('');
                u.reload();
              }
            }}
          >
            <p className="lead">{statusDlg === 'SUSPENDED' ? 'Suspending signs this user out everywhere and blocks sign-in.' : 'The user will be able to sign in again.'}</p>
            <Field label="Reason (for the audit log)" htmlFor="sd-reason">
              <input id="sd-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div className="row end">
              <button type="button" className="btn outline" onClick={() => setStatusDlg(null)}>
                Cancel
              </button>
              <SubmitButton action={saveStatus} className={`btn${statusDlg === 'SUSPENDED' ? ' danger' : ''}`}>
                {statusDlg === 'SUSPENDED' ? 'Suspend' : 'Reactivate'}
              </SubmitButton>
            </div>
          </form>
        </Modal>
      )}
      {resetDlg && (
        <Confirm
          title="Send a password reset email?"
          message={`${d.email} will receive a link to choose a new password.`}
          confirmLabel="Send email"
          onClose={() => setResetDlg(false)}
          onConfirm={async () => {
            await api.post(`/admin/users/${id}/reset-password`);
            toast('Password reset email sent.');
          }}
        />
      )}
    </div>
  );
}

/* ═════════ System settings ═════════ */

export function SystemSettingsPage() {
  useDocumentTitle('System settings');
  const toast = useToast();
  const q = useFetch((s) => api.get<{ data: SystemSettings }>('/admin/settings', undefined, s), []);
  const [f, setF] = useState<SystemSettings | null>(null);
  useEffect(() => {
    if (q.data) setF(q.data.data);
  }, [q.data]);
  const save = useAction(async () => {
    const { disclaimerText, captchaEnabled, rateLimits, retention, maxUrlLength } = f!;
    return (await api.patch<{ data: SystemSettings }>('/admin/settings', { disclaimerText, captchaEnabled, rateLimits, retention, maxUrlLength })).data;
  });

  if (q.error) return <ErrorAlert error={q.error} onRetry={q.reload} />;
  if (!f) return <Loading />;
  const num = (group: 'rateLimits' | 'retention', key: string, label: string, hint?: string) => (
    <Field label={label} htmlFor={`${group}-${key}`} error={save.fields[`${group}.${key}`]} hint={hint}>
      <input
        id={`${group}-${key}`}
        className="input"
        type="number"
        min={1}
        value={(f[group] as Record<string, number>)[key]}
        onChange={(e) => setF({ ...f, [group]: { ...f[group], [key]: Number(e.target.value) } })}
      />
    </Field>
  );

  return (
    <form
      className="stack lg"
      style={{ maxWidth: 900 }}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await save.run();
        if (r) {
          setF(r);
          toast('Settings saved.');
        }
      }}
    >
      <AdminHeader title="System settings" sub={f.updatedAt ? `Last changed ${fmtDateTime(f.updatedAt)} by ${f.updatedBy?.displayName ?? 'system'}` : undefined} />

      <section className="card stack">
        <h2 style={{ fontSize: 18 }}>Result disclaimer</h2>
        <Field label="Disclaimer shown on every scan result" htmlFor="disc" error={save.fields.disclaimerText}>
          <textarea id="disc" className="textarea" value={f.disclaimerText} onChange={(e) => setF({ ...f, disclaimerText: e.target.value })} />
        </Field>
        <Field label="Maximum URL length" htmlFor="maxlen" error={save.fields.maxUrlLength}>
          <input id="maxlen" className="input" type="number" min={100} value={f.maxUrlLength} onChange={(e) => setF({ ...f, maxUrlLength: Number(e.target.value) })} />
        </Field>
      </section>

      <section className="card stack">
        <h2 style={{ fontSize: 18 }}>CAPTCHA</h2>
        {!f.captchaAvailable && (
          <div className="alert warn">
            <span>CAPTCHA keys aren't configured on the server, so these can't be turned on.</span>
          </div>
        )}
        {(['scans', 'reports', 'register'] as const).map((k) => (
          <label className="check" key={k}>
            <input
              type="checkbox"
              disabled={!f.captchaAvailable}
              checked={f.captchaEnabled[k]}
              onChange={(e) => setF({ ...f, captchaEnabled: { ...f.captchaEnabled, [k]: e.target.checked } })}
            />
            <span>Require CAPTCHA for {k === 'scans' ? 'URL checks' : k === 'reports' ? 'site reports' : 'sign-ups'}</span>
          </label>
        ))}
      </section>

      <section className="card stack">
        <h2 style={{ fontSize: 18 }}>Rate limits</h2>
        <div className="grid-2">
          {num('rateLimits', 'scansGuestPerMinute', 'URL checks per minute (guest, per IP)')}
          {num('rateLimits', 'scansUserPerMinute', 'URL checks per minute (signed in)')}
          {num('rateLimits', 'reportsGuestPerHour', 'Reports per hour (guest, per IP)')}
          {num('rateLimits', 'reportsUserPerHour', 'Reports per hour (signed in)')}
        </div>
      </section>

      <section className="card stack">
        <h2 style={{ fontSize: 18 }}>Data retention (days)</h2>
        <div className="grid-2">
          {num('retention', 'guestScansDays', 'Guest scans')}
          {num('retention', 'userScansDays', 'Signed-in user scans')}
          {num('retention', 'auditLogDays', 'Audit log')}
        </div>
      </section>

      <ActionFeedback action={save} />
      <div className="row end">
        <SubmitButton action={save}>Save settings</SubmitButton>
      </div>
    </form>
  );
}

/* ═════════ Audit log ═════════ */

const ENTITY_TYPES = ['USER', 'ARTICLE', 'QUIZ', 'CATEGORY', 'RULE', 'SCORING', 'RECOMMENDATIONS', 'REPORT', 'BLOCKLIST', 'SETTINGS', 'UPLOAD'];
const ACTIONS = [
  'USER_CREATED', 'USER_ROLE_CHANGED', 'USER_SUSPENDED', 'USER_REACTIVATED', 'USER_PASSWORD_RESET_SENT',
  'ARTICLE_CREATED', 'ARTICLE_UPDATED', 'ARTICLE_PUBLISHED', 'ARTICLE_UNPUBLISHED', 'ARTICLE_ARCHIVED', 'ARTICLE_DELETED',
  'QUIZ_CREATED', 'QUIZ_UPDATED', 'QUIZ_PUBLISHED', 'QUIZ_UNPUBLISHED', 'QUIZ_ARCHIVED', 'QUIZ_DELETED',
  'CATEGORY_CREATED', 'CATEGORY_UPDATED', 'CATEGORY_DELETED',
  'RULE_CREATED', 'RULE_UPDATED', 'RULE_ENABLED', 'RULE_DISABLED', 'RULE_DELETED',
  'SCORING_UPDATED', 'RECOMMENDATIONS_UPDATED', 'REPORT_REVIEWED', 'BLOCKLIST_ADDED', 'BLOCKLIST_REMOVED', 'SETTINGS_UPDATED', 'UPLOAD_CREATED',
];

export function AuditLogPage() {
  useDocumentTitle('Audit log');
  const lp = useListParams();
  const action = lp.get('action');
  const entityType = lp.get('entityType');
  const from = lp.get('from');
  const to = lp.get('to');
  const actorId = lp.get('actorId');
  const list = useFetch(
    (s) => api.get<Paged<AuditEntry>>('/admin/audit-logs', { action, entityType, from, to, actorId, page: lp.page, pageSize: 25 }, s),
    [action, entityType, from, to, actorId, lp.page],
  );
  const [open, setOpen] = useState<AuditEntry | null>(null);
  return (
    <div className="stack lg">
      <AdminHeader title="Audit log" sub="Every admin change, with who made it and when. Read-only." />
      <div className="card">
        <div className="filters">
          <Select id="al-a" label="Action" value={action} onChange={(v) => lp.set('action', v)} options={[['', 'All actions'], ...ACTIONS.map((a) => [a, a.replace(/_/g, ' ').toLowerCase()] as [string, string])]} />
          <Select id="al-e" label="Entity" value={entityType} onChange={(v) => lp.set('entityType', v)} options={[['', 'All entities'], ...ENTITY_TYPES.map((a) => [a, a.toLowerCase()] as [string, string])]} />
          <div className="field">
            <label htmlFor="al-from">From</label>
            <input id="al-from" type="date" className="input" value={from} onChange={(e) => lp.set('from', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="al-to">To</label>
            <input id="al-to" type="date" className="input" value={to} onChange={(e) => lp.set('to', e.target.value)} />
          </div>
          {actorId && (
            <button className="btn ghost" onClick={() => lp.set('actorId', '')}>
              Clear actor filter
            </button>
          )}
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No entries" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>Action</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((e) => (
                    <tr key={e.id} className="clickable" onClick={() => setOpen(e)}>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                        {fmtDateTime(e.createdAt)}
                      </td>
                      <td>
                        {e.actor ? (
                          <button
                            className="btn ghost sm"
                            style={{ padding: 0, minHeight: 0 }}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              lp.set('actorId', e.actor!.id);
                            }}
                          >
                            {e.actor.displayName}
                          </button>
                        ) : (
                          'System'
                        )}
                        {e.actor?.role && <div className="small muted">{ROLE_LABEL[e.actor.role]}</div>}
                      </td>
                      <td>
                        <span className="badge grey mono">{e.action}</span>
                      </td>
                      <td>{e.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={lp.setPage} />
          </>
        )}
      </div>
      {open && (
        <Modal title="Audit entry" wide onClose={() => setOpen(null)}>
          <dl className="kv">
            <dt>When</dt>
            <dd>{fmtDateTime(open.createdAt)}</dd>
            <dt>Who</dt>
            <dd>
              {open.actor?.displayName ?? 'System'} {open.actor?.role && `(${ROLE_LABEL[open.actor.role]})`}
            </dd>
            <dt>Action</dt>
            <dd className="mono">{open.action}</dd>
            <dt>Entity</dt>
            <dd className="mono">
              {open.entityType} {open.entityId}
            </dd>
            <dt>IP address</dt>
            <dd className="mono">{open.ipAddress ?? '—'}</dd>
            <dt>Summary</dt>
            <dd>{open.summary}</dd>
          </dl>
          {open.metadata != null && (
            <pre className="mono small" style={{ background: 'var(--bg)', padding: 12, borderRadius: 8, marginTop: 16, whiteSpace: 'pre-wrap', maxHeight: 360, overflow: 'auto' }}>
              {JSON.stringify(open.metadata, null, 2)}
            </pre>
          )}
          <div className="row end" style={{ marginTop: 16 }}>
            <button className="btn outline" onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
