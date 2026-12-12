import i18next from 'i18next';
import { describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from './index';

// Its own file: i18next is a module singleton, so this must be the first init in the worker, with English stored
// (the shared setup stores Arabic before every test).
describe('i18n per-language loading', () => {
  it('loads only the active language at start', async () => {
    localStorage.setItem('raseed.locale', 'en');
    const i18n = await initI18n();
    expect(i18n.language).toBe('en');
    expect(i18n.hasResourceBundle('en', 'common')).toBe(true);
    expect(i18n.hasResourceBundle('en', 'landing')).toBe(true);
    expect(i18n.hasResourceBundle('ar', 'common')).toBe(false);
    expect(i18n.hasResourceBundle('ar', 'landing')).toBe(false);
  });

  it('setLocale loads the new language before switching', async () => {
    localStorage.setItem('raseed.locale', 'en');
    await initI18n();
    const seen: boolean[] = [];
    const original = i18next.changeLanguage.bind(i18next);
    const spy = vi.spyOn(i18next, 'changeLanguage').mockImplementation((lng, cb) => {
      if (lng === 'ar') seen.push(i18next.hasResourceBundle('ar', 'common') && i18next.hasResourceBundle('ar', 'errors'));
      return original(lng, cb);
    });
    try {
      await setLocale('ar');
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual([true]);
    expect(i18next.t('app.name', { ns: 'common' })).toBe('رصيد');
  });
});
