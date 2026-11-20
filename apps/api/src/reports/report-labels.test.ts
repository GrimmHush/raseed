import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Locale } from '@raseed/shared';
import { reportLabels } from './report-labels';

const webActions = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(__dirname, '../../../web/src/locales', locale, 'settings.json'), 'utf8')).audit.actions;

describe('audit action labels', () => {
  it.each([
    [Locale.EN, 'en'],
    [Locale.AR, 'ar'],
  ] as const)('the API catalogue equals the web audit.actions for %s (same keys, same text)', (locale, dir) => {
    const api = reportLabels(locale).auditActions as Record<string, string>;
    const web = webActions(dir);
    expect(Object.keys(api).sort()).toEqual(Object.keys(web).sort());
    expect(api).toEqual(web);
  });
});
