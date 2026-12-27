import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DEFAULT_TIMEZONE, dayInZone, type TermsVersion } from '@raseed/shared';
import { fetchCurrentTerms, fetchTermsVersion } from '../api/legalTerms';
import { useAuth } from '../auth/AuthProvider';
import { isolateValues } from '../components/isolateName';
import { LegalShell } from '../components/LegalShell';
import { legalSection, type LegalSectionName } from '../components/legalSection';
import { Markdown } from '../components/Markdown';
import { Button } from '../components/ui/Button';
import { usePageTitle } from '../components/usePageTitle';
import { LoadingStatus } from '../components/ui/LoadingStatus';

type Shown = { state: 'loading' } | { state: 'none' } | { state: 'error' } | { state: 'ok'; terms: TermsVersion };

/**
 * M31 Task 1: `/privacy` and `/refunds`, public: that part of the latest published Terms, in the page's language. A
 * version without the part shows a link to the full Terms, never an empty page.
 */
function LegalSectionPage({ section }: { section: LegalSectionName }) {
  const { t, i18n } = useTranslation(['legal', 'common']);
  const { session } = useAuth();
  const zone = session?.company.timezone ?? DEFAULT_TIMEZONE;
  const [shown, setShown] = useState<Shown>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const title = t(section === 'privacy' ? 'legal:privacy.title' : 'legal:refunds.title');
  usePageTitle(title);

  useEffect(() => {
    let live = true;
    setShown({ state: 'loading' });
    const load = async (): Promise<Shown> => {
      const current = await fetchCurrentTerms();
      return current ? { state: 'ok', terms: await fetchTermsVersion(current.version) } : { state: 'none' };
    };
    load().then(
      (next) => { if (live) setShown(next); },
      () => { if (live) setShown({ state: 'error' }); },
    );
    return () => { live = false; };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <LegalShell>
      <h1 className="text-3xl font-semibold tracking-tight rtl:tracking-normal">{title}</h1>
      {shown.state === 'loading' && <LoadingStatus shape="article" />}
      {shown.state === 'none' && <p className="mt-4">{t('legal:terms.none')}</p>}
      {shown.state === 'error' && (
        <div className="mt-4 space-y-3">
          <p role="alert">{t('legal:sectionError')}</p>
          <Button type="button" onClick={retry}>{t('common:actions.retry')}</Button>
        </div>
      )}
      {shown.state === 'ok' && <Section terms={shown.terms} section={section} zone={zone} arabic={i18n.language === 'ar'} />}
    </LegalShell>
  );
}

function Section({ terms, section, zone, arabic }: { terms: TermsVersion; section: LegalSectionName; zone: string; arabic: boolean }) {
  const { t } = useTranslation('legal');
  const source = legalSection(arabic ? terms.bodyAr : terms.bodyEn, section, terms.version);
  const inEffect = Date.now() >= Date.parse(terms.effectiveAt);
  const date = <bdi className="tabular-nums">{dayInZone(new Date(terms.effectiveAt), zone)}</bdi>;
  return (
    <article className="mt-2">
      <p className="text-sm text-ink-muted">
        <span>{t('terms.version', { version: terms.version })}</span>
        {' · '}
        <span>{isolateValues(t, inEffect ? 'legal:terms.inEffectFrom' : 'legal:terms.takesEffectOn', { date })}</span>
      </p>
      <p className="mt-4">
        {t(source === null ? 'sectionMissing' : 'sectionOf')}{' '}
        <Link to={`/terms/${terms.version}`} className="font-medium text-brand-700 underline">{t('fullTerms')}</Link>
      </p>
      {source !== null && <Markdown source={source} className="mt-4" />}
    </article>
  );
}

export function Privacy() {
  return <LegalSectionPage key="privacy" section="privacy" />;
}

export function Refunds() {
  return <LegalSectionPage key="refunds" section="refunds" />;
}
