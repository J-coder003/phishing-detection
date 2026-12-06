import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/Icons';
import { ScanResultView } from '../../components/Scan';
import { Confirm, Empty, ErrorAlert, Loading, Pagination, RiskLabel, errText, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useDocumentTitle, useFetch } from '../../lib/hooks';
import type { Paged, ScanListItem, ScanResult } from '../../lib/types';

export function HistoryPage() {
  useDocumentTitle('Scan history');
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const riskLevel = params.get('risk') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [search, setSearch] = useState(q);
  const [confirm, setConfirm] = useState<null | { id?: string }>(null);
  const list = useFetch((s) => api.get<Paged<ScanListItem>>('/scans', { riskLevel, q, page }, s), [riskLevel, q, page]);

  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setParams(n);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Scan history</h1>
          <p className="page-sub">Links you checked while signed in. Only you can see these.</p>
        </div>
        <button className="btn danger outline" disabled={!list.data?.meta.total} onClick={() => setConfirm({})}>
          Clear history
        </button>
      </div>

      <div className="card">
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            set('q', search.trim());
          }}
        >
          <div className="field">
            <label htmlFor="h-q">Search by website</label>
            <input id="h-q" className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. paypal" />
          </div>
          <div className="field">
            <label htmlFor="h-r">Risk level</label>
            <select id="h-r" className="select" value={riskLevel} onChange={(e) => set('risk', e.target.value)}>
              <option value="">All</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </div>
          <button className="btn outline">Search</button>
        </form>

        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title={q || riskLevel ? 'No matching scans' : 'No scans yet'}>
            <Link to="/check">Check a link</Link>
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>URL</th>
                    <th>Risk level</th>
                    <th>Score</th>
                    <th>Warning signs</th>
                    <th>Scanned at</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((s) => (
                    <tr key={s.id} className="clickable" onClick={() => nav(`/history/${s.id}`)}>
                      <td className="mono">{s.submittedUrl}</td>
                      <td>
                        <RiskLabel level={s.riskLevel} />
                      </td>
                      <td>{s.score}</td>
                      <td>{s.indicatorCount}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                        {fmtDateTime(s.createdAt)}
                      </td>
                      <td className="actions">
                        <button
                          className="btn ghost sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirm({ id: s.id });
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={(p) => set('page', String(p))} />
          </>
        )}
      </div>

      {confirm && (
        <Confirm
          title={confirm.id ? 'Delete this scan?' : 'Clear all scan history?'}
          message={confirm.id ? 'This scan will be removed from your history.' : 'All of your saved scans will be permanently deleted. This cannot be undone.'}
          confirmLabel={confirm.id ? 'Delete' : 'Clear history'}
          danger
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            try {
              await api.del(confirm.id ? `/scans/${confirm.id}` : '/scans');
              toast(confirm.id ? 'Scan deleted.' : 'Scan history cleared.');
              list.reload();
            } catch (e) {
              toast(errText(e), true);
              throw e;
            }
          }}
        />
      )}
    </div>
  );
}

export function HistoryDetailPage() {
  useDocumentTitle('Scan result');
  const { id = '' } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const { data, error, loading, reload } = useFetch((s) => api.get<{ data: ScanResult }>(`/scans/${id}`, undefined, s), [id]);
  return (
    <div style={{ maxWidth: 760 }}>
      <div className="row between" style={{ marginBottom: 24 }}>
        <h1 className="page-title">Scan result</h1>
        <div className="row">
          <Link to="/history" className="btn ghost">
            <ArrowLeftIcon size={18} /> Back to history
          </Link>
          {data && (
            <button className="btn ghost" style={{ color: 'var(--high)' }} onClick={() => setConfirm(true)}>
              Delete
            </button>
          )}
        </div>
      </div>
      {error ? (
        error.status === 404 ? (
          <Empty title="Scan not found">It may have been deleted.</Empty>
        ) : (
          <ErrorAlert error={error} onRetry={reload} />
        )
      ) : loading || !data ? (
        <Loading />
      ) : (
        <div className="card">
          <ScanResultView scan={data.data} />
        </div>
      )}
      {confirm && (
        <Confirm
          title="Delete this scan?"
          message="This scan will be removed from your history."
          confirmLabel="Delete"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await api.del(`/scans/${id}`);
            toast('Scan deleted.');
            nav('/history');
          }}
        />
      )}
    </div>
  );
}
