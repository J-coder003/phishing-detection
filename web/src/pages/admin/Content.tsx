import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/Icons';
import { ActionFeedback, Confirm, Empty, ErrorAlert, Field, Loading, Modal, Pagination, StatusBadge, SubmitButton, errText, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime, slugify } from '../../lib/format';
import { useAction, useDocumentTitle, useFetch } from '../../lib/hooks';
import type { AdminArticle, AdminQuiz, Category, ContentStatus, Paged } from '../../lib/types';
import { AdminHeader, SearchBox, Select, useListParams } from './common';

export function useAdminCategories() {
  return useFetch((s) => api.get<{ data: Category[] }>('/admin/categories', undefined, s), []);
}

const STATUS_OPTS: [string, string][] = [
  ['', 'All statuses'],
  ['DRAFT', 'Draft'],
  ['PUBLISHED', 'Published'],
  ['ARCHIVED', 'Archived'],
];

/** Buttons for the allowed status transitions (§8.2). */
export function StatusActions({ status, base, onChanged }: { status: ContentStatus; base: string; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async (action: 'publish' | 'unpublish' | 'archive') => {
    setBusy(true);
    try {
      await api.post(`${base}/${action}`);
      toast({ publish: 'Published.', unpublish: 'Moved back to draft.', archive: 'Archived.' }[action]);
      onChanged();
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {status !== 'PUBLISHED' && (
        <button className="btn" disabled={busy} onClick={() => go('publish')}>
          Publish
        </button>
      )}
      {status === 'PUBLISHED' && (
        <button className="btn outline" disabled={busy} onClick={() => go('unpublish')}>
          Unpublish
        </button>
      )}
      {status !== 'ARCHIVED' && (
        <button className="btn outline" disabled={busy} onClick={() => go('archive')}>
          Archive
        </button>
      )}
    </>
  );
}

/* ═════════ Categories ═════════ */

export function CategoriesPage() {
  useDocumentTitle('Categories');
  const toast = useToast();
  const cats = useAdminCategories();
  const [edit, setEdit] = useState<Partial<Category> | null>(null);
  const [del, setDel] = useState<Category | null>(null);
  return (
    <div className="stack lg">
      <AdminHeader title="Categories" sub="Topics that group articles and quizzes.">
        <button className="btn" onClick={() => setEdit({})}>
          Add category
        </button>
      </AdminHeader>
      <div className="card">
        {cats.error ? (
          <ErrorAlert error={cats.error} onRetry={cats.reload} />
        ) : !cats.data ? (
          <Loading />
        ) : !cats.data.data.length ? (
          <Empty title="No categories yet" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Name</th>
                  <th>Slug</th>
                  <th>Articles</th>
                  <th>Quizzes</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {cats.data.data.map((c) => (
                  <tr key={c.id}>
                    <td>{c.sortOrder}</td>
                    <td>
                      <b>{c.name}</b>
                      {c.description && <div className="small muted">{c.description}</div>}
                    </td>
                    <td className="mono">{c.slug}</td>
                    <td>{c.articleCount}</td>
                    <td>{c.quizCount ?? '—'}</td>
                    <td className="actions">
                      <button className="btn ghost sm" onClick={() => setEdit(c)}>
                        Edit
                      </button>
                      <button className="btn ghost sm" onClick={() => setDel(c)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && (
        <CategoryDialog
          cat={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            toast('Category saved.');
            cats.reload();
          }}
        />
      )}
      {del && (
        <Confirm
          title={`Delete ${del.name}?`}
          message="Categories that still have articles or quizzes can't be deleted. Move or delete that content first."
          confirmLabel="Delete"
          danger
          onClose={() => setDel(null)}
          onConfirm={async () => {
            await api.del(`/admin/categories/${del.id}`);
            toast('Category deleted.');
            cats.reload();
          }}
        />
      )}
    </div>
  );
}

function CategoryDialog({ cat, onClose, onSaved }: { cat: Partial<Category>; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: cat.name ?? '', slug: cat.slug ?? '', description: cat.description ?? '', sortOrder: cat.sortOrder ?? 0 });
  const save = useAction(async () => {
    const body = { name: f.name.trim(), ...(f.slug.trim() ? { slug: f.slug.trim() } : {}), description: f.description.trim() || null, sortOrder: Number(f.sortOrder) };
    return cat.id ? api.patch(`/admin/categories/${cat.id}`, body) : api.post('/admin/categories', body);
  });
  return (
    <Modal title={cat.id ? 'Edit category' : 'New category'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await save.run()) onSaved();
        }}
      >
        <Field label="Name" htmlFor="c-name" error={save.fields.name}>
          <input id="c-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Slug" htmlFor="c-slug" error={save.fields.slug ?? (save.error?.code === 'SLUG_TAKEN' ? save.error.message : undefined)} hint="Leave blank to generate it from the name.">
          <input id="c-slug" className="input mono" value={f.slug} placeholder={slugify(f.name)} onChange={(e) => setF({ ...f, slug: e.target.value })} />
        </Field>
        <Field label="Description" htmlFor="c-desc" error={save.fields.description}>
          <textarea id="c-desc" className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Sort order" htmlFor="c-order" error={save.fields.sortOrder}>
          <input id="c-order" className="input" type="number" min={0} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) })} />
        </Field>
        {save.error?.code !== 'SLUG_TAKEN' && <ActionFeedback action={save} />}
        <div className="row end">
          <button type="button" className="btn outline" onClick={onClose}>
            Cancel
          </button>
          <SubmitButton action={save}>Save</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

/* ═════════ Articles ═════════ */

export function AdminArticlesPage() {
  useDocumentTitle('Articles');
  const nav = useNavigate();
  const lp = useListParams();
  const cats = useAdminCategories();
  const status = lp.get('status');
  const category = lp.get('category');
  const q = lp.get('q');
  const list = useFetch((s) => api.get<Paged<AdminArticle>>('/admin/articles', { status, category, q, page: lp.page }, s), [status, category, q, lp.page]);
  return (
    <div className="stack lg">
      <AdminHeader title="Articles" sub="Awareness content. New articles start as drafts.">
        <Link className="btn" to="/admin/articles/new">
          New article
        </Link>
      </AdminHeader>
      <div className="card">
        <div className="filters">
          <SearchBox value={q} onSearch={(v) => lp.set('q', v)} placeholder="Title or summary" />
          <Select id="a-st" label="Status" value={status} onChange={(v) => lp.set('status', v)} options={STATUS_OPTS} />
          <Select id="a-cat" label="Category" value={category} onChange={(v) => lp.set('category', v)} options={[['', 'All categories'], ...((cats.data?.data.map((c) => [c.slug, c.name]) ?? []) as [string, string][])]} />
        </div>
        {list.error ? (
          <ErrorAlert error={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <Loading />
        ) : !list.data?.data.length ? (
          <Empty title="No articles found" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.data.map((a) => (
                    <tr key={a.id} className="clickable" onClick={() => nav(`/admin/articles/${a.id}`)}>
                      <td>
                        <b>{a.title}</b>
                        <div className="small muted mono">/{a.slug}</div>
                      </td>
                      <td>{a.category.name}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                      <td className="muted">
                        {fmtDateTime(a.updatedAt)}
                        {a.updatedBy && <div className="small">by {a.updatedBy.displayName}</div>}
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

interface ArticleForm {
  title: string;
  slug: string;
  summary: string;
  body: string;
  categoryId: string;
  coverImageUrl: string | null;
  relatedQuizId: string | null;
}

export function ArticleEditPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  useDocumentTitle(isNew ? 'New article' : 'Edit article');
  const nav = useNavigate();
  const toast = useToast();
  const cats = useAdminCategories();
  const quizzes = useFetch((s) => api.get<Paged<AdminQuiz>>('/admin/quizzes', { pageSize: 100 }, s), []);
  const existing = useFetch((s) => (isNew ? Promise.resolve(null) : api.get<{ data: AdminArticle }>(`/admin/articles/${id}`, undefined, s)), [id]);
  const [f, setF] = useState<ArticleForm | null>(null);
  const [slugTouched, setSlugTouched] = useState(!isNew);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [del, setDel] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (f) return;
    if (isNew && cats.data) setF({ title: '', slug: '', summary: '', body: '', categoryId: cats.data.data[0]?.id ?? '', coverImageUrl: null, relatedQuizId: null });
    if (!isNew && existing.data) {
      const a = existing.data.data;
      setF({ title: a.title, slug: a.slug, summary: a.summary, body: a.body, categoryId: a.category.id ?? '', coverImageUrl: a.coverImageUrl, relatedQuizId: a.relatedQuizId });
    }
  }, [isNew, cats.data, existing.data, f]);

  const save = useAction(async () => {
    const body = { ...f!, title: f!.title.trim(), slug: f!.slug.trim(), summary: f!.summary.trim() };
    return isNew ? (await api.post<{ data: AdminArticle }>('/admin/articles', body)).data : (await api.patch<{ data: AdminArticle }>(`/admin/articles/${id}`, body)).data;
  });

  if (existing.error) return <ErrorAlert error={existing.error} onRetry={existing.reload} />;
  if (!f) return <Loading />;
  const a = existing.data?.data;
  const set = (p: Partial<ArticleForm>) => setF({ ...f, ...p });
  const fe = (k: string) => save.fields[k] ?? (k === 'slug' && save.error?.code === 'SLUG_TAKEN' ? save.error.message : undefined);

  const insertImage = (url: string) => {
    const el = bodyRef.current;
    const md = `\n![Describe the image](${url})\n`;
    const pos = el?.selectionStart ?? f.body.length;
    set({ body: f.body.slice(0, pos) + md + f.body.slice(pos) });
  };

  return (
    <div className="stack lg" style={{ maxWidth: 960 }}>
      <Link to="/admin/articles" className="btn ghost" style={{ marginLeft: -14, alignSelf: 'flex-start' }}>
        <ArrowLeftIcon size={18} /> All articles
      </Link>
      <AdminHeader
        title={isNew ? 'New article' : f.title || 'Edit article'}
        sub={a ? <>Status: <StatusBadge status={a.status} /> · updated {fmtDateTime(a.updatedAt)}{a.updatedBy ? ` by ${a.updatedBy.displayName}` : ''}</> : 'Saved as a draft. Publish when ready.'}
      >
        {a && (
          <StatusActions
            status={a.status}
            base={`/admin/articles/${a.id}`}
            onChanged={() => {
              existing.reload();
            }}
          />
        )}
        {a?.status === 'PUBLISHED' && (
          <Link className="btn ghost" to={`/articles/${a.slug}`} target="_blank">
            View live
          </Link>
        )}
      </AdminHeader>

      <form
        className="stack lg"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await save.run();
          if (r) {
            toast(isNew ? 'Draft created.' : 'Article saved.');
            if (isNew) nav(`/admin/articles/${r.id}`, { replace: true });
            else existing.setData({ data: r });
          }
        }}
      >
        <section className="card stack">
          <Field label="Title" htmlFor="a-title" error={fe('title')}>
            <input
              id="a-title"
              className="input"
              value={f.title}
              onChange={(e) => set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })}
            />
          </Field>
          <div className="grid-2">
            <Field label="Slug (URL)" htmlFor="a-slug" error={fe('slug')}>
              <input
                id="a-slug"
                className="input mono"
                value={f.slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  set({ slug: e.target.value });
                }}
              />
            </Field>
            <Field label="Category" htmlFor="a-cat" error={fe('categoryId')}>
              <select id="a-cat" className="select" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                {cats.data?.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Summary" htmlFor="a-sum" error={fe('summary')} hint="One or two sentences shown on article cards.">
            <textarea id="a-sum" className="textarea" style={{ minHeight: 70 }} value={f.summary} onChange={(e) => set({ summary: e.target.value })} />
          </Field>
          <div className="grid-2">
            <div className="field">
              <span className="label">Cover image</span>
              {f.coverImageUrl ? (
                <div className="stack sm">
                  <img src={f.coverImageUrl} alt="Cover preview" style={{ width: '100%', borderRadius: 10, aspectRatio: '16/7', objectFit: 'cover' }} />
                  <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => set({ coverImageUrl: null })}>
                    Remove cover
                  </button>
                </div>
              ) : (
                <ImageUpload onUploaded={(url) => set({ coverImageUrl: url })} label="Upload cover" />
              )}
              {fe('coverImageUrl') && <span className="err">{fe('coverImageUrl')}</span>}
            </div>
            <Field label="Related quiz (optional)" htmlFor="a-quiz" error={fe('relatedQuizId')} hint="Shown as a “Test yourself” button when the quiz is published.">
              <select id="a-quiz" className="select" value={f.relatedQuizId ?? ''} onChange={(e) => set({ relatedQuizId: e.target.value || null })}>
                <option value="">None</option>
                {quizzes.data?.data.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title} ({q.status.toLowerCase()})
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </section>

        <section className="card stack">
          <div className="row between">
            <div className="tabs" style={{ marginBottom: 0, borderBottom: 0 }}>
              <button type="button" className={tab === 'write' ? 'active' : ''} onClick={() => setTab('write')}>
                Write
              </button>
              <button type="button" className={tab === 'preview' ? 'active' : ''} onClick={() => setTab('preview')}>
                Preview
              </button>
            </div>
            <ImageUpload onUploaded={insertImage} label="Insert image" small />
          </div>
          {tab === 'write' ? (
            <Field label="Body (Markdown)" htmlFor="a-body" error={fe('body')} hint="Use ## for headings, - for lists, **bold**. Raw HTML is not rendered.">
              <textarea id="a-body" ref={bodyRef} className="textarea code" value={f.body} onChange={(e) => set({ body: e.target.value })} />
            </Field>
          ) : (
            <div className="prose" style={{ minHeight: 320, border: '1px solid var(--line)', borderRadius: 10, padding: 20 }}>
              {f.body.trim() ? <Markdown>{f.body}</Markdown> : <p className="muted">Nothing to preview yet.</p>}
            </div>
          )}
        </section>

        <ActionFeedback action={save} />
        <div className="row between">
          {a?.status === 'DRAFT' ? (
            <button type="button" className="btn danger outline" onClick={() => setDel(true)}>
              Delete draft
            </button>
          ) : (
            <span className="small muted">{a ? 'Only drafts can be deleted. Archive published content instead.' : ''}</span>
          )}
          <SubmitButton action={save}>{isNew ? 'Create draft' : 'Save changes'}</SubmitButton>
        </div>
      </form>
      {del && (
        <Confirm
          title="Delete this draft?"
          message="This can't be undone."
          confirmLabel="Delete"
          danger
          onClose={() => setDel(false)}
          onConfirm={async () => {
            await api.del(`/admin/articles/${id}`);
            toast('Draft deleted.');
            nav('/admin/articles');
          }}
        />
      )}
    </div>
  );
}

/** POST /admin/uploads (PNG/JPEG/WebP, ≤ 2 MB). */
export function ImageUpload({ onUploaded, label, small }: { onUploaded: (url: string) => void; label: string; small?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = async (file: File) => {
    setErr(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return setErr('Use a PNG, JPEG or WebP image.');
    if (file.size > 2 * 1024 * 1024) return setErr('The image must be 2 MB or smaller.');
    const fd = new FormData();
    fd.append('file', file);
    setBusy(true);
    try {
      const r = await api.upload<{ data: { url: string } }>('/admin/uploads', fd);
      onUploaded(r.data.url);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = '';
    }
  };
  return (
    <div className="stack sm">
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
      <button type="button" className={`btn outline${small ? ' sm' : ''}`} style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => ref.current?.click()}>
        {busy ? 'Uploading…' : label}
      </button>
      {err && <span className="err" style={{ color: 'var(--high)', fontSize: 13 }}>{err}</span>}
      {!small && <span className="small muted">PNG, JPEG or WebP, up to 2 MB.</span>}
    </div>
  );
}
