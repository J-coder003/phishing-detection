import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { ErrorAlert, Empty, Loading, ProgressBar, RiskLabel, Stat } from '../../components/ui';
import { api } from '../../lib/api';
import { firstName, fmtDateTime, greeting } from '../../lib/format';
import { useDocumentTitle, useFetch } from '../../lib/hooks';
import type { ArticleSummary, Paged, Progress, ScanListItem } from '../../lib/types';

/** Design screen 3. */
export default function Dashboard() {
  useDocumentTitle('Overview');
  const { user } = useAuth();
  const nav = useNavigate();
  const progress = useFetch((s) => api.get<{ data: Progress }>('/me/progress', undefined, s), []);
  const scans = useFetch((s) => api.get<Paged<ScanListItem>>('/scans', { pageSize: 5 }, s), []);
  const suggested = useFetch((s) => api.get<Paged<ArticleSummary>>('/articles', { pageSize: 3 }, s), []);
  const p = progress.data?.data;

  return (
    <div className="stack lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">
            {greeting()}, {firstName(user?.displayName ?? '')}
          </h1>
          <p className="page-sub">Stay alert. Stay safe.</p>
        </div>
        <Link className="btn" to="/check">
          Check a link
        </Link>
      </div>

      {progress.error && <ErrorAlert error={progress.error} onRetry={progress.reload} />}
      <div className="grid-4">
        <Stat k="Links checked" v={p ? p.scansTotal : '…'} />
        <Stat k="High-risk links" v={p ? p.scansByRisk.HIGH : '…'} red />
        <Stat k="Articles read" v={p ? `${p.articlesRead} / ${p.articlesTotal}` : '…'} />
        <Stat k="Quiz average" v={p ? (p.averageScorePercent !== null ? `${p.averageScorePercent}%` : '—') : '…'} />
      </div>

      <div className="split-3-2">
        <section className="card">
          <div className="card-head">
            <h2>Recent scans</h2>
            <Link to="/history">View all</Link>
          </div>
          {scans.error ? (
            <ErrorAlert error={scans.error} onRetry={scans.reload} />
          ) : scans.loading ? (
            <Loading />
          ) : !scans.data?.data.length ? (
            <Empty title="No scans yet">
              <Link to="/check">Check your first link</Link>
            </Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>URL</th>
                    <th>Risk level</th>
                    <th>Score</th>
                    <th>Scanned at</th>
                  </tr>
                </thead>
                <tbody>
                  {scans.data.data.map((s) => (
                    <tr key={s.id} className="clickable" onClick={() => nav(`/history/${s.id}`)}>
                      <td className="mono">{s.submittedUrl}</td>
                      <td>
                        <RiskLabel level={s.riskLevel} />
                      </td>
                      <td>{s.score}</td>
                      <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                        {fmtDateTime(s.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card stack">
          <h2 style={{ fontSize: 18 }}>Learning progress</h2>
          {p ? (
            <>
              <div className="stack sm">
                <div className="row between small">
                  <span>Articles read</span>
                  <b>{p.articlesTotal ? Math.round((p.articlesRead / p.articlesTotal) * 100) : 0}%</b>
                </div>
                <ProgressBar value={p.articlesRead} max={p.articlesTotal} label="Articles read" />
              </div>
              <div className="stack sm">
                <div className="row between small">
                  <span>Quizzes passed</span>
                  <b>
                    {p.quizzesPassed} of {p.quizzesTotal}
                  </b>
                </div>
                <ProgressBar value={p.quizzesPassed} max={p.quizzesTotal} label="Quizzes passed" green />
              </div>
            </>
          ) : (
            !progress.error && <Loading />
          )}
          <hr className="divider" />
          <h3 style={{ fontSize: 15 }}>Suggested for you</h3>
          {suggested.data?.data.slice(0, 2).map((a) => (
            <div className="row between" key={a.id} style={{ flexWrap: 'nowrap' }}>
              <div style={{ minWidth: 0 }}>
                <b style={{ display: 'block' }}>{a.title}</b>
                <span className="small muted">
                  {a.category.name} · {a.readingTimeMinutes} min
                </span>
              </div>
              <Link className="btn outline sm" to={`/articles/${a.slug}`}>
                Read
              </Link>
            </div>
          ))}
          {suggested.data && !suggested.data.data.length && <p className="muted small">No articles yet.</p>}
        </section>
      </div>
    </div>
  );
}
