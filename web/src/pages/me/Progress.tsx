import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/Icons';
import { Empty, ErrorAlert, Loading, Pagination, ProgressBar, ReportStatusBadge, Stat } from '../../components/ui';
import { api } from '../../lib/api';
import { REASON_SHORT, fmtDateTime } from '../../lib/format';
import { useDocumentTitle, useFetch } from '../../lib/hooks';
import type { AttemptListItem, AttemptResult, MyReport, Paged, Progress } from '../../lib/types';
import { AttemptResultView } from '../Quizzes';

export function ProgressPage() {
  useDocumentTitle('My progress');
  const nav = useNavigate();
  const [page, setPage] = useState(1);
  const progress = useFetch((s) => api.get<{ data: Progress }>('/me/progress', undefined, s), []);
  const attempts = useFetch((s) => api.get<Paged<AttemptListItem>>('/me/quiz-attempts', { page, pageSize: 10 }, s), [page]);
  const p = progress.data?.data;
  const improved = p && p.firstAttemptAveragePercent !== null && p.latestAttemptAveragePercent !== null;

  return (
    <div className="stack lg">
      <div>
        <h1 className="page-title">My progress</h1>
        <p className="page-sub">See how your awareness is improving over time.</p>
      </div>
      {progress.error && <ErrorAlert error={progress.error} onRetry={progress.reload} />}
      {!p ? (
        !progress.error && <Loading />
      ) : (
        <>
          <div className="grid-4">
            <Stat k="Articles read" v={`${p.articlesRead} / ${p.articlesTotal}`} />
            <Stat k="Quizzes passed" v={`${p.quizzesPassed} / ${p.quizzesTotal}`} />
            <Stat k="Average score" v={p.averageScorePercent !== null ? `${p.averageScorePercent}%` : '—'} />
            <Stat
              k="Improvement"
              v={improved ? `${p.latestAttemptAveragePercent! - p.firstAttemptAveragePercent! >= 0 ? '+' : ''}${p.latestAttemptAveragePercent! - p.firstAttemptAveragePercent!} pts` : '—'}
              sub={improved ? `First attempts ${p.firstAttemptAveragePercent}% → latest ${p.latestAttemptAveragePercent}%` : 'Take a quiz twice to see this'}
            />
          </div>
          <div className="split-3-2">
            <section className="card">
              <div className="card-head">
                <h2>By topic</h2>
              </div>
              {p.byCategory.length === 0 ? (
                <Empty title="No topics yet" />
              ) : (
                <div className="stack">
                  {p.byCategory.map((c) => (
                    <div className="stack sm" key={c.slug}>
                      <div className="row between">
                        <Link to={`/learn?category=${c.slug}`} className="strong">
                          {c.name}
                        </Link>
                        <span className="small muted">
                          {c.articlesRead}/{c.articlesTotal} articles · best quiz {c.bestQuizScorePercent !== null ? `${c.bestQuizScorePercent}%` : '—'}
                        </span>
                      </div>
                      <ProgressBar value={c.articlesRead} max={c.articlesTotal} label={`${c.name} articles read`} />
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="card">
              <div className="card-head">
                <h2>Links checked</h2>
                <Link to="/history">History</Link>
              </div>
              <div className="stack">
                <div className="row between">
                  <span>Total</span>
                  <b>{p.scansTotal}</b>
                </div>
                {(['HIGH', 'MEDIUM', 'LOW'] as const).map((r) => (
                  <div className="stack sm" key={r}>
                    <div className="row between small">
                      <span className={`risk ${r}`}>{{ HIGH: 'High risk', MEDIUM: 'Medium risk', LOW: 'Low risk' }[r]}</span>
                      <b>{p.scansByRisk[r]}</b>
                    </div>
                    <ProgressBar value={p.scansByRisk[r]} max={p.scansTotal || 1} label={`${r} risk scans`} />
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Quiz attempts</h2>
          <Link to="/quizzes">Take a quiz</Link>
        </div>
        {attempts.error ? (
          <ErrorAlert error={attempts.error} onRetry={attempts.reload} />
        ) : attempts.loading && !attempts.data ? (
          <Loading />
        ) : !attempts.data?.data.length ? (
          <Empty title="No quiz attempts yet">
            <Link to="/quizzes">Try your first quiz</Link>
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Quiz</th>
                    <th>Score</th>
                    <th>Result</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.data.data.map((a) => (
                    <tr key={a.attemptId} className="clickable" onClick={() => nav(`/progress/attempts/${a.attemptId}`)}>
                      <td className="strong">{a.quiz.title}</td>
                      <td>{a.scorePercent}%</td>
                      <td>{a.passed ? <span className="badge green">Passed</span> : <span className="badge amber">Not passed</span>}</td>
                      <td className="muted">{fmtDateTime(a.completedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={attempts.data.meta} onPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
}

export function AttemptDetailPage() {
  const { attemptId = '' } = useParams();
  useDocumentTitle('Quiz attempt');
  const { data, error, loading, reload } = useFetch((s) => api.get<{ data: AttemptResult }>(`/me/quiz-attempts/${attemptId}`, undefined, s), [attemptId]);
  const nav = useNavigate();
  return (
    <div style={{ maxWidth: 800 }}>
      <Link to="/progress" className="btn ghost" style={{ marginLeft: -14, marginBottom: 16 }}>
        <ArrowLeftIcon size={18} /> Back to progress
      </Link>
      {error ? (
        <ErrorAlert error={error} onRetry={reload} />
      ) : loading || !data ? (
        <Loading />
      ) : (
        <AttemptResultView result={data.data} title={data.data.quizTitle} onRetry={() => nav(`/quizzes/${data.data.quizId}`)} />
      )}
    </div>
  );
}

export function MyReportsPage() {
  useDocumentTitle('My reports');
  const [page, setPage] = useState(1);
  const list = useFetch((s) => api.get<Paged<MyReport>>('/me/reports', { page }, s), [page]);
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My reports</h1>
          <p className="page-sub">Sites you reported and where our review stands.</p>
        </div>
        <Link className="btn" to="/report">
          Report a site
        </Link>
      </div>
      <div className="card">
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="You haven't reported any sites">
            Spotted a scam? <Link to="/report">Report it</Link>.
          </Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Website</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Reported</th>
                    <th>Reviewed</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((r) => (
                    <tr key={r.id}>
                      <td className="mono">
                        <b>{r.domain}</b>
                        <div className="small muted">{r.url}</div>
                      </td>
                      <td>{REASON_SHORT[r.reason]}</td>
                      <td>
                        <ReportStatusBadge status={r.status} />
                      </td>
                      <td className="muted">{fmtDateTime(r.createdAt)}</td>
                      <td className="muted">{fmtDateTime(r.reviewedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
