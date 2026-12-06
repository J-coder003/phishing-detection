import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/Icons';
import { ScanResultView } from '../../components/Scan';
import { ActionFeedback, Confirm, Empty, ErrorAlert, Field, Loading, Modal, Pagination, ReportStatusBadge, RiskLabel, SubmitButton, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { REASON_LABEL, REASON_SHORT, fmtDateTime } from '../../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../../lib/hooks';
import type { AdminReport, BlocklistItem, Paged, ScanListItem, ScanResult } from '../../lib/types';
import { AdminHeader, SearchBox, Select, useListParams } from './common';

const REASON_OPTS: [string, string][] = [['', 'All reasons'], ...(Object.keys(REASON_SHORT) as (keyof typeof REASON_SHORT)[]).map((k) => [k, REASON_SHORT[k]] as [string, string])];

export function ReportsPage() {
  useDocumentTitle('Reports');
  const nav = useNavigate();
  const lp = useListParams({ status: 'PENDING' });
  const status = lp.get('status');
  const reason = lp.get('reason');
  const q = lp.get('q');
  const sort = lp.get('sort') || '-createdAt';
  const list = useFetch((s) => api.get<Paged<AdminReport>>('/admin/reports', { status: status || 'ALL', reason, q, sort, page: lp.page }, s), [status, reason, q, sort, lp.page]);

  return (
    <div className="stack lg">
      <AdminHeader title="Reports" sub="Suspicious sites reported by users. Confirming a report can add the domain to the blocklist." />
      <div className="tabs" role="tablist">
        {[
          ['PENDING', 'Pending'],
          ['NEEDS_INFO', 'Needs info'],
          ['CONFIRMED', 'Confirmed'],
          ['REJECTED', 'Rejected'],
          ['', 'All'],
        ].map(([v, l]) => (
          <button key={v} role="tab" aria-selected={status === v} className={status === v ? 'active' : ''} onClick={() => lp.set('status', v)}>
            {l}
          </button>
        ))}
      </div>
      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} label="Domain" placeholder="e.g. verify-account.xyz" />
          <Select id="r-reason" label="Reason" value={reason} onChange={(v) => lp.set('reason', v)} options={REASON_OPTS} />
          <Select id="r-sort" label="Sort" value={sort} onChange={(v) => lp.set('sort', v)} options={[['-createdAt', 'Newest first'], ['createdAt', 'Oldest first'], ['domain', 'Domain A–Z']]} />
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No reports here" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Domain</th>
                    <th>Reason</th>
                    <th>Same domain</th>
                    <th>Scan</th>
                    <th>Reporter</th>
                    <th>Status</th>
                    <th>Reported</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((r) => (
                    <tr key={r.id} className="clickable" onClick={() => nav(`/admin/reports/${r.id}`)}>
                      <td className="mono">
                        <b>{r.domain}</b>
                      </td>
                      <td>{REASON_SHORT[r.reason]}</td>
                      <td>{r.sameDomainReportCount}</td>
                      <td>{r.scan ? <RiskLabel level={r.scan.riskLevel} /> : <span className="muted">—</span>}</td>
                      <td>{r.reporter?.displayName ?? <span className="muted">Guest</span>}</td>
                      <td>
                        <ReportStatusBadge status={r.status} />
                      </td>
                      <td className="muted">{fmtDateTime(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={lp.setPage} />
          </>
        )}
      </div>
    </div>
  );
}

export function ReportDetailPage() {
  const { id = '' } = useParams();
  useDocumentTitle('Review report');
  const toast = useToast();
  const r = useFetch((s) => api.get<{ data: AdminReport }>(`/admin/reports/${id}`, undefined, s), [id]);
  const [decision, setDecision] = useState<'CONFIRMED' | 'REJECTED' | 'NEEDS_INFO'>('CONFIRMED');
  const [notes, setNotes] = useState('');
  const [block, setBlock] = useState(true);
  const [showScan, setShowScan] = useState(false);
  const review = useAction(async () =>
    (await api.post<{ data: AdminReport }>(`/admin/reports/${id}/review`, { decision, reviewNotes: notes.trim() || undefined, ...(decision === 'CONFIRMED' ? { addToBlocklist: block } : {}) })).data,
  );

  if (r.error) return <ErrorAlert error={r.error} onRetry={r.reload} />;
  if (!r.data) return <Loading />;
  const d = r.data.data;
  return (
    <div className="stack lg" style={{ maxWidth: 880 }}>
      <Link to="/admin/reports" className="btn ghost" style={{ marginLeft: -14, alignSelf: 'flex-start' }}>
        <ArrowLeftIcon size={18} /> All reports
      </Link>
      <AdminHeader title={d.domain}>
        <ReportStatusBadge status={d.status} />
      </AdminHeader>
      <section className="card stack">
        <dl className="kv">
          <dt>Reported URL</dt>
          <dd className="mono">{d.url}</dd>
          <dt>Reason</dt>
          <dd>
            {REASON_SHORT[d.reason]} <span className="muted">· {REASON_LABEL[d.reason]}</span>
          </dd>
          <dt>Comment</dt>
          <dd>{d.comment || <span className="muted">None</span>}</dd>
          <dt>Reporter</dt>
          <dd>{d.reporter?.displayName ?? 'Guest'}</dd>
          <dt>Reported</dt>
          <dd>{fmtDateTime(d.createdAt)}</dd>
          <dt>Same-domain reports</dt>
          <dd>{d.sameDomainReportCount}</dd>
          <dt>Linked scan</dt>
          <dd>
            {d.scan ? (
              <span className="row">
                <RiskLabel level={d.scan.riskLevel} long /> <span className="muted">score {d.scan.score}</span>
                <button className="btn ghost sm" onClick={() => setShowScan(true)}>
                  View scan
                </button>
              </span>
            ) : (
              <span className="muted">None</span>
            )}
          </dd>
          {d.reviewedAt && (
            <>
              <dt>Reviewed</dt>
              <dd>
                {fmtDateTime(d.reviewedAt)} by {d.reviewedBy?.displayName ?? '—'}
              </dd>
              <dt>Review notes</dt>
              <dd>{d.reviewNotes || <span className="muted">None</span>}</dd>
            </>
          )}
        </dl>
      </section>

      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await review.run();
          if (res) {
            toast('Review saved.');
            r.setData({ data: res });
            setNotes('');
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>{d.reviewedAt ? 'Update review' : 'Review'}</h2>
        <fieldset className="stack sm" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ marginBottom: 8 }}>
            Decision
          </legend>
          {(
            [
              ['CONFIRMED', 'Confirm: this is a malicious or scam site'],
              ['REJECTED', 'Reject: not malicious, or not enough evidence'],
              ['NEEDS_INFO', 'Needs more information'],
            ] as const
          ).map(([v, l]) => (
            <label key={v} className={`option${decision === v ? ' on' : ''}`}>
              <input type="radio" name="decision" checked={decision === v} onChange={() => setDecision(v)} />
              {l}
            </label>
          ))}
        </fieldset>
        {decision === 'CONFIRMED' && (
          <label className="check">
            <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
            <span>
              Add <span className="mono">{d.domain}</span> to the blocklist (future scans of this domain are High risk)
            </span>
          </label>
        )}
        <Field label="Review notes (internal)" htmlFor="rn" error={review.fields.reviewNotes}>
          <textarea id="rn" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Credential-harvesting page imitating PayPal." />
        </Field>
        <ActionFeedback action={review} />
        <div className="row end">
          <SubmitButton action={review} className={`btn${decision === 'CONFIRMED' ? ' danger' : ''}`}>
            Save review
          </SubmitButton>
        </div>
      </form>
      {showScan && d.scan && <ScanModal id={d.scan.id} onClose={() => setShowScan(false)} />}
    </div>
  );
}

function ScanModal({ id, onClose }: { id: string; onClose: () => void }) {
  const s = useFetch((sig) => api.get<{ data: ScanResult }>(`/admin/scans/${id}`, undefined, sig), [id]);
  return (
    <Modal title="Scan detail" wide onClose={onClose}>
      {s.error ? <ErrorAlert error={s.error} /> : !s.data ? <Loading /> : <ScanResultView scan={s.data.data} actions={false} showScore />}
      <div className="row end" style={{ marginTop: 16 }}>
        <button className="btn outline" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

export function BlocklistPage() {
  useDocumentTitle('Blocklist');
  const toast = useToast();
  const lp = useListParams();
  const q = lp.get('q');
  const list = useFetch((s) => api.get<Paged<BlocklistItem>>('/admin/blocklist', { q, page: lp.page }, s), [q, lp.page]);
  const [domain, setDomain] = useState('');
  const [note, setNote] = useState('');
  const [del, setDel] = useState<BlocklistItem | null>(null);
  const add = useAction(async () => (await api.post<{ data: BlocklistItem }>('/admin/blocklist', { domain: domain.trim(), ...(note.trim() ? { note: note.trim() } : {}) })).data);

  return (
    <div className="stack lg">
      <AdminHeader title="Blocklist" sub="Confirmed malicious domains. Scans of these domains are flagged by the blocklist rule." />
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await add.run();
          if (r) {
            toast(`${r.domain} added to the blocklist.`);
            setDomain('');
            setNote('');
            list.reload();
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>Add a domain</h2>
        <div className="grid-2">
          <Field label="Domain or URL" htmlFor="bd" error={add.fields.domain ?? (add.error?.code === 'DUPLICATE_BLOCKLIST_ENTRY' ? add.error.message : undefined)} hint="A pasted URL is reduced to its host.">
            <input id="bd" className="input mono" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="evil.xyz" />
          </Field>
          <Field label="Note (optional)" htmlFor="bn" error={add.fields.note}>
            <input id="bn" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        {add.error?.code !== 'DUPLICATE_BLOCKLIST_ENTRY' && <ActionFeedback action={add} />}
        <div className="row end">
          <SubmitButton action={add}>Add to blocklist</SubmitButton>
        </div>
      </form>
      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} label="Search domains" />
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="The blocklist is empty" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Domain</th>
                    <th>Source</th>
                    <th>Note</th>
                    <th>Added by</th>
                    <th>Added</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((b) => (
                    <tr key={b.id}>
                      <td className="mono">
                        <b>{b.domain}</b>
                      </td>
                      <td>{b.source === 'REPORT' && b.reportId ? <Link to={`/admin/reports/${b.reportId}`}>Report</Link> : <span className="badge grey">Manual</span>}</td>
                      <td className="small">{b.note || <span className="muted">—</span>}</td>
                      <td>{b.addedBy?.displayName ?? '—'}</td>
                      <td className="muted">{fmtDateTime(b.createdAt)}</td>
                      <td className="actions">
                        <button className="btn ghost sm" onClick={() => setDel(b)}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={lp.setPage} />
          </>
        )}
      </div>
      {del && (
        <Confirm
          title={`Remove ${del.domain}?`}
          message="Future scans of this domain will no longer be flagged by the blocklist rule."
          confirmLabel="Remove"
          danger
          onClose={() => setDel(null)}
          onConfirm={async () => {
            await api.del(`/admin/blocklist/${del.id}`);
            toast(`${del.domain} removed from the blocklist.`);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

export function AdminScansPage() {
  useDocumentTitle('All scans');
  const nav = useNavigate();
  const lp = useListParams();
  const riskLevel = lp.get('riskLevel');
  const q = lp.get('q');
  const from = lp.get('from');
  const to = lp.get('to');
  const indicator = lp.get('indicator');
  const list = useFetch(
    (s) => api.get<Paged<ScanListItem>>('/admin/scans', { riskLevel, q, from, to, indicator, page: lp.page }, s),
    [riskLevel, q, from, to, indicator, lp.page],
  );
  return (
    <div className="stack lg">
      <AdminHeader title="All scans" sub="Monitoring view. URLs are privacy-filtered and shown as text only." />
      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} label="Host" />
          <Select id="s-risk" label="Risk" value={riskLevel} onChange={(v) => lp.set('riskLevel', v)} options={[['', 'All'], ['HIGH', 'High'], ['MEDIUM', 'Medium'], ['LOW', 'Low']]} />
          <div className="field">
            <label htmlFor="s-from">From</label>
            <input id="s-from" type="date" className="input" value={from} onChange={(e) => lp.set('from', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="s-to">To</label>
            <input id="s-to" type="date" className="input" value={to} onChange={(e) => lp.set('to', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="s-ind">Indicator code</label>
            <input id="s-ind" className="input mono" value={indicator} placeholder="e.g. NO_HTTPS" onChange={(e) => lp.set('indicator', e.target.value.toUpperCase())} />
          </div>
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No scans match" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>URL</th>
                    <th>Risk</th>
                    <th>Score</th>
                    <th>Signs</th>
                    <th>User</th>
                    <th>Scanned</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((s) => (
                    <tr key={s.id} className="clickable" onClick={() => nav(`/admin/scans/${s.id}`)}>
                      <td className="mono">{s.submittedUrl}</td>
                      <td>
                        <RiskLabel level={s.riskLevel} />
                      </td>
                      <td>{s.score}</td>
                      <td>{s.indicatorCount}</td>
                      <td>{s.user?.displayName ?? <span className="muted">Guest</span>}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                        {fmtDateTime(s.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={lp.setPage} />
          </>
        )}
      </div>
    </div>
  );
}

export function AdminScanDetailPage() {
  const { id = '' } = useParams();
  useDocumentTitle('Scan detail');
  const s = useFetch((sig) => api.get<{ data: ScanResult & { user: { displayName: string } | null } }>(`/admin/scans/${id}`, undefined, sig), [id]);
  return (
    <div className="stack lg" style={{ maxWidth: 800 }}>
      <Link to="/admin/scans" className="btn ghost" style={{ marginLeft: -14, alignSelf: 'flex-start' }}>
        <ArrowLeftIcon size={18} /> All scans
      </Link>
      {s.error ? (
        <ErrorAlert error={s.error} onRetry={s.reload} />
      ) : !s.data ? (
        <Loading />
      ) : (
        <>
          <AdminHeader title="Scan detail" sub={`By ${s.data.data.user?.displayName ?? 'a guest'} · host ${s.data.data.host}`} />
          <div className="card">
            <ScanResultView scan={s.data.data} actions={false} showScore />
          </div>
          {s.data.data.indicators.length > 0 && (
            <div className="card">
              <h2 style={{ fontSize: 18, marginBottom: 12 }}>Matched rules</h2>
              <table className="table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Severity</th>
                    <th>Score</th>
                  </tr>
                </thead>
                <tbody>
                  {s.data.data.indicators.map((i, n) => (
                    <tr key={n}>
                      <td className="mono">{i.code}</td>
                      <td>{i.severity}</td>
                      <td>{i.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
