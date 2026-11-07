import { beforeEach, describe, expect, it } from 'vitest';
import { applyDocumentDirection, initI18n, setLocale } from './index';

describe('i18n', () => {
  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.removeAttribute('dir');
    document.documentElement.removeAttribute('lang');
    await initI18n();
  });

  it('defaults to Arabic when nothing is stored', async () => {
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
    expect(i18n.language).toBe('ar');
  });

  it('resolves a real Arabic string, not the key', async () => {
    const i18n = await initI18n();
    const value = i18n.t('app.name', { ns: 'common' });
    expect(value).not.toBe('app.name');
  });
});
