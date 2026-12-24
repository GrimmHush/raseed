import i18next from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_RELOAD_KEY, ChunkLoadError, chunkReload, loadOnce } from '../lazyRoute';
import { initI18n, loadLocaleResources, localeChunks, setLocale } from './index';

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
    expect(i18next.t('app.name', { ns: 'common' })).toBe('رصيد ستوك');
  });
});

/** Lets pending promise callbacks run; a load that started a reload never settles. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const failingRoute = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

describe('a failed language chunk', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('cannot make a broken route chunk reload forever: the boot-time locale load never clears the reload flag', async () => {
    sessionStorage.clear();
    const reload = vi.spyOn(chunkReload, 'reload').mockImplementation(() => undefined);
    // First page load: the language loads, then the route chunk fails, so the page reloads once.
    await loadLocaleResources('en', { reloadOnce: true });
    void loadOnce(failingRoute);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe('1');
    // After the reload: the language loads again (and must leave the flag set), and the route chunk fails again.
    await loadLocaleResources('en', { reloadOnce: true });
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe('1');
    await expect(loadOnce(failingRoute)).rejects.toBeInstanceOf(ChunkLoadError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads once at boot, then fails with ChunkLoadError', async () => {
    sessionStorage.clear();
    const reload = vi.spyOn(chunkReload, 'reload').mockImplementation(() => undefined);
    vi.spyOn(localeChunks, 'load').mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
    void loadLocaleResources('ar', { reloadOnce: true });
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    await expect(loadLocaleResources('ar', { reloadOnce: true })).rejects.toBeInstanceOf(ChunkLoadError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves the UI in its current language when a switch cannot load the new one, and never reloads', async () => {
    localStorage.setItem('raseed.locale', 'en');
    await initI18n();
    await setLocale('en');
    for (const ns of Object.keys(i18next.store.data.ar ?? {})) i18next.removeResourceBundle('ar', ns);
    const reload = vi.spyOn(chunkReload, 'reload').mockImplementation(() => undefined);
    const load = vi.spyOn(localeChunks, 'load').mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
    await expect(setLocale('ar')).rejects.toThrow('Failed to fetch');
    expect(load).toHaveBeenCalledWith('ar');
    expect(i18next.language).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(localStorage.getItem('raseed.locale')).toBe('en');
    expect(reload).not.toHaveBeenCalled();
  });
});
