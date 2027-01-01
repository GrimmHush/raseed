import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LOCALES, Locale, dirFor, type LocaleValue } from '@raseed/shared';
import { loadOnce } from '../lazyRoute';
import { isArabicLandingPath } from '../seo/site';

/** Also read by the inline script in index.html; a test pins the two together. */
export const LOCALE_STORAGE_KEY = 'raseed.locale';
const STORAGE_KEY = LOCALE_STORAGE_KEY;

const NAMESPACES: readonly string[] = ['common', 'auth', 'errors', 'settings', 'catalog', 'movements', 'transfers', 'counts', 'plan', 'assets', 'alerts', 'reports', 'imports', 'guide', 'offline', 'billing', 'platform', 'landing', 'legal'];

// One chunk per language (M12): only the active language is fetched at start. Both chunks are precached, so a
// switch works offline too. An explicit map, not a template-string import, so Vite emits exactly these two chunks.
const LOADERS: Record<LocaleValue, () => Promise<{ default: Record<string, object> }>> = {
  en: () => import('../locales/en/index'),
  ar: () => import('../locales/ar/index'),
};

/** A seam for the tests: replacing `load` makes a language chunk fail. */
export const localeChunks = { load: (locale: LocaleValue) => LOADERS[locale]() };

/**
 * One language's resources. At boot (`reloadOnce`) a failed chunk, usually a deploy that replaced it, reloads the page
 * once through lazyRoute's loadOnce, then fails for main.tsx to report. It never clears the reload flag: it always
 * loads before a route chunk, so clearing it would let a broken route reload forever. Elsewhere (a switch, a sign-in,
 * a report) a failure only rejects, and the caller keeps the current language: reloading there could lose a form.
 */
export async function loadLocaleResources(locale: LocaleValue, { reloadOnce = false }: { reloadOnce?: boolean } = {}): Promise<Record<string, object>> {
  const load = () => localeChunks.load(locale);
  return (reloadOnce ? await loadOnce(load, undefined, { clearsFlag: false }) : await load()).default;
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

/**
 * `/ar` is Arabic whatever is stored, so its first paint is RTL (M19-c); also read by public/locale-boot.js. Elsewhere
 * the stored choice wins; otherwise English (spec 2026-12-04).
 */
export function detectLocale(pathname: string = window.location.pathname): LocaleValue {
  if (isArabicLandingPath(pathname)) return Locale.AR;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // Private mode or blocked storage: fall through to the default.
  }
  return Locale.EN;
}

/** The web app manifest for each UI language: one app identity (`id: "/"`), two names (M22 Task 14). */
export const MANIFEST_HREF: Record<LocaleValue, string> = { en: '/manifest.webmanifest', ar: '/manifest-ar.webmanifest' };
const IOS_TITLE: Record<LocaleValue, string> = { en: 'Raseed Stock', ar: 'رصيد ستوك' };

/** Points the manifest link and the iOS home-screen title at the language. Absent in a dev server: then nothing. */
export function applyManifest(locale: LocaleValue): void {
  document.head.querySelector('link[rel="manifest"]')?.setAttribute('href', MANIFEST_HREF[locale]);
  document.head.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', IOS_TITLE[locale]);
}

export function applyDocumentDirection(locale: LocaleValue): void {
  const html = document.documentElement;
  html.lang = locale;
  html.dir = dirFor(locale);
  applyManifest(locale);
}

export async function initI18n(): Promise<i18n> {
  const lng = detectLocale();
  if (!i18next.isInitialized) {
    const bundles = await loadLocaleResources(lng, { reloadOnce: true });
    await i18next.use(initReactI18next).init({
      resources: { [lng]: bundles },
      // The other language is added on demand (setLocale). locales.test.ts pins key parity, so the English
      // fallback is never actually reached.
      partialBundledLanguages: true,
      lng,
      fallbackLng: Locale.EN,
      defaultNS: 'common',
      // A copy: i18next keeps the array as options.ns and edits it in place (removeResourceBundle splices it).
      ns: [...NAMESPACES],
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
  // Loaded first: switching to a language with no resources would render keys until it arrived. If the load fails,
  // this rejects before anything changed, so the UI stays in its current language.
  await ensureLocale(locale);
  await i18next.changeLanguage(locale);
  applyDocumentDirection(locale);
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Non-fatal: the user record is the durable store, localStorage is a cache.
  }
}
