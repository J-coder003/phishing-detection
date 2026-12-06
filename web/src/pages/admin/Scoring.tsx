import { useEffect, useState } from 'react';
import { ActionFeedback, ErrorAlert, Field, Loading, RiskLabel, SubmitButton, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../../lib/hooks';
import type { Actor, RiskLevel } from '../../lib/types';
import { AdminHeader } from './common';

type Recs = Record<RiskLevel, string[]>;

export default function ScoringPage() {
  useDocumentTitle('Scoring');
  const toast = useToast();
  const scoring = useFetch((s) => api.get<{ data: { mediumThreshold: number; highThreshold: number; updatedBy: Actor | null; updatedAt: string | null } }>('/admin/scoring', undefined, s), []);
  const recsQ = useFetch((s) => api.get<{ data: Recs }>('/admin/recommendations', undefined, s), []);
  const [th, setTh] = useState({ mediumThreshold: 30, highThreshold: 60 });
  const [recs, setRecs] = useState<Recs | null>(null);
  const [local, setLocal] = useState<string | null>(null);

  useEffect(() => {
    if (scoring.data) setTh({ mediumThreshold: scoring.data.data.mediumThreshold, highThreshold: scoring.data.data.highThreshold });
  }, [scoring.data]);
  useEffect(() => {
    if (recsQ.data) setRecs(recsQ.data.data);
  }, [recsQ.data]);

  const saveTh = useAction(async () => (await api.put<{ data: unknown }>('/admin/scoring', th)).data ?? true);
  const saveRecs = useAction(async () => {
    const clean = Object.fromEntries(Object.entries(recs!).map(([k, v]) => [k, v.map((x) => x.trim()).filter(Boolean)])) as Recs;
    return (await api.put<{ data: Recs }>('/admin/recommendations', clean)).data ?? true;
  });

  return (
    <div className="stack lg" style={{ maxWidth: 900 }}>
      <AdminHeader title="Scoring" sub="Risk thresholds and the advice shown for each risk level. Changes apply to the next scan." />

      <form
        className="card stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const { mediumThreshold: m, highThreshold: h } = th;
          const err = !(m > 0 && m < h && h <= 100) ? 'Thresholds must satisfy 0 < medium < high ≤ 100.' : null;
          setLocal(err);
          if (err) return;
          if (await saveTh.run()) {
            toast('Thresholds saved.');
            scoring.reload();
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>Risk thresholds</h2>
        {scoring.error && <ErrorAlert error={scoring.error} onRetry={scoring.reload} />}
        {!scoring.data ? (
          !scoring.error && <Loading />
        ) : (
          <>
            <div className="grid-2">
              <Field label="Medium risk starts at" htmlFor="mt" error={saveTh.fields.mediumThreshold}>
                <input id="mt" className="input" type="number" min={1} max={99} value={th.mediumThreshold} onChange={(e) => setTh({ ...th, mediumThreshold: Number(e.target.value) })} />
              </Field>
              <Field label="High risk starts at" htmlFor="ht" error={saveTh.fields.highThreshold}>
                <input id="ht" className="input" type="number" min={2} max={100} value={th.highThreshold} onChange={(e) => setTh({ ...th, highThreshold: Number(e.target.value) })} />
              </Field>
            </div>
            <div className="row" style={{ gap: 24 }}>
              <span>
                <RiskLabel level="LOW" long />: 0–{th.mediumThreshold - 1}
              </span>
              <span>
                <RiskLabel level="MEDIUM" long />: {th.mediumThreshold}–{th.highThreshold - 1}
              </span>
              <span>
                <RiskLabel level="HIGH" long />: {th.highThreshold}–100
              </span>
            </div>
            {local && <p className="err" style={{ color: 'var(--high)' }}>{local}</p>}
            <ActionFeedback action={saveTh} />
            <div className="row between">
              <span className="small muted">
                {scoring.data.data.updatedAt ? `Last changed ${fmtDateTime(scoring.data.data.updatedAt)} by ${scoring.data.data.updatedBy?.displayName ?? 'system'}` : 'Default values'}
              </span>
              <SubmitButton action={saveTh}>Save thresholds</SubmitButton>
            </div>
          </>
        )}
      </form>

      <form
        className="card stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (await saveRecs.run()) {
            toast('Recommendations saved.');
            recsQ.reload();
          }
        }}
      >
        <h2 style={{ fontSize: 18 }}>Recommendations per risk level</h2>
        <p className="muted small">Shown under “What you can do” on every result. Each level needs at least one item. The first item also appears in the result banner.</p>
        {recsQ.error && <ErrorAlert error={recsQ.error} onRetry={recsQ.reload} />}
        {!recs ? (
          !recsQ.error && <Loading />
        ) : (
          (['HIGH', 'MEDIUM', 'LOW'] as RiskLevel[]).map((lvl) => (
            <fieldset key={lvl} className="stack sm" style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 16 }}>
              <legend style={{ padding: '0 6px' }}>
                <RiskLabel level={lvl} long />
              </legend>
              {recs[lvl].map((r, i) => (
                <div className="row" key={i} style={{ flexWrap: 'nowrap' }}>
                  <input
                    className="input"
                    aria-label={`${lvl} recommendation ${i + 1}`}
                    value={r}
                    onChange={(e) => setRecs({ ...recs, [lvl]: recs[lvl].map((x, j) => (j === i ? e.target.value : x)) })}
                  />
                  <button type="button" className="btn ghost sm" disabled={recs[lvl].length <= 1} onClick={() => setRecs({ ...recs, [lvl]: recs[lvl].filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </div>
              ))}
              {saveRecs.fields[lvl] && <span className="err" style={{ color: 'var(--high)', fontSize: 13 }}>{saveRecs.fields[lvl]}</span>}
              <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setRecs({ ...recs, [lvl]: [...recs[lvl], ''] })}>
                + Add recommendation
              </button>
            </fieldset>
          ))
        )}
        <ActionFeedback action={saveRecs} />
        <div className="row end">
          <SubmitButton action={saveRecs}>Save recommendations</SubmitButton>
        </div>
      </form>
    </div>
  );
}
