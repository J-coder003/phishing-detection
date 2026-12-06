import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { CheckIcon, QuizIcon, XIcon } from '../components/Icons';
import { ActionFeedback, Empty, ErrorAlert, Loading, Logo, Pagination, ProgressBar } from '../components/ui';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../lib/hooks';
import type { AttemptResult, Category, Paged, Progress, Quiz, QuizSummary } from '../lib/types';

export function QuizzesPage() {
  useDocumentTitle('Quizzes');
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? '';
  const page = Number(params.get('page') ?? 1);
  const cats = useFetch((s) => api.get<{ data: Category[] }>('/categories', undefined, s), []);
  const list = useFetch((s) => api.get<Paged<QuizSummary>>('/quizzes', { category, page, pageSize: 12 }, s), [category, page, user?.id]);

  return (
    <div className="container page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Quizzes</h1>
          <p className="page-sub">Quick quizzes to test what you know. {user ? 'Your scores are saved to your progress.' : 'Sign in to save your scores.'}</p>
        </div>
      </div>
      <div className="chips" style={{ marginBottom: 24 }}>
        <button className={`chip${!category ? ' active' : ''}`} onClick={() => setParams({})}>
          All topics
        </button>
        {cats.data?.data.map((c) => (
          <button key={c.id} className={`chip${category === c.slug ? ' active' : ''}`} onClick={() => setParams({ category: c.slug })}>
            {c.name}
          </button>
        ))}
      </div>
      {list.error ? (
        <ErrorAlert error={list.error} onRetry={list.reload} />
      ) : list.loading && !list.data ? (
        <Loading />
      ) : !list.data?.data.length ? (
        <div className="card">
          <Empty title="No quizzes yet">Check back soon.</Empty>
        </div>
      ) : (
        <>
          <div className="grid-3">
            {list.data.data.map((q) => (
              <div className="card stack sm" key={q.id}>
                <div className="row between">
                  {q.category && <span className="badge blue">{q.category.name}</span>}
                  {q.myBestScorePercent !== null && (
                    <span className={`badge ${q.myBestScorePercent >= q.passMarkPercent ? 'green' : 'amber'}`}>Best {q.myBestScorePercent}%</span>
                  )}
                </div>
                <h3 style={{ fontSize: 18 }}>{q.title}</h3>
                {q.description && <p className="lead">{q.description}</p>}
                <p className="small muted">
                  {q.questionCount} questions · pass mark {q.passMarkPercent}%{q.myAttemptCount ? ` · ${q.myAttemptCount} attempt${q.myAttemptCount === 1 ? '' : 's'}` : ''}
                </p>
                <Link className="btn" to={`/quizzes/${q.id}`} style={{ marginTop: 8 }}>
                  {q.myAttemptCount ? 'Try again' : 'Start quiz'}
                </Link>
              </div>
            ))}
          </div>
          <Pagination meta={list.data.meta} onPage={(p) => setParams({ ...(category ? { category } : {}), page: String(p) })} />
        </>
      )}
    </div>
  );
}

/** Light top nav used on the quiz screen (design screen 4). */
function QuizNav() {
  const { user } = useAuth();
  return (
    <header className="lightnav">
      <Logo light />
      <div className="row">
        <Link to="/quizzes" className="btn ghost sm">
          All quizzes
        </Link>
        {user ? (
          <Link to="/dashboard" className="row" style={{ gap: 8, color: 'var(--navy)', fontWeight: 500 }}>
            <span className="avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
            {user.displayName}
          </Link>
        ) : (
          <Link to="/login" className="btn outline sm">
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}

export function QuizTakePage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const quiz = useFetch((s) => api.get<{ data: Quiz }>(`/quizzes/${id}`, undefined, s), [id]);
  const progress = useFetch((s) => (user ? api.get<{ data: Progress }>('/me/progress', undefined, s) : Promise.resolve(null)), [user?.id]);
  const q = quiz.data?.data;
  useDocumentTitle(q?.title ?? 'Quiz');

  const startedAt = useRef(new Date().toISOString());
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [result, setResult] = useState<AttemptResult | null>(null);

  const submit = useAction(async () => {
    const body = { answers: q!.questions.map((x) => ({ questionId: x.id, optionIds: answers[x.id] ?? [] })), startedAt: startedAt.current };
    return (await api.post<{ data: AttemptResult }>(`/quizzes/${id}/attempts`, body)).data;
  });
  // QUIZ_INCOMPLETE lists the missing questionIds in details (§6.3).
  useEffect(() => {
    if (submit.error?.code === 'QUIZ_INCOMPLETE') setMissing(submit.error.details?.map((d) => d.field) ?? []);
  }, [submit.error]);

  if (quiz.error)
    return (
      <>
        <QuizNav />
        <div className="page-narrow">{quiz.error.status === 404 ? <Empty title="Quiz not found">It may have been archived. <Link to="/quizzes">See all quizzes</Link>.</Empty> : <ErrorAlert error={quiz.error} onRetry={quiz.reload} />}</div>
      </>
    );
  if (!q)
    return (
      <>
        <QuizNav />
        <Loading />
      </>
    );

  const restart = () => {
    setAnswers({});
    setIdx(0);
    setResult(null);
    setMissing([]);
    startedAt.current = new Date().toISOString();
    window.scrollTo(0, 0);
  };

  const question = q.questions[idx];
  const total = q.questions.length;
  const chosen = answers[question?.id] ?? [];
  const multi = question?.type === 'MULTIPLE_CHOICE';
  const toggle = (optId: string) => {
    setAnswers((a) => {
      const cur = a[question.id] ?? [];
      const next = multi ? (cur.includes(optId) ? cur.filter((x) => x !== optId) : [...cur, optId]) : [optId];
      return { ...a, [question.id]: next };
    });
    setMissing((m) => m.filter((x) => x !== question.id));
  };

  const finish = async () => {
    // All questions are required (§6.3); jump to the first unanswered one.
    const unanswered = q.questions.filter((x) => !(answers[x.id]?.length)).map((x) => x.id);
    if (unanswered.length) {
      setMissing(unanswered);
      setIdx(q.questions.findIndex((x) => x.id === unanswered[0]));
      return;
    }
    const r = await submit.run();
    if (r) {
      setResult(r);
      window.scrollTo(0, 0);
    }
  };

  const p = progress.data?.data;

  return (
    <div style={{ minHeight: '100vh' }}>
      <QuizNav />
      <main id="main" className="container page">
        <div className="split-2-1">
          {result ? (
            <AttemptResultView result={result} title={q.title} onRetry={restart} onDone={() => nav('/quizzes')} />
          ) : (
            <section className="card stack lg" aria-labelledby="q-text">
              <div>
                <div className="row between">
                  <h1 style={{ fontSize: 18, fontWeight: 600 }}>{q.title}</h1>
                  <span className="muted small">
                    Question {idx + 1} of {total}
                  </span>
                </div>
                <div style={{ marginTop: 12 }}>
                  <ProgressBar value={idx + 1} max={total} label="Quiz progress" />
                </div>
              </div>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }} className="stack">
                <legend id="q-text" style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.3, marginBottom: 6 }}>
                  {question.text}
                </legend>
                {question.imageUrl && <img src={question.imageUrl} alt="" style={{ maxWidth: '100%', borderRadius: 10 }} />}
                <p className="muted">{multi ? 'Select all that apply.' : question.type === 'TRUE_FALSE' ? 'True or false?' : 'Choose one answer.'}</p>
                {missing.includes(question.id) && (
                  <p className="err" role="alert" style={{ color: 'var(--high)', fontWeight: 500 }}>
                    Please answer this question.
                  </p>
                )}
                <div className="stack sm">
                  {question.options.map((o) => {
                    const on = chosen.includes(o.id);
                    return (
                      <label key={o.id} className={`option${on ? ' on' : ''}`}>
                        <input type={multi ? 'checkbox' : 'radio'} name={question.id} checked={on} onChange={() => toggle(o.id)} />
                        <span>{o.text}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <ActionFeedback action={submit} />
              <div className="row between">
                <button className="btn outline" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>
                  Back
                </button>
                {idx < total - 1 ? (
                  <button className="btn" onClick={() => setIdx(idx + 1)}>
                    Next question
                  </button>
                ) : (
                  <button className="btn" onClick={finish} disabled={submit.blocked}>
                    {submit.busy ? 'Submitting…' : 'Submit answers'}
                  </button>
                )}
              </div>
              {missing.length > 0 && <p className="small muted">{missing.length} question{missing.length === 1 ? '' : 's'} still need an answer.</p>}
            </section>
          )}

          <aside className="card stack">
            <h2 style={{ fontSize: 18 }}>My progress</h2>
            {user && p ? (
              <>
                <ProgressRow label="Articles read" value={`${p.articlesRead} / ${p.articlesTotal}`} />
                <ProgressRow label="Quizzes passed" value={`${p.quizzesPassed} / ${p.quizzesTotal}`} />
                <ProgressRow label="Average score" value={p.averageScorePercent !== null ? `${p.averageScorePercent}%` : '—'} />
                {p.firstAttemptAveragePercent !== null && p.latestAttemptAveragePercent !== null && (
                  <div className="alert info small">
                    {p.latestAttemptAveragePercent > p.firstAttemptAveragePercent
                      ? `You improved from ${p.firstAttemptAveragePercent}% to ${p.latestAttemptAveragePercent}% on your latest attempts.`
                      : `Your latest attempts average ${p.latestAttemptAveragePercent}%. Keep practising!`}
                  </div>
                )}
              </>
            ) : user ? (
              <Loading />
            ) : (
              <p className="lead">
                <Link to="/login">Sign in</Link> to save your scores and track your progress.
              </p>
            )}
            {!result && (
              <div className="stack sm">
                <span className="small muted">Answered</span>
                <div className="row" style={{ gap: 6 }}>
                  {q.questions.map((x, i) => (
                    <button
                      key={x.id}
                      onClick={() => setIdx(i)}
                      aria-label={`Question ${i + 1}${answers[x.id]?.length ? ', answered' : ''}`}
                      className="btn sm"
                      style={{
                        minHeight: 32,
                        width: 32,
                        padding: 0,
                        background: i === idx ? 'var(--navy)' : answers[x.id]?.length ? 'var(--blue)' : '#fff',
                        color: i === idx || answers[x.id]?.length ? '#fff' : missing.includes(x.id) ? 'var(--high)' : 'var(--muted)',
                        borderColor: missing.includes(x.id) ? 'var(--high)' : i === idx ? 'var(--navy)' : answers[x.id]?.length ? 'var(--blue)' : 'var(--line)',
                      }}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

function ProgressRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="row between">
      <span className="muted">{label}</span>
      <b>{value}</b>
    </div>
  );
}

/** Per-question feedback from the attempt response (§6.3). Used after submit and in attempt history. */
export function AttemptResultView({ result, title, onRetry, onDone }: { result: AttemptResult; title?: string; onRetry?: () => void; onDone?: () => void }) {
  const { user } = useAuth();
  const items = useMemo(() => result.results, [result]);
  return (
    <section className="stack lg" aria-live="polite">
      <div className={`card risk-banner ${result.passed ? 'LOW' : 'MEDIUM'}`} style={{ borderRadius: 14 }}>
        <QuizIcon size={28} />
        <div style={{ flex: 1 }}>
          <h2>
            {result.passed ? 'You passed!' : 'Not quite yet'} · {result.scorePercent}%
          </h2>
          <p>
            {title ? `${title}: ` : ''}
            {result.correctCount} of {result.totalCount} correct. {result.passed ? 'Great work.' : 'Review the explanations below and try again.'}
          </p>
          <p className="small" style={{ marginTop: 6 }}>
            Completed {fmtDateTime(result.completedAt)}
          </p>
        </div>
      </div>
      {!result.saved && !user && (
        <div className="alert info">
          <span>
            <Link to="/login">Sign in</Link> to save your scan history and track your progress.
          </span>
        </div>
      )}
      {items.map((r, i) => (
        <div className="card stack sm" key={r.questionId}>
          <div className="row between">
            <span className="small muted">Question {i + 1}</span>
            {r.correct ? (
              <span className="badge green">
                <CheckIcon size={12} /> Correct
              </span>
            ) : (
              <span className="badge red">
                <XIcon size={12} /> Incorrect
              </span>
            )}
          </div>
          <h3 style={{ fontSize: 17 }}>{r.questionText}</h3>
          <div className="stack sm">
            {r.options.map((o) => {
              const isCorrect = r.correctOptionIds.includes(o.id);
              const picked = r.selectedOptionIds.includes(o.id);
              return (
                <div key={o.id} className={`option static${isCorrect ? ' correct' : picked ? ' wrong' : ''}`}>
                  {isCorrect ? <CheckIcon size={18} color="#1E7B34" /> : picked ? <XIcon size={18} color="#B3261E" /> : <span style={{ width: 18 }} />}
                  <span style={{ flex: 1 }}>{o.text}</span>
                  {picked && <span className="small muted">Your answer</span>}
                </div>
              );
            })}
          </div>
          {r.explanation && (
            <p className="lead">
              <b>Why: </b>
              {r.explanation}
            </p>
          )}
        </div>
      ))}
      {(onRetry || onDone) && (
        <div className="row">
          {onRetry && (
            <button className="btn" onClick={onRetry}>
              Try again
            </button>
          )}
          {onDone && (
            <button className="btn outline" onClick={onDone}>
              Back to quizzes
            </button>
          )}
        </div>
      )}
    </section>
  );
}
