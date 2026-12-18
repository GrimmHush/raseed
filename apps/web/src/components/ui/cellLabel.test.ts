import { beforeEach, describe, expect, it } from 'vitest';
import type { i18n as I18n } from 'i18next';
import { initI18n, setLocale } from '../../i18n';
import { cellLabel } from './cellLabel';

let i18n: I18n;

describe('cellLabel', () => {
  beforeEach(async () => {
    localStorage.clear();
    i18n = await initI18n();
    await setLocale('en');
  });

  it('gives the label with a colon as data-label', () => {
    expect(cellLabel('Assigned', i18n.t)).toEqual({ 'data-label': 'Assigned:' });
  });

  it('a card cell carries its label in Arabic', async () => {
    await setLocale('ar');
    const label = i18n.t('assets:assigned');
    expect(label).not.toBe('Assigned');
    expect(cellLabel(label, i18n.t)).toEqual({ 'data-label': `${label}:` });
    expect(i18n.t('common:table.cellLabel', { label: 'س' })).toBe('س:');
  });
});
