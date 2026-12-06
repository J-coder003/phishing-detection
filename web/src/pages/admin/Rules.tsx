import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/Icons';
import { ScanResultView } from '../../components/Scan';
import { ActionFeedback, Confirm, Empty, ErrorAlert, Field, Loading, Modal, SeverityBadge, SubmitButton, TagInput, errText, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../../lib/hooks';
import type { Paged, Rule, RuleHistoryItem, RuleType, ScanResult, Severity } from '../../lib/types';
import { AdminHeader, SearchBox, Select, useListParams } from './common';

function useRuleTypes() {
  return useFetch((s) => api.get<{ data: RuleType[] }>('/admin/rules/types', undefined, s), []);
}

export function RulesPage() {
  useDocumentTitle('Detection rules');
  const nav = useNavigate();
  const toast = useToast();
  const lp = useListParams();
  const [sp, setSp] = useSearchParams();
  const types = useRuleTypes();
  const enabled = lp.get('enabled');
  const type = lp.get('type');
  const q = lp.get('q');
  const list = useFetch((s) => api.get<Paged<Rule>>('/admin/rules', { enabled, type, q, page: lp.page, pageSize: 100 }, s), [enabled, type, q, lp.page]);
  const scoring = useFetch((s) => api.get<{ data: { mediumThreshold: number; highThreshold: number } }>('/admin/scoring', undefined, s), []);
  const typeLabel = (t: string) => types.data?.data.find((x) => x.type === t)?.label ?? t;
  const testing = sp.get('test') === '1';

  const toggle = async (r: Rule) => {
    try {
      await api.post(`/admin/rules/${r.id}/${r.enabled ? 'disable' : 'enable'}`);
      toast(`${r.name} ${r.enabled ? 'disabled' : 'enabled'}. Takes effect from the next scan.`);
      list.reload();
    } catch (e) {
      toast(errText(e), true);
    }
  };

  const th = scoring.data?.data;
  return (
    <div className="stack lg">
      <AdminHeader title="Detection rules" sub="Rules decide which warning signs users see and how risky a link is.">
        <button className="btn outline" onClick={() => setSp({ test: '1' })}>
          Test a URL
        </button>
        <Link className="btn" to="/admin/rules/new">
          Add rule
        </Link>
      </AdminHeader>

      <details className="card">
        <summary className="strong" style={{ cursor: 'pointer' }}>
          How scoring works
        </summary>
        <ol style={{ margin: '12px 0 0', paddingLeft: 20, display: 'grid', gap: 6 }} className="lead">
          <li>Every enabled rule is checked against the URL.</li>
          <li>The scores of all matching rules are added together. The total is capped at 100.</li>
          <li>
            The total maps to a risk level: below {th?.mediumThreshold ?? 30} is <b>Low</b>, {th?.mediumThreshold ?? 30}–{(th?.highThreshold ?? 60) - 1} is <b>Medium</b>,{' '}
            {th?.highThreshold ?? 60} or more is <b>High</b>. <Link to="/admin/scoring">Change thresholds</Link>
          </li>
          <li>Rules marked “force high” make the result High regardless of the total.</li>
          <li>Changes take effect for the next scan.</li>
        </ol>
      </details>

      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} placeholder="Name or description" />
          <Select id="rf-en" label="Status" value={enabled} onChange={(v) => lp.set('enabled', v)} options={[['', 'All'], ['true', 'Enabled'], ['false', 'Disabled']]} />
          <Select id="rf-type" label="Type" value={type} onChange={(v) => lp.set('type', v)} options={[['', 'All types'], ...((types.data?.data.map((t) => [t.type, t.label]) ?? []) as [string, string][])]} />
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No rules match" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Type</th>
                  <th>Severity</th>
                  <th>Score</th>
                  <th>Matches (30d)</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/admin/rules/${r.id}`)}>
                    <td>
                      <b>{r.name}</b>
                      {r.forceHigh && (
                        <span className="badge red" style={{ marginLeft: 8 }}>
                          Force high
                        </span>
                      )}
                      <div className="small muted">v{r.version} · updated {fmtDateTime(r.updatedAt)}</div>
                    </td>
                    <td className="small">{typeLabel(r.type)}</td>
                    <td>
                      <SeverityBadge s={r.severity} />
                    </td>
                    <td>{r.score}</td>
                    <td>{r.matchCount30d ?? '—'}</td>
                    <td>
                      <label className="toggle" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={r.enabled} onChange={() => toggle(r)} aria-label={`${r.name} enabled`} />
                        {r.enabled ? 'On' : 'Off'}
                      </label>
                    </td>
                    <td className="actions">
                      <span className="btn ghost sm">Edit</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {testing && (
        <Modal title="Test a URL" wide onClose={() => setSp({})}>
          <RuleTester />
        </Modal>
      )}
    </div>
  );
}

/** POST /admin/rules/test — dry run against the active rules, optionally plus an unsaved draft rule (§9.4). */
export function RuleTester({ draft }: { draft?: Record<string, unknown> }) {
  const [url, setUrl] = useState('');
  const [res, setRes] = useState<ScanResult | null>(null);
  const action = useAction(async () => (await api.post<{ data: ScanResult }>('/admin/rules/test', { url: url.trim(), ...(draft ? { rule: draft } : {}) })).data);
  return (
    <div className="stack">
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await action.run();
          if (r) setRes(r);
        }}
      >
        <p className="muted small">{draft ? 'Runs the active rule set plus this unsaved rule.' : 'Runs the active rule set.'} Nothing is saved.</p>
        <Field label="URL to test" htmlFor="t-url" error={action.fields.url ?? (action.error?.code.startsWith('URL_') ? action.error.message : undefined)}>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input id="t-url" className="input url" style={{ height: 44 }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://paypa1.com.verify.xyz" />
            <SubmitButton action={action}>Test</SubmitButton>
          </div>
        </Field>
        {!action.error?.code.startsWith('URL_') && <ActionFeedback action={action} />}
      </form>
      {res && (
        <div className="stack">
          {res.indicators.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>Rule code</th>
                  <th>Title</th>
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {res.indicators.map((i, n) => (
                  <tr key={n}>
                    <td className="mono">{i.code}</td>
                    <td>{i.title}</td>
                    <td>{i.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <ScanResultView scan={res} actions={false} showScore />
        </div>
      )}
    </div>
  );
}

interface RuleForm {
  type: string;
  name: string;
  description: string;
  userTitle: string;
  userExplanation: string;
  severity: Severity;
  score: number;
  forceHigh: boolean;
  enabled: boolean;
  config: Record<string, unknown>;
}

export function RuleEditPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  useDocumentTitle(isNew ? 'New rule' : 'Edit rule');
  const nav = useNavigate();
  const toast = useToast();
  const types = useRuleTypes();
  const existing = useFetch((s) => (isNew ? Promise.resolve(null) : api.get<{ data: Rule }>(`/admin/rules/${id}`, undefined, s)), [id]);
  const [f, setF] = useState<RuleForm | null>(null);
  const [showTest, setShowTest] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [del, setDel] = useState(false);

  useEffect(() => {
    if (isNew && types.data && !f) {
      const t = types.data.data[0];
      setF({ type: t.type, name: '', description: '', userTitle: '', userExplanation: '', severity: 'MEDIUM', score: 10, forceHigh: false, enabled: true, config: { ...t.defaultConfig } });
    }
    if (!isNew && existing.data && !f) {
      const r = existing.data.data;
      setF({ type: r.type, name: r.name, description: r.description ?? '', userTitle: r.userTitle, userExplanation: r.userExplanation, severity: r.severity, score: r.score, forceHigh: r.forceHigh, enabled: r.enabled, config: { ...r.config } });
    }
  }, [isNew, types.data, existing.data, f]);

  const body = () => (f ? { ...f, description: f.description.trim() } : {});
  const save = useAction(async () => {
    if (isNew) return (await api.post<{ data: Rule }>('/admin/rules', body())).data;
    const { type: _t, ...rest } = body() as RuleForm;
    void _t;
    return (await api.patch<{ data: Rule }>(`/admin/rules/${id}`, rest)).data;
  });

  if (existing.error) return <ErrorAlert error={existing.error} onRetry={existing.reload} />;
  if (types.error) return <ErrorAlert error={types.error} onRetry={types.reload} />;
  if (!f || !types.data) return <Loading />;
  const t = types.data.data.find((x) => x.type === f.type);
  const fe = (k: string) => save.fields[k];
  const set = (patch: Partial<RuleForm>) => setF({ ...f, ...patch });

  return (
    <div className="stack lg" style={{ maxWidth: 900 }}>
      <Link to="/admin/rules" className="btn ghost" style={{ marginLeft: -14, alignSelf: 'flex-start' }}>
        <ArrowLeftIcon size={18} /> All rules
      </Link>
      <AdminHeader title={isNew ? 'New detection rule' : f.name || 'Edit rule'} sub={!isNew && existing.data ? `Version ${existing.data.data.version} · last changed ${fmtDateTime(existing.data.data.updatedAt)} by ${existing.data.data.updatedBy?.displayName ?? 'system'}` : t?.description}>
        {!isNew && (
          <button className="btn outline" onClick={() => setShowHistory(true)}>
            History
          </button>
        )}
        <button className="btn outline" onClick={() => setShowTest(true)}>
          Test
        </button>
      </AdminHeader>

      <form
        className="stack lg"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await save.run();
          if (r) {
            toast(isNew ? 'Rule created.' : 'Rule saved. Takes effect from the next scan.');
            if (isNew) nav(`/admin/rules/${r.id}`, { replace: true });
            else existing.setData({ data: r });
          }
        }}
      >
        <section className="card stack">
          <h2 style={{ fontSize: 18 }}>Basics</h2>
          <Field label="Rule type" htmlFor="r-type" hint={isNew ? t?.description : 'The type cannot be changed after creation.'}>
            <select
              id="r-type"
              className="select"
              value={f.type}
              disabled={!isNew}
              onChange={(e) => {
                const nt = types.data!.data.find((x) => x.type === e.target.value)!;
                set({ type: nt.type, config: { ...nt.defaultConfig } });
              }}
            >
              {types.data.data.map((x) => (
                <option key={x.type} value={x.type}>
                  {x.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid-2">
            <Field label="Name (admin only)" htmlFor="r-name" error={fe('name')}>
              <input id="r-name" className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Description (admin only)" htmlFor="r-desc" error={fe('description')}>
              <input id="r-desc" className="input" value={f.description} onChange={(e) => set({ description: e.target.value })} />
            </Field>
          </div>
        </section>

        <section className="card stack">
          <h2 style={{ fontSize: 18 }}>What users see</h2>
          <p className="muted small">
            Plain-language text shown on scan results. Placeholders:{' '}
            {['host', 'domain', ...(t?.placeholders ?? [])].filter((v, i, a) => a.indexOf(v) === i).map((p) => (
              <code key={p} className="tag" style={{ padding: '1px 6px', marginRight: 4 }}>
                {`{${p}}`}
              </code>
            ))}
          </p>
          <Field label="Title" htmlFor="r-ut" error={fe('userTitle')}>
            <input id="r-ut" className="input" value={f.userTitle} onChange={(e) => set({ userTitle: e.target.value })} placeholder="Looks like a well-known brand" />
          </Field>
          <Field label="Explanation" htmlFor="r-ue" error={fe('userExplanation')}>
            <textarea id="r-ue" className="textarea" value={f.userExplanation} onChange={(e) => set({ userExplanation: e.target.value })} />
          </Field>
        </section>

        <section className="card stack">
          <h2 style={{ fontSize: 18 }}>Scoring</h2>
          <div className="grid-2">
            <Field label="Severity (icon shown to users)" htmlFor="r-sev" error={fe('severity')}>
              <select id="r-sev" className="select" value={f.severity} onChange={(e) => set({ severity: e.target.value as Severity })}>
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
              </select>
            </Field>
            <Field label="Score (−50 to 100)" htmlFor="r-score" error={fe('score')} hint="Negative scores lower the total (e.g. allowlists). Results never say “safe”.">
              <input id="r-score" className="input" type="number" min={-50} max={100} value={f.score} onChange={(e) => set({ score: Number(e.target.value) })} />
            </Field>
          </div>
          <label className="check">
            <input type="checkbox" checked={f.forceHigh} onChange={(e) => set({ forceHigh: e.target.checked })} />
            <span>
              <b>Force high risk</b>
              <span className="muted small" style={{ display: 'block' }}>
                When this rule matches, the result is High regardless of the total.
              </span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
            <span>
              <b>Enabled</b>
            </span>
          </label>
        </section>

        {t && t.fields.length > 0 && (
          <section className="card stack">
            <h2 style={{ fontSize: 18 }}>Configuration: {t.label}</h2>
            {t.fields.map((fd) => {
              const v = f.config[fd.name];
              const err = save.fields[`config.${fd.name}`];
              const setV = (nv: unknown) => set({ config: { ...f.config, [fd.name]: nv } });
              const fid = `cfg-${fd.name}`;
              return (
                <Field key={fd.name} label={fd.label} htmlFor={fid} error={err} hint={fd.help ?? (fd.min !== undefined || fd.max !== undefined ? `Between ${fd.min ?? '…'} and ${fd.max ?? '…'}` : undefined)}>
                  {fd.kind === 'number' ? (
                    <input id={fid} className="input" type="number" min={fd.min} max={fd.max} step={fd.step ?? 'any'} value={v === undefined ? '' : String(v)} onChange={(e) => setV(e.target.value === '' ? undefined : Number(e.target.value))} />
                  ) : fd.kind === 'boolean' ? (
                    <label className="toggle">
                      <input id={fid} type="checkbox" checked={Boolean(v)} onChange={(e) => setV(e.target.checked)} />
                      {v ? 'Yes' : 'No'}
                    </label>
                  ) : fd.kind === 'enum' ? (
                    <select id={fid} className="select" value={String(v ?? '')} onChange={(e) => setV(e.target.value)}>
                      {fd.options?.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <TagInput id={fid} numeric={fd.kind === 'numberList'} value={(v as (string | number)[]) ?? []} onChange={setV} />
                  )}
                </Field>
              );
            })}
          </section>
        )}

        <ActionFeedback action={save} />
        <div className="row between">
          {!isNew ? (
            <button type="button" className="btn danger outline" onClick={() => setDel(true)}>
              Delete rule
            </button>
          ) : (
            <span />
          )}
          <div className="row">
            <Link to="/admin/rules" className="btn outline">
              Cancel
            </Link>
            <SubmitButton action={save}>{isNew ? 'Create rule' : 'Save changes'}</SubmitButton>
          </div>
        </div>
      </form>

      {showTest && (
        <Modal title="Test this rule" wide onClose={() => setShowTest(false)}>
          <RuleTester draft={isNew ? (body() as Record<string, unknown>) : undefined} />
          {!isNew && <p className="small muted" style={{ marginTop: 12 }}>Testing uses the saved version of this rule. Save first to test your changes, or create a new draft rule.</p>}
        </Modal>
      )}
      {showHistory && id && <RuleHistory id={id} onClose={() => setShowHistory(false)} />}
      {del && (
        <Confirm
          title="Delete this rule?"
          message="Consider disabling it instead: deleted rules can't be restored. Past scans keep their results."
          confirmLabel="Delete rule"
          danger
          onClose={() => setDel(false)}
          onConfirm={async () => {
            await api.del(`/admin/rules/${id}`);
            toast('Rule deleted.');
            nav('/admin/rules');
          }}
        />
      )}
    </div>
  );
}

function RuleHistory({ id, onClose }: { id: string; onClose: () => void }) {
  const h = useFetch((s) => api.get<{ data: RuleHistoryItem[] }>(`/admin/rules/${id}/history`, undefined, s), [id]);
  const show = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v));
  return (
    <Modal title="Change history" wide onClose={onClose}>
      {h.error ? (
        <ErrorAlert error={h.error} />
      ) : !h.data ? (
        <Loading />
      ) : !h.data.data.length ? (
        <Empty title="No previous versions" />
      ) : (
        <div className="stack">
          {h.data.data.map((r) => (
            <div key={r.version} className="indicator" style={{ flexDirection: 'column' }}>
              <div className="row between">
                <b>Version {r.version}</b>
                <span className="small muted">
                  {r.changedBy?.displayName ?? 'System'} · {fmtDateTime(r.changedAt)}
                </span>
              </div>
              {r.changes && Object.keys(r.changes).length ? (
                <table className="table">
                  <tbody>
                    {Object.entries(r.changes).map(([k, pair]) => (
                      <tr key={k}>
                        <td className="strong">{k}</td>
                        <td className="mono" style={{ color: 'var(--high)' }}>
                          {Array.isArray(pair) ? show(pair[0]) : ''}
                        </td>
                        <td className="mono" style={{ color: 'var(--low)' }}>
                          {Array.isArray(pair) ? show(pair[1]) : show(pair)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <span className="small muted">Created</span>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="row end" style={{ marginTop: 16 }}>
        <button className="btn outline" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
