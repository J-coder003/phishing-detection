import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ArrowLeftIcon, ClockIcon, QuizIcon, SearchIcon } from '../components/Icons';
import { Empty, ErrorAlert, Loading, Pagination } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { useDocumentTitle, useFetch } from '../lib/hooks';
import type { Article, ArticleSummary, Category, Paged } from '../lib/types';

export function LearnPage() {
  useDocumentTitle('Learn');
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? '';
  const q = params.get('q') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [search, setSearch] = useState(q);

  const cats = useFetch((s) => api.get<{ data: Category[] }>('/categories', undefined, s), []);
  const list = useFetch((s) => api.get<Paged<ArticleSummary>>('/articles', { category, q, page, pageSize: 12 }, s), [category, q, page]);

  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setParams(n);
  };

  return (
    <div className="container page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Learn</h1>
          <p className="page-sub">Short, practical guides to help you spot phishing and stay safe online.</p>
        </div>
        <form
          className="row"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            set('q', search.trim());
          }}
        >
          <label htmlFor="learn-q" className="sr-only">
            Search articles
          </label>
          <input id="learn-q" className="input" style={{ width: 260 }} placeholder="Search articles" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn outline" aria-label="Search">
            <SearchIcon size={18} />
          </button>
        </form>
      </div>

      <div className="chips" style={{ marginBottom: 24 }} role="tablist" aria-label="Categories">
        <button className={`chip${!category ? ' active' : ''}`} onClick={() => set('category', '')}>
          All topics
        </button>
        {cats.data?.data.map((c) => (
          <button key={c.id} className={`chip${category === c.slug ? ' active' : ''}`} onClick={() => set('category', c.slug)}>
            {c.name} <span className="muted" style={{ color: 'inherit', opacity: 0.7 }}>· {c.articleCount}</span>
          </button>
        ))}
      </div>

      {list.error ? (
        <ErrorAlert error={list.error} onRetry={list.reload} />
      ) : list.loading && !list.data ? (
        <Loading />
      ) : !list.data?.data.length ? (
        <div className="card">
          <Empty title="No articles found">{q ? 'Try a different search.' : 'New guides are on the way.'}</Empty>
        </div>
      ) : (
        <>
          <div className="grid-3">
            {list.data.data.map((a) => (
              <ArticleCard key={a.id} a={a} />
            ))}
          </div>
          <Pagination meta={list.data.meta} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </div>
  );
}

export function ArticleCard({ a }: { a: ArticleSummary }) {
  return (
    <Link to={`/articles/${a.slug}`} className="card article-card">
      {a.coverImageUrl && <img src={a.coverImageUrl} alt="" loading="lazy" />}
      <span className="badge blue" style={{ alignSelf: 'flex-start' }}>
        {a.category.name}
      </span>
      <h3>{a.title}</h3>
      <p className="lead">{a.summary}</p>
      <span className="small muted row" style={{ gap: 6, marginTop: 'auto' }}>
        <ClockIcon size={14} /> {a.readingTimeMinutes} min read
      </span>
    </Link>
  );
}

export function ArticlePage() {
  const { slug = '' } = useParams();
  const { user } = useAuth();
  const { data, error, loading, reload } = useFetch((s) => api.get<{ data: Article }>(`/articles/${encodeURIComponent(slug)}`, undefined, s), [slug]);
  const a = data?.data;
  useDocumentTitle(a?.title ?? 'Article');
  const endRef = useRef<HTMLDivElement>(null);
  const [marked, setMarked] = useState(false);

  // §5.4: mark as read when the reader reaches the end or after 30 seconds (signed-in only, idempotent).
  useEffect(() => {
    if (!a || !user || marked) return;
    let done = false;
    const mark = () => {
      if (done) return;
      done = true;
      api
        .post(`/articles/${encodeURIComponent(a.slug)}/read`)
        .then(() => setMarked(true))
        .catch(() => {
          done = false;
        });
    };
    const t = window.setTimeout(mark, 30_000);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && mark(), { threshold: 1 });
    if (endRef.current) io.observe(endRef.current);
    return () => {
      window.clearTimeout(t);
      io.disconnect();
    };
  }, [a, user, marked]);

  if (error) {
    return (
      <div className="page-narrow">
        {error.status === 404 ? <Empty title="Article not found">It may have been moved or archived. <Link to="/learn">Browse all articles</Link>.</Empty> : <ErrorAlert error={error} onRetry={reload} />}
      </div>
    );
  }
  if (loading || !a) return <Loading />;

  return (
    <article className="page-narrow">
      <Link to="/learn" className="btn ghost sm" style={{ marginLeft: -14, marginBottom: 16 }}>
        <ArrowLeftIcon size={16} /> All articles
      </Link>
      <Link to={`/learn?category=${a.category.slug}`} className="badge blue">
        {a.category.name}
      </Link>
      <h1 className="page-title" style={{ fontSize: 36, marginTop: 12 }}>
        {a.title}
      </h1>
      <p className="lead" style={{ fontSize: 18, marginTop: 10 }}>
        {a.summary}
      </p>
      <p className="small muted" style={{ margin: '14px 0 24px' }}>
        {a.author?.displayName ?? 'Security Team'} · {fmtDate(a.publishedAt)} · {a.readingTimeMinutes} min read
      </p>
      {a.coverImageUrl && <img className="article-cover" src={a.coverImageUrl} alt="" style={{ marginBottom: 28 }} />}
      <div className="prose">
        {/* react-markdown never renders raw HTML (§1). Links in articles open safely. */}
        <Markdown
          components={{
            a: ({ href, children }) => (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                {children}
              </a>
            ),
          }}
        >
          {a.body}
        </Markdown>
      </div>
      <div ref={endRef} style={{ height: 1 }} />
      <div className="card row between" style={{ marginTop: 32 }}>
        <div>
          <b>{a.relatedQuizId ? 'Test yourself' : 'Keep learning'}</b>
          <p className="muted small">
            {user ? (marked ? 'Marked as read. Nice work!' : 'Read to the end to count it in your progress.') : 'Sign in to track the articles you read.'}
          </p>
        </div>
        {a.relatedQuizId ? (
          <Link className="btn" to={`/quizzes/${a.relatedQuizId}`}>
            <QuizIcon size={18} /> Test yourself
          </Link>
        ) : (
          <Link className="btn outline" to="/learn">
            More articles
          </Link>
        )}
      </div>
    </article>
  );
}
