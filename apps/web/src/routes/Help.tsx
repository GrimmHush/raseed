import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { LanguageToggle } from '../components/LanguageToggle';
import { Markdown } from '../components/Markdown';
import { BrandMark } from '../components/shell/BrandMark';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { useAnnounce } from '../components/ui/LiveAnnouncer';
import { usePageTitle } from '../components/usePageTitle';
import { filterArticles, loadArticles, type HelpArticle } from '../help/articles';
import { LoadingStatus } from '../components/ui/LoadingStatus';

const LINK = 'inline-flex min-h-11 items-center font-medium text-brand-700 underline';

/**
 * M26 Task 2: the help centre, public (`/help` and `/help/:slug`; D-177 keeps it out of search engines). The articles
 * are static Markdown in the bundle, in the page's language; the page calls no API. The index searches them on the
 * device. A link inside an article that points into the app navigates in the router (`Markdown` renders a plain anchor).
 */
export function Help() {
  const { t, i18n } = useTranslation('common');
  const { slug } = useParams<{ slug?: string }>();
  const { session } = useAuth();
  const navigate = useNavigate();
  const announce = useAnnounce();
  const [articles, setArticles] = useState<HelpArticle[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterArticles(articles ?? [], query), [articles, query]);
  const article = slug === undefined ? undefined : articles?.find((a) => a.slug === slug);
  usePageTitle(article?.title ?? t('help.title'));

  useEffect(() => {
    let live = true;
    setArticles(null);
    setFailed(false);
    loadArticles(i18n.language).then(
      (loaded) => { if (live) setArticles(loaded); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [i18n.language, attempt]);

  const searching = slug === undefined && query.trim() !== '';
  useEffect(() => {
    if (searching && articles) announce(shown.length === 0 ? t('help.noneAnnounce') : t('help.count', { count: shown.length }));
    // Only a change in the number of results is said, not every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length, searching]);

  function followInApp(event: MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as Element).closest('a');
    const href = anchor?.getAttribute('href');
    if (!anchor || !href || !/^\/(?![\\/])/.test(href)) return;
    if (event.defaultPrevented || (anchor.target !== '' && anchor.target !== '_self') || anchor.hasAttribute('download')) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigate(href);
  }

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-slate-200 bg-card">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-ink">
            <BrandMark />
            <span className="sr-only">{t('app.name')}</span>
          </Link>
          <div className="ms-auto">
            <LanguageToggle />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-8 text-ink sm:px-6">
        <Link to={session ? '/' : '/login'} className={LINK}>{session ? t('nav.backHome') : t('help.backToLogin')}</Link>
        {articles === null && !failed && <LoadingStatus shape="article" />}
        {failed && (
          <div className="mt-4 space-y-3">
            <p role="alert">{t('help.loadFailed')}</p>
            <Button type="button" onClick={() => setAttempt((n) => n + 1)}>{t('help.retry')}</Button>
          </div>
        )}
        {articles !== null && slug === undefined && (
          <>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight rtl:tracking-normal">{t('help.title')}</h1>
            <div className="mt-4">
              <Field id="help-search" label={t('help.search')}>
                <Input type="text" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
              </Field>
            </div>
            {shown.length === 0 ? (
              <p className="mt-4 text-ink-muted">{t('help.none', { term: query.trim() })}</p>
            ) : (
              <ul aria-label={t('help.articles')} className="mt-4 divide-y divide-slate-100 rounded-card bg-card shadow-card">
                {shown.map((a) => (
                  <li key={a.slug}>
                    <Link to={`/help/${a.slug}`} className="flex min-h-11 items-center px-4 py-2 font-medium text-brand-700 hover:bg-surface">{a.title}</Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {articles !== null && slug !== undefined && !article && (
          <>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight rtl:tracking-normal">{t('help.title')}</h1>
            <p className="mt-4">{t('help.notFound')}</p>
            <Link to="/help" className={LINK}>{t('help.allArticles')}</Link>
          </>
        )}
        {article && (
          <article className="mt-2">
            <h1 className="text-3xl font-semibold tracking-tight rtl:tracking-normal">{article.title}</h1>
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the keyboard already activates the anchor; this only turns its click into a router navigation */}
            <div onClick={followInApp}>
              <Markdown source={article.body} className="mt-2" />
            </div>
            <Link to="/help" className={`${LINK} mt-6`}>{t('help.allArticles')}</Link>
          </article>
        )}
      </main>
    </div>
  );
}
