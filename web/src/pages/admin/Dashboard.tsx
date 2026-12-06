import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { can, useAuth } from '../../auth/AuthContext';
import { Empty, ErrorAlert, Loading, ProgressBar, RiskLabel, SeverityBadge, Stat, errText, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { REASON_SHORT, fmtNum, fmtPct } from '../../lib/format';
import { useDocumentTitle, useFetch } from '../../lib/hooks';
import type { AdminReport, Paged, Rule, StatsOverview } from '../../lib/types';
import { AdminHeader, BarChart, isoDay } from './common';

const RANGES: [string, number][] = [
  ['Last 7 days', 7],
  ['Last 30 days', 30],
  ['Last 90 days', 90],
];

/** Design screen 5. CONTENT_ADMIN gets the content subset (§12). */
export default function AdminDashboard() {
  useDocumentTitle('Admin dashboard');
  const { user } = useAuth();
  const c = can(user);
  const toast = useToast();
  const nav = useNavigate();
  const [days, setDays] = useState(30);
  const from = isoDay(new Date(Date.now() - (days - 1) * 86400000));
  const to = isoDay(new Date());
  const metrics: [string, string][] = c.security
    ? [
        ['scans', 'Scans'],
        ['scansHigh', 'High-risk scans'],
        ['reports', 'Reports'],
        ['registrations', 'Registrations'],
        ['quizAttempts', 'Quiz attempts'],
      ]
    : [
        ['registrations', 'Registrations'],
        ['quizAttempts', 'Quiz attempts'],
      ];
  const [metric, setMetric] = useState(metrics[0][0]);

  const overview = useFetch((s) => api.get<{ data: StatsOverview }>('/admin/stats/overview', { from, to }, s), [from, to]);
  const series = useFetch(
    (s) => api.get<{ data: { date: string; value: number }[] }>('/admin/stats/timeseries', { metric, interval: days > 60 ? 'week' : 'day', from, to }, s),
    [metric, from, to],
  );
  const rules = useFetch((s) => (c.security ? api.get<Paged<Rule>>('/admin/rules', { pageSize: 6, sort: '-score' }, s) : Promise.resolve(null)), [c.security]);
  const reports = useFetch((s) => (c.security ? api.get<Paged<AdminReport>>('/admin/reports', { status: 'PENDING', pageSize: 5 }, s) : Promise.resolve(null)), [c.security]);

  const o = overview.data?.data;

  const quickReview = async (r: AdminReport, decision: 'CONFIRMED' | 'REJECTED') => {
    try {
      await api.post(`/admin/reports/${r.id}/review`, { decision, reviewNotes: decision === 'CONFIRMED' ? 'Confirmed from dashboard.' : 'Rejected from dashboard.', addToBlocklist: decision === 'CONFIRMED' });
      toast(decision === 'CONFIRMED' ? `${r.domain} confirmed and added to the blocklist.` : `Report for ${r.domain} rejected.`);
      reports.reload();
      overview.reload();
    } catch (e) {
      toast(errText(e), true);
    }
  };

  return (
    <div className="stack lg">
      <AdminHeader title="Dashboard" sub={`Platform activity for ${RANGES.find((r) => r[1] === days)?.[0].toLowerCase()}.`}>
        <div className="chips">
          {RANGES.map(([l, d]) => (
            <button key={d} className={`chip${days === d ? ' active' : ''}`} onClick={() => setDays(d)}>
              {l}
            </button>
          ))}
        </div>
      </AdminHeader>

      {overview.error && <ErrorAlert error={overview.error} onRetry={overview.reload} />}
      {!o ? (
        !overview.error && <Loading />
      ) : (
        <>
          <div className="grid-4">
            {o.scans ? (
              <>
                <Stat k={`Scans (${days} days)`} v={fmtNum(o.scans.total)} sub={`${fmtPct(o.scans.successRatePercent)} accepted · median ${o.scans.medianResponseMs ?? '—'} ms`} />
                <Stat k="High risk" v={fmtNum(o.scans.byRisk.HIGH)} red sub={`${fmtNum(o.scans.byRisk.MEDIUM)} medium · ${fmtNum(o.scans.byRisk.LOW)} low`} />
                <Stat k="Reports pending" v={fmtNum(o.reports?.pending)} sub={`${fmtPct(o.reports?.reviewedPercent)} reviewed · ${fmtNum(o.reports?.confirmed)} confirmed`} />
                <Stat k="Quiz attempts" v={fmtNum(o.learning.quizAttempts)} sub={`Average score ${fmtPct(o.learning.averageScorePercent)}`} />
              </>
            ) : (
              <>
                <Stat k="Users" v={fmtNum(o.users.total)} sub={`${fmtNum(o.users.newInRange)} new · ${fmtNum(o.users.activeInRange)} active`} />
                <Stat k="Article reads" v={fmtNum(o.learning.articleReads)} />
                <Stat k="Quiz attempts" v={fmtNum(o.learning.quizAttempts)} sub={`${fmtNum(o.learning.usersCompletedAtLeastOneQuiz)} users completed one`} />
                <Stat k="Average quiz score" v={fmtPct(o.learning.averageScorePercent)} sub={`Average improvement ${fmtPct(o.learning.averageImprovementPercent)}`} />
              </>
            )}
          </div>

          <section className="card">
            <div className="card-head">
              <h2>{metrics.find((m) => m[0] === metric)?.[1]} over time</h2>
              <select className="select" style={{ width: 'auto' }} aria-label="Metric" value={metric} onChange={(e) => setMetric(e.target.value)}>
                {metrics.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            {series.error ? <ErrorAlert error={series.error} /> : series.loading && !series.data ? <Loading /> : <BarChart data={series.data?.data ?? []} label={`${metric} per ${days > 60 ? 'week' : 'day'}`} />}
          </section>
        </>
      )}

      {c.security && (
        <div className="split-3-2">
          <section className="card">
            <div className="card-head">
              <h2>Detection rules</h2>
              <div className="row">
                <Link className="btn outline sm" to="/admin/rules?test=1">
                  Test a URL
                </Link>
                <Link className="btn sm" to="/admin/rules/new">
                  Add rule
                </Link>
              </div>
            </div>
            {rules.error ? (
              <ErrorAlert error={rules.error} />
            ) : !rules.data ? (
              <Loading />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th>Severity</th>
                      <th>Score</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.data.data.map((r) => (
                      <tr key={r.id} className="clickable" onClick={() => nav(`/admin/rules/${r.id}`)}>
                        <td className="strong">{r.name}</td>
                        <td>
                          <SeverityBadge s={r.severity} />
                        </td>
                        <td>{r.score}</td>
                        <td>{r.enabled ? <span className="badge green">On</span> : <span className="badge grey">Off</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Link to="/admin/rules" className="small" style={{ display: 'inline-block', marginTop: 12 }}>
              View all rules →
            </Link>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Reports to review</h2>
              <Link to="/admin/reports">View all</Link>
            </div>
            {reports.error ? (
              <ErrorAlert error={reports.error} />
            ) : !reports.data ? (
              <Loading />
            ) : !reports.data.data.length ? (
              <Empty title="All caught up">No pending reports.</Empty>
            ) : (
              <div className="stack sm">
                {reports.data.data.map((r) => (
                  <div className="indicator" key={r.id} style={{ flexDirection: 'column', gap: 8 }}>
                    <Link to={`/admin/reports/${r.id}`} className="mono strong" style={{ color: 'var(--navy)' }}>
                      {r.domain}
                    </Link>
                    <span className="small muted">
                      {REASON_SHORT[r.reason]} · {r.sameDomainReportCount} report{r.sameDomainReportCount === 1 ? '' : 's'}
                      {r.scan && (
                        <>
                          {' '}
                          · <RiskLabel level={r.scan.riskLevel} />
                        </>
                      )}
                    </span>
                    <div className="row">
                      <button className="btn danger sm" onClick={() => quickReview(r, 'CONFIRMED')}>
                        Confirm
                      </button>
                      <button className="btn outline sm" onClick={() => quickReview(r, 'REJECTED')}>
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {o?.scans && (
        <div className="grid-2">
          <section className="card">
            <div className="card-head">
              <h2>Top warning signs</h2>
            </div>
            {o.scans.topIndicators.length === 0 ? (
              <Empty title="No data yet" />
            ) : (
              <div className="bar-list">
                {o.scans.topIndicators.map((t) => (
                  <div className="bl-row" key={t.code}>
                    <span>{t.title}</span>
                    <b>{fmtNum(t.count)}</b>
                    <ProgressBar value={t.count} max={o.scans!.topIndicators[0].count} label={t.title} />
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="card">
            <div className="card-head">
              <h2>Most-scanned domains</h2>
            </div>
            {o.scans.topDomains.length === 0 ? (
              <Empty title="No data yet" />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Domain</th>
                    <th>Scans</th>
                    <th>Highest risk</th>
                  </tr>
                </thead>
                <tbody>
                  {o.scans.topDomains.map((d) => (
                    <tr key={d.domain}>
                      <td className="mono">{d.domain}</td>
                      <td>{d.count}</td>
                      <td>
                        <RiskLabel level={d.maxRisk} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="card">
            <div className="card-head">
              <h2>Users and learning</h2>
            </div>
            <dl className="kv">
              <dt>Total users</dt>
              <dd>{fmtNum(o.users.total)}</dd>
              <dt>New in range</dt>
              <dd>{fmtNum(o.users.newInRange)}</dd>
              <dt>Active in range</dt>
              <dd>{fmtNum(o.users.activeInRange)}</dd>
              <dt>Article reads</dt>
              <dd>{fmtNum(o.learning.articleReads)}</dd>
              <dt>Completed a quiz</dt>
              <dd>{fmtNum(o.learning.usersCompletedAtLeastOneQuiz)} users</dd>
              <dt>Avg. improvement</dt>
              <dd>{fmtPct(o.learning.averageImprovementPercent)}</dd>
            </dl>
          </section>
          <section className="card">
            <div className="card-head">
              <h2>Scan sources</h2>
            </div>
            <dl className="kv">
              <dt>Guests</dt>
              <dd>{fmtNum(o.scans.guestVsUser.guest)}</dd>
              <dt>Signed-in users</dt>
              <dd>{fmtNum(o.scans.guestVsUser.user)}</dd>
              <dt>Rejected inputs</dt>
              <dd>{fmtNum(o.scans.rejected)}</dd>
              <dt>Median response</dt>
              <dd>{o.scans.medianResponseMs !== null ? `${o.scans.medianResponseMs} ms` : '—'}</dd>
            </dl>
          </section>
        </div>
      )}
    </div>
  );
}
