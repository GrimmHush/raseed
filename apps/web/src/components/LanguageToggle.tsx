import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Locale, type LocaleValue } from '@raseed/shared';
import { setLocale } from '../i18n';
import { useAuth } from '../auth/AuthProvider';

/**
 * `onSwitched` runs once the new language is in place (not when the chunk failed), before the user record is saved. Not
 * for someone who has gone on to another screen meanwhile: the landing moves to its other address there, and that would
 * bring them back.
 */
export function LanguageToggle({ onSwitched, className = '' }: { onSwitched?: (next: LocaleValue) => void; className?: string } = {}) {
  const { t, i18n } = useTranslation('common');
  const { session, authedFetch } = useAuth();
  const next: LocaleValue = i18n.language === Locale.AR ? Locale.EN : Locale.AR;

  // Busy while the language chunk loads. Not `disabled`: the button keeps the keyboard's focus.
  const [busy, setBusy] = useState(false);

  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  async function onToggle() {
    if (busy) return;
    setBusy(true);
    try {
      await setLocale(next);
    } catch {
      // The language chunk did not load: stay in the current language, and record no change on the user.
      return;
    } finally {
      setBusy(false);
    }
    // `data-navigating`: another screen has been asked for and its code is on the way (routeMotion.ts).
    const leaving = !here.current || 'navigating' in document.documentElement.dataset;
    if (!leaving) onSwitched?.(next);
    if (session) {
      // Persisted on the user so the choice follows them to another device
      // (HANDOVER section 12). Failure is non-fatal: the UI has already switched.
      // authedFetch still signs the user out if this was the call that found
      // the session had been replaced.
      await authedFetch('/me/locale', { method: 'PATCH', body: JSON.stringify({ locale: next }) })
        .catch(() => undefined);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void onToggle()}
      aria-busy={busy || undefined}
      lang={next}
      aria-label={t('language.switchTo', { language: t(`language.${next}`) })}
      className={`inline-flex min-h-11 items-center rounded-full px-4 py-1.5 text-sm font-semibold text-ink transition duration-150 hover:bg-slate-200 active:scale-[0.97] aria-busy:opacity-60 ${className}`}
    >
      {t(`language.${next}`)}
    </button>
  );
}
