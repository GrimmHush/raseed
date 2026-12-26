import { beforeEach, describe, expect, it } from 'vitest';
import localeBoot from '../../public/locale-boot.js?raw';
import { LOCALE_STORAGE_KEY, applyDocumentDirection, detectLocale, initI18n, setLocale } from './index';
import { THEME_STORAGE_KEY } from '../theme/themeStore';
import { isArabicLandingPath } from '../seo/site';

describe('i18n', () => {
  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.removeAttribute('dir');
    document.documentElement.removeAttribute('lang');
    await initI18n();
  });

  it('defaults to English when nothing is stored', async () => {
    // beforeEach already initialised i18n; start from a clean slate inside the test.
    await setLocale('ar');
    localStorage.clear();
    const i18n = await initI18n();
    expect(i18n.language).toBe('en');
  });

  it('keeps a stored Arabic choice', async () => {
    localStorage.setItem('raseed.locale', 'ar');
    const i18n = await initI18n();
    expect(i18n.language).toBe('ar');
  });

  it('sets dir=rtl and lang=ar for Arabic', () => {
    applyDocumentDirection('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
  });

  it('sets dir=ltr and lang=en for English', () => {
    applyDocumentDirection('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
  });

  it('switches language and document direction together', async () => {
    await setLocale('en');
    expect(document.documentElement.dir).toBe('ltr');
    await setLocale('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('persists the choice across a reload', async () => {
    await setLocale('en');
    const fresh = await initI18n();
    expect(fresh.language).toBe('en');
  });

  it('ignores a stored locale that is not supported', async () => {
    localStorage.setItem('raseed.locale', 'fr');
    const i18n = await initI18n();
    expect(i18n.language).toBe('en');
  });

  it('resolves a real Arabic string, not the key', async () => {
    const i18n = await initI18n();
    const value = i18n.t('app.name', { ns: 'common' });
    expect(value).not.toBe('app.name');
  });

  // M19-c: /ar is Arabic before the stored choice, so its first paint is RTL.
  it('detects Arabic at /ar whatever is stored, and the stored choice elsewhere', () => {
    localStorage.setItem('raseed.locale', 'en');
    expect(detectLocale('/ar')).toBe('ar');
    expect(detectLocale('/')).toBe('en');
    expect(detectLocale('/arabic')).toBe('en');
    expect(detectLocale('/AR')).toBe('ar');
    expect(detectLocale('/ar/')).toBe('ar');
    expect(detectLocale('/ar/x')).toBe('en');
    localStorage.setItem('raseed.locale', 'ar');
    expect(detectLocale('/')).toBe('ar');
  });

  it('boots Arabic at /ar in the boot script too', () => {
    // Run the script itself against each path: it must agree with isArabicLandingPath, the rule it copies.
    const bootsArabic = (pathname: string): boolean => {
      const documentElement = { lang: 'en', dir: 'ltr' };
      new Function('location', 'localStorage', 'document', localeBoot)({ pathname }, { getItem: () => null }, { documentElement });
      return documentElement.lang === 'ar';
    };
    for (const path of ['/ar', '/AR', '/ar/', '/', '/ar/x', '/arx', '/ar//', '/arabic']) {
      expect(bootsArabic(path), path).toBe(isArabicLandingPath(path));
    }
    expect(bootsArabic('/AR')).toBe(true);
  });

  it('uses the storage key that the boot script (public/locale-boot.js) reads', () => {
    expect(localeBoot).toContain(`localStorage.getItem('${LOCALE_STORAGE_KEY}')`);
  });

  it('the boot script reads the theme by the key and the rule of themeStore.ts', () => {
    const boots = (stored: string | null, deviceDark: boolean) => {
      const documentElement = { dataset: {} as Record<string, string> };
      new Function('document', 'localStorage', 'location', 'matchMedia', localeBoot)(
        { documentElement }, { getItem: (key: string) => (key === THEME_STORAGE_KEY ? stored : null) }, { pathname: '/' }, () => ({ matches: deviceDark }),
      );
      return documentElement.dataset.theme ?? 'light';
    };
    expect(boots('dark', false)).toBe('dark');
    expect(boots('auto', true)).toBe('dark');
    expect(boots('auto', false)).toBe('light');
    expect(boots('light', true)).toBe('light');
    expect(boots(null, true)).toBe('light');
  });
});
