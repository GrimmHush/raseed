import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useParams } from 'react-router-dom';
import { DEFAULT_TIMEZONE, ERROR_CODES, dayInZone, type TermsVersion, type TermsVersionMeta } from '@raseed/shared';
import { ApiError } from '../api/client';
import { fetchTermsList, fetchTermsVersion } from '../api/legalTerms';
import { useAuth } from '../auth/AuthProvider';
import { isolateValues } from '../components/isolateName';
import { LanguageToggle } from '../components/LanguageToggle';
import { Markdown } from '../components/Markdown';
import { BrandMark } from '../components/shell/BrandMark';
import { Button } from '../components/ui/Button';
import { usePageTitle } from '../components/usePageTitle';

type Shown =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'notFound'; version: string }
  | { state: 'error' }
  | { state: 'ok'; terms: TermsVersion };

/**
 * M17c Task 3 (T2, C3): the published Terms, public. `/terms/{version}` shows that version (old ones stay readable, T2);
 * `/terms` shows the latest. The emailed link and the shell's banner land here, signed in or not, so it needs no session
 * and carries its own language toggle. The body is Markdown from `terms_versions`, in the page's language, rendered as
 * text (`Markdown`); the summary of what changed comes first, and every version is listed after the body.
 *
 * D-199: the body holds the Terms, the Privacy Policy and the DPA, each under a heading anchor (`#terms`, `#privacy`,
 * `#dpa`). The body arrives after the first paint, so the browser cannot jump to `/terms#privacy` by itself: once the
 * version is shown, the page scrolls to the anchor the address names and moves focus there.
 */
export function Terms() {
  const { t, i18n } = useTranslation(['legal', 'common']);
  const { version } = useParams<{ version?: string }>();
  const { hash } = useLocation();
  const { session } = useAuth();
  const zone = session?.company.timezone ?? DEFAULT_TIMEZONE;
  const [shown, setShown] = useState<Shown>({ state: 'loading' });
  const [versions, setVersions] = useState<TermsVersionMeta[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  usePageTitle(t('legal:terms.title'));

  useEffect(() => {
    let live = true;
    setShown({ state: 'loading' });
    const list = fetchTermsList();
    list.then(
      (rows) => { if (live) setVersions(rows); },
      () => { if (live) setVersions(null); },
    );
    const load = async (): Promise<Shown> => {
      const label = version ?? (await list)[0]?.version;
      if (label === undefined) return { state: 'none' };
      try {
        return { state: 'ok', terms: await fetchTermsVersion(label) };
      } catch (error) {
        if (error instanceof ApiError && error.code === ERROR_CODES.NOT_FOUND) return { state: 'notFound', version: label };
        throw error;
      }
    };
    load().then(
      (next) => { if (live) setShown(next); },
      () => { if (live) setShown({ state: 'error' }); },
    );
    return () => { live = false; };
  }, [version, attempt]);

  const loaded = shown.state === 'ok' ? shown.terms.version : null;
  useEffect(() => {
    if (loaded === null || !/^#[a-z][a-z0-9-]{0,40}$/.test(hash)) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView?.();
    target?.focus({ preventScroll: true });
  }, [loaded, hash, i18n.language]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const day = (iso: string) => <bdi className="tabular-nums">{dayInZone(new Date(iso), zone)}</bdi>;
  const ar = i18n.language === 'ar';
  const current = shown.state === 'ok' ? shown.terms.version : version;

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-ink">
            <BrandMark />
            <span>{t('common:app.name')}</span>
          </Link>
          <div className="ms-auto">
            <LanguageToggle />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-8 text-ink sm:px-6">
        <h1 className="text-2xl font-bold">{t('legal:terms.title')}</h1>
        {shown.state === 'loading' && (
          <p role="status" className="mt-4 text-ink-muted">{t('common:state.loading')}</p>
        )}
        {shown.state === 'none' && <p className="mt-4">{t('legal:terms.none')}</p>}
        {shown.state === 'notFound' && (
          <p className="mt-4">{t('legal:terms.notFound', { version: shown.version })}</p>
        )}
        {shown.state === 'error' && (
          <div className="mt-4 space-y-3">
            <p role="alert">{t('legal:terms.error')}</p>
            <Button type="button" onClick={retry}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {shown.state === 'ok' && (
          <article className="mt-2">
            <p className="text-sm text-ink-muted">
              <span>{t('legal:terms.version', { version: shown.terms.version })}</span>
              {' · '}
              <span>
                {Date.now() >= Date.parse(shown.terms.effectiveAt)
                  ? isolateValues(t, 'legal:terms.inEffectFrom', { date: day(shown.terms.effectiveAt) })
                  : isolateValues(t, 'legal:terms.takesEffectOn', { date: day(shown.terms.effectiveAt) })}
              </span>
            </p>
            <section aria-labelledby="terms-summary" className="mt-6 rounded-card border border-brand-100 bg-brand-50 px-4 py-3">
              <h2 id="terms-summary" className="text-base font-semibold">{t('legal:terms.summary')}</h2>
              <p className="mt-1 whitespace-pre-line">{ar ? shown.terms.summaryAr : shown.terms.summaryEn}</p>
            </section>
            <Markdown source={ar ? shown.terms.bodyAr : shown.terms.bodyEn} className="mt-4" />
          </article>
        )}
        {versions && versions.length > 0 && shown.state !== 'loading' && (
          <nav aria-label={t('legal:terms.versions')} className="mt-10 border-t border-slate-200 pt-6">
            <h2 className="text-base font-semibold">{t('legal:terms.versions')}</h2>
            <ul className="mt-2 space-y-1">
              {versions.map((v) => (
                <li key={v.version} className="text-sm">
                  <Link
                    to={`/terms/${v.version}`}
                    aria-current={v.version === current ? 'page' : undefined}
                    className="inline-flex min-h-11 items-center gap-2 font-medium text-brand-700 underline aria-[current=page]:font-bold aria-[current=page]:no-underline"
                  >
                    <bdi className="tabular-nums">{v.version}</bdi>
                  </Link>
                  <span className="ms-2 text-ink-muted">
                    {isolateValues(t, 'legal:terms.listEffective', { date: day(v.effectiveAt) })}
                  </span>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </main>
    </div>
  );
}
