import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LOCALES, Locale, dirFor, type LocaleValue } from '@raseed/shared';

/** Also read by the inline script in index.html; a test pins the two together. */
export const LOCALE_STORAGE_KEY = 'raseed.locale';
const STORAGE_KEY = LOCALE_STORAGE_KEY;

const NAMESPACES = ['common', 'auth', 'errors', 'settings', 'catalog', 'movements', 'transfers', 'plan', 'assets', 'alerts', 'reports', 'imports', 'guide', 'offline', 'billing', 'platform', 'landing'];

// One chunk per language (M12): only the active language is fetched at start. Both chunks are precached, so a
// switch works offline too. An explicit map, not a template-string import, so Vite emits exactly these two chunks.
const LOADERS: Record<LocaleValue, () => Promise<{ default: Record<string, object> }>> = {
  en: () => import('../locales/en/index'),
  ar: () => import('../locales/ar/index'),
};

export async function loadLocaleResources(locale: LocaleValue): Promise<Record<string, object>> {
  return (await LOADERS[locale]()).default;
}

/** Adds `locale` to i18next unless it is already there. Also used to show text in a language other than the UI's. */
export async function ensureLocale(locale: LocaleValue): Promise<void> {
  if (NAMESPACES.every((ns) => i18next.hasResourceBundle(locale, ns))) return;
  const bundles = await loadLocaleResources(locale);
  for (const [ns, bundle] of Object.entries(bundles)) i18next.addResourceBundle(locale, ns, bundle, true, true);
}

function isLocale(value: unknown): value is LocaleValue {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** Stored choice wins; otherwise English (spec 2026-12-04). */
export function detectLocale(): LocaleValue {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // Private mode or blocked storage: fall through to the default.
  }
  return Locale.EN;
}

export function applyDocumentDirection(locale: LocaleValue): void {
  const html = document.documentElement;
  html.lang = locale;
  html.dir = dirFor(locale);
}

export async function initI18n(): Promise<i18n> {
  const lng = detectLocale();
  if (!i18next.isInitialized) {
    const bundles = await loadLocaleResources(lng);
    await i18next.use(initReactI18next).init({
      resources: { [lng]: bundles },
      // The other language is added on demand (setLocale). locales.test.ts pins key parity, so the English
      // fallback is never actually reached.
      partialBundledLanguages: true,
      lng,
      fallbackLng: Locale.EN,
      defaultNS: 'common',
      ns: NAMESPACES,
      interpolation: { escapeValue: false },
      returnNull: false,
    });
  } else if (i18next.language !== lng) {
    await ensureLocale(lng);
    await i18next.changeLanguage(lng);
  }
  applyDocumentDirection(lng);
  return i18next;
}

export async function setLocale(locale: LocaleValue): Promise<void> {
  // Loaded first: switching to a language with no resources would render keys until it arrived.
  await ensureLocale(locale);
  await i18next.changeLanguage(locale);
  applyDocumentDirection(locale);
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Non-fatal: the user record is the durable store, localStorage is a cache.
  }
}
