import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/Icons';
import { ActionFeedback, Confirm, Empty, ErrorAlert, Field, Loading, Pagination, StatusBadge, SubmitButton, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../../lib/hooks';
import type { AdminQuiz, AdminQuizQuestionInput, Paged, QuestionType } from '../../lib/types';
import { AdminHeader, SearchBox, Select, useListParams } from './common';
import { ImageUpload, StatusActions, useAdminCategories } from './Content';

export function AdminQuizzesPage() {
  useDocumentTitle('Quizzes');
  const nav = useNavigate();
  const lp = useListParams();
  const cats = useAdminCategories();
  const status = lp.get('status');
  const category = lp.get('category');
  const q = lp.get('q');
  const list = useFetch((s) => api.get<Paged<AdminQuiz>>('/admin/quizzes', { status, category, q, page: lp.page }, s), [status, category, q, lp.page]);
  return (
    <div className="stack lg">
      <AdminHeader title="Quizzes" sub="Build quizzes with single choice, multiple choice and true/false questions.">
        <Link className="btn" to="/admin/quizzes/new">
          New quiz
        </Link>
      </AdminHeader>
      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} placeholder="Title" />
          <Select id="q-st" label="Status" value={status} onChange={(v) => lp.set('status', v)} options={[['', 'All statuses'], ['DRAFT', 'Draft'], ['PUBLISHED', 'Published'], ['ARCHIVED', 'Archived']]} />
          <Select id="q-cat" label="Category" value={category} onChange={(v) => lp.set('category', v)} options={[['', 'All categories'], ...((cats.data?.data.map((c) => [c.slug, c.name]) ?? []) as [string, string][])]} />
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No quizzes found" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Category</th>
                    <th>Questions</th>
                    <th>Attempts</th>
                    <th>Pass mark</th>
                    <th>Status</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((x) => (
                    <tr key={x.id} className="clickable" onClick={() => nav(`/admin/quizzes/${x.id}`)}>
                      <td className="strong">{x.title}</td>
                      <td>{x.category?.name}</td>
                      <td>{x.questionCount}</td>
                      <td>{x.attemptCount}</td>
                      <td>{x.passMarkPercent}%</td>
                      <td>
                        <StatusBadge status={x.status} />
                      </td>
                      <td className="muted">{fmtDateTime(x.updatedAt)}</td>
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

interface QuizForm {
  title: string;
  description: string;
  categoryId: string;
  passMarkPercent: number;
  questions: AdminQuizQuestionInput[];
}

const newQuestion = (type: QuestionType = 'SINGLE_CHOICE'): AdminQuizQuestionInput =>
  type === 'TRUE_FALSE'
    ? { type, text: '', imageUrl: null, explanation: '', options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] }
    : { type, text: '', imageUrl: null, explanation: '', options: [{ text: '', isCorrect: true }, { text: '', isCorrect: false }, { text: '', isCorrect: false }] };

/** Client-side checks mirroring §8.4 validation. */
function validate(f: QuizForm): string[] {
  const errs: string[] = [];
  if (f.title.trim().length < 2) errs.push('Give the quiz a title.');
  if (!f.categoryId) errs.push('Choose a category.');
  if (!f.questions.length) errs.push('Add at least one question.');
  f.questions.forEach((q, i) => {
    const n = `Question ${i + 1}`;
    if (!q.text.trim()) errs.push(`${n}: enter the question text.`);
    if (q.options.length < 2 || q.options.length > 6) errs.push(`${n}: needs 2 to 6 options.`);
    if (q.options.some((o) => !o.text.trim())) errs.push(`${n}: every option needs text.`);
    const correct = q.options.filter((o) => o.isCorrect).length;
    if (q.type === 'MULTIPLE_CHOICE' ? correct < 1 : correct !== 1) errs.push(`${n}: ${q.type === 'MULTIPLE_CHOICE' ? 'mark at least one correct option' : 'mark exactly one correct option'}.`);
  });
  return errs;
}

export function QuizEditPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  useDocumentTitle(isNew ? 'New quiz' : 'Edit quiz');
  const nav = useNavigate();
  const toast = useToast();
  const cats = useAdminCategories();
  const existing = useFetch((s) => (isNew ? Promise.resolve(null) : api.get<{ data: AdminQuiz }>(`/admin/quizzes/${id}`, undefined, s)), [id]);
  const [f, setF] = useState<QuizForm | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  const [del, setDel] = useState(false);

  const load = (q: AdminQuiz) =>
    setF({
      title: q.title,
      description: q.description ?? '',
      categoryId: q.category?.id ?? '',
      passMarkPercent: q.passMarkPercent,
      questions: q.questions.map((x) => ({ ...x, explanation: x.explanation ?? '' })),
    });

  useEffect(() => {
    if (f) return;
    if (isNew && cats.data) setF({ title: '', description: '', categoryId: cats.data.data[0]?.id ?? '', passMarkPercent: 70, questions: [newQuestion()] });
    if (!isNew && existing.data) load(existing.data.data);
  }, [isNew, cats.data, existing.data, f]);

  const save = useAction(async () => {
    const body = {
      title: f!.title.trim(),
      description: f!.description.trim(),
      categoryId: f!.categoryId,
      passMarkPercent: Number(f!.passMarkPercent),
      questions: f!.questions.map((q) => ({
        ...(q.id ? { id: q.id } : {}),
        type: q.type,
        text: q.text.trim(),
        imageUrl: q.imageUrl || null,
        explanation: q.explanation?.trim() ?? '',
        options: q.options.map((o) => ({ ...(o.id ? { id: o.id } : {}), text: o.text.trim(), isCorrect: o.isCorrect })),
      })),
    };
    return isNew ? (await api.post<{ data: AdminQuiz }>('/admin/quizzes', body)).data : (await api.put<{ data: AdminQuiz }>(`/admin/quizzes/${id}`, body)).data;
  });

  if (existing.error) return <ErrorAlert error={existing.error} onRetry={existing.reload} />;
  if (!f) return <Loading />;
  const quiz = existing.data?.data;
  const set = (p: Partial<QuizForm>) => setF({ ...f, ...p });
  const setQ = (i: number, p: Partial<AdminQuizQuestionInput>) => set({ questions: f.questions.map((q, j) => (j === i ? { ...q, ...p } : q)) });
  const move = (i: number, d: -1 | 1) => {
    const qs = [...f.questions];
    [qs[i], qs[i + d]] = [qs[i + d], qs[i]];
    set({ questions: qs });
  };

  return (
    <div className="stack lg" style={{ maxWidth: 960 }}>
      <Link to="/admin/quizzes" className="btn ghost" style={{ marginLeft: -14, alignSelf: 'flex-start' }}>
        <ArrowLeftIcon size={18} /> All quizzes
      </Link>
      <AdminHeader
        title={isNew ? 'New quiz' : f.title || 'Edit quiz'}
        sub={quiz ? <>Status: <StatusBadge status={quiz.status} /> · {quiz.attemptCount ?? 0} attempts · updated {fmtDateTime(quiz.updatedAt)}</> : 'Saved as a draft. Publish when ready.'}
      >
        {quiz && <StatusActions status={quiz.status} base={`/admin/quizzes/${quiz.id}`} onChanged={existing.reload} />}
      </AdminHeader>
      {quiz && (quiz.attemptCount ?? 0) > 0 && (
        <div className="alert info">
          <span>This quiz has attempts. Saving changes creates a new internal version; past attempts keep their original scores.</span>
        </div>
      )}

      <form
        className="stack lg"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const v = validate(f);
          setErrs(v);
          if (v.length) return window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
          const r = await save.run();
          if (r) {
            toast(isNew ? 'Quiz created as a draft.' : 'Quiz saved.');
            if (isNew) nav(`/admin/quizzes/${r.id}`, { replace: true });
            else {
              existing.setData({ data: r });
              load(r);
            }
          }
        }}
      >
        <section className="card stack">
          <Field label="Title" htmlFor="qz-title" error={save.fields.title}>
            <input id="qz-title" className="input" value={f.title} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="Description" htmlFor="qz-desc" error={save.fields.description} hint="e.g. 10 questions · about 5 minutes">
            <input id="qz-desc" className="input" value={f.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <div className="grid-2">
            <Field label="Category" htmlFor="qz-cat" error={save.fields.categoryId}>
              <select id="qz-cat" className="select" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                {cats.data?.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Pass mark (%)" htmlFor="qz-pass" error={save.fields.passMarkPercent}>
              <input id="qz-pass" className="input" type="number" min={1} max={100} value={f.passMarkPercent} onChange={(e) => set({ passMarkPercent: Number(e.target.value) })} />
            </Field>
          </div>
        </section>

        {f.questions.map((q, i) => (
          <section className="q-editor" key={q.id ?? `new-${i}`} aria-label={`Question ${i + 1}`}>
            <div className="row between">
              <b>Question {i + 1}</b>
              <div className="row" style={{ gap: 4 }}>
                <button type="button" className="btn ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  ↑
                </button>
                <button type="button" className="btn ghost sm" disabled={i === f.questions.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                  ↓
                </button>
                <button type="button" className="btn ghost sm" style={{ color: 'var(--high)' }} disabled={f.questions.length <= 1} onClick={() => set({ questions: f.questions.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              </div>
            </div>
            <div className="grid-2">
              <Field label="Type" htmlFor={`qt-${i}`}>
                <select
                  id={`qt-${i}`}
                  className="select"
                  value={q.type}
                  onChange={(e) => {
                    const t = e.target.value as QuestionType;
                    if (t === 'TRUE_FALSE') setQ(i, { type: t, options: newQuestion('TRUE_FALSE').options });
                    else if (t === 'SINGLE_CHOICE') {
                      const first = q.options.findIndex((o) => o.isCorrect);
                      setQ(i, { type: t, options: q.options.map((o, j) => ({ ...o, isCorrect: j === Math.max(0, first) })) });
                    } else setQ(i, { type: t });
                  }}
                >
                  <option value="SINGLE_CHOICE">Single choice</option>
                  <option value="MULTIPLE_CHOICE">Multiple choice (select all that apply)</option>
                  <option value="TRUE_FALSE">True / false</option>
                </select>
              </Field>
              <div className="field">
                <span className="label">Image (optional)</span>
                {q.imageUrl ? (
                  <div className="row">
                    <img src={q.imageUrl} alt="" style={{ height: 44, borderRadius: 6 }} />
                    <button type="button" className="btn ghost sm" onClick={() => setQ(i, { imageUrl: null })}>
                      Remove
                    </button>
                  </div>
                ) : (
                  <ImageUpload small label="Upload image" onUploaded={(url) => setQ(i, { imageUrl: url })} />
                )}
              </div>
            </div>
            <Field label="Question" htmlFor={`qq-${i}`}>
              <textarea id={`qq-${i}`} className="textarea" style={{ minHeight: 60 }} value={q.text} onChange={(e) => setQ(i, { text: e.target.value })} />
            </Field>
            <div className="stack sm">
              <span className="label">Options · {q.type === 'MULTIPLE_CHOICE' ? 'tick every correct option' : 'choose the correct option'}</span>
              {q.options.map((o, oi) => (
                <div className="opt-row" key={o.id ?? oi}>
                  <input
                    type={q.type === 'MULTIPLE_CHOICE' ? 'checkbox' : 'radio'}
                    name={`correct-${i}`}
                    aria-label={`Option ${oi + 1} is correct`}
                    checked={o.isCorrect}
                    style={{ width: 18, height: 18, accentColor: 'var(--low)' }}
                    onChange={(e) =>
                      setQ(i, {
                        options: q.options.map((x, j) => (q.type === 'MULTIPLE_CHOICE' ? (j === oi ? { ...x, isCorrect: e.target.checked } : x) : { ...x, isCorrect: j === oi })),
                      })
                    }
                  />
                  <input
                    className="input"
                    aria-label={`Option ${oi + 1}`}
                    value={o.text}
                    disabled={q.type === 'TRUE_FALSE'}
                    onChange={(e) => setQ(i, { options: q.options.map((x, j) => (j === oi ? { ...x, text: e.target.value } : x)) })}
                  />
                  {q.type !== 'TRUE_FALSE' ? (
                    <button type="button" className="btn ghost sm" disabled={q.options.length <= 2} onClick={() => setQ(i, { options: q.options.filter((_, j) => j !== oi) })}>
                      Remove
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
              {q.type !== 'TRUE_FALSE' && q.options.length < 6 && (
                <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setQ(i, { options: [...q.options, { text: '', isCorrect: false }] })}>
                  + Add option
                </button>
              )}
            </div>
            <Field label="Explanation (shown after answering)" htmlFor={`qe-${i}`}>
              <textarea id={`qe-${i}`} className="textarea" style={{ minHeight: 60 }} value={q.explanation ?? ''} onChange={(e) => setQ(i, { explanation: e.target.value })} />
            </Field>
          </section>
        ))}
        <button type="button" className="btn outline" style={{ alignSelf: 'flex-start' }} onClick={() => set({ questions: [...f.questions, newQuestion()] })}>
          + Add question
        </button>

        {errs.length > 0 && (
          <div className="alert error" role="alert">
            <ul className="bullets">
              {errs.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        {save.error?.details && save.error.details.length > 0 && (
          <div className="alert error">
            <ul className="bullets">
              {save.error.details.map((d, i) => (
                <li key={i}>
                  <span className="mono small">{d.field}</span>: {d.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <ActionFeedback action={save} />
        <div className="row between">
          {quiz?.status === 'DRAFT' ? (
            <button type="button" className="btn danger outline" onClick={() => setDel(true)}>
              Delete draft
            </button>
          ) : (
            <span />
          )}
          <SubmitButton action={save}>{isNew ? 'Create draft' : 'Save changes'}</SubmitButton>
        </div>
      </form>
      {del && (
        <Confirm
          title="Delete this draft quiz?"
          message="Quizzes that have been taken can't be deleted; archive them instead."
          confirmLabel="Delete"
          danger
          onClose={() => setDel(false)}
          onConfirm={async () => {
            await api.del(`/admin/quizzes/${id}`);
            toast('Quiz deleted.');
            nav('/admin/quizzes');
          }}
        />
      )}
    </div>
  );
}
