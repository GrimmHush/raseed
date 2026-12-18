import { Suspense, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LocaleValue } from '@raseed/shared';
import { useAuth } from '../../auth/AuthProvider';
import { setLocale } from '../../i18n';
import { LazyLanding, Splash } from '../HomeGate';

/**
 * Persists the URL's language (M19-c). It runs once on mount, with an empty dependency list and not keyed on the
 * language: keyed, it would fire again when the toggle switches to English, before the toggle's onSwitched navigates
 * to `/`, and would switch the page back to Arabic.
 */
function ApplyLocale({ locale }: { locale: LocaleValue }) {
  useEffect(() => {
    // Unconditional: at /ar, detectLocale has already booted Arabic, but initI18n never writes storage, so a
    // language check here would never persist the choice. ensureLocale makes it cheap when already loaded.
    void setLocale(locale).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/**
 * `/ar` (M19-c, D-178): the Arabic landing URL. A signed-in user has no use for it and goes to `/` in their own
 * language: detectLocale booted Arabic from the path, and the refresh path does not re-apply the user's locale.
 */
export function LandingGate({ locale }: { locale: LocaleValue }) {
  const { session, restoring } = useAuth();
  const navigate = useNavigate();
  const userLocale = session?.user.locale;
  const signedIn = session !== null;

  useEffect(() => {
    if (restoring || !signedIn) return;
    let live = true;
    void (async () => {
      try {
        if (userLocale) await setLocale(userLocale);
      } catch {
        // The chunk did not load: keep the current language and still leave the marketing URL.
      }
      if (live) void navigate('/', { replace: true });
    })();
    return () => { live = false; };
  }, [restoring, signedIn, userLocale, navigate]);

  if (restoring || signedIn) return <Splash />;
  return (
    <Suspense fallback={<Splash />}>
      <ApplyLocale locale={locale} />
      <LazyLanding />
    </Suspense>
  );
}
