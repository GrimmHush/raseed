import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImportIssueCode } from '@raseed/shared';
import { IMPORT_ISSUE_LABELS, ISSUE_SEVERITY_WORDS } from './import-labels';

const ARABIC = /[؀-ۿ]/;
const EASTERN_DIGITS = /[٠-٩۰-۹]/;

describe('import issue labels', () => {
  it('has an en and an ar word for every ImportIssueCode, and no extras', () => {
    expect(Object.keys(IMPORT_ISSUE_LABELS).sort()).toEqual(Object.values(ImportIssueCode).sort());
    for (const [code, w] of Object.entries(IMPORT_ISSUE_LABELS)) {
      expect(w.en.trim()).not.toBe('');
      expect(ARABIC.test(w.en)).toBe(false);
      expect(ARABIC.test(w.ar)).toBe(true);
      expect(EASTERN_DIGITS.test(w.ar)).toBe(false);
      expect(IMPORT_ISSUE_LABELS[code as keyof typeof IMPORT_ISSUE_LABELS]).toBe(w);
    }
  });

  it('has en and ar severity words', () => {
    for (const w of Object.values(ISSUE_SEVERITY_WORDS)) {
      expect(w.en).not.toBe('');
      expect(ARABIC.test(w.ar)).toBe(true);
    }
  });
});

describe('web import issue words', () => {
  const webIssues = (locale: string): Record<string, string> =>
    (JSON.parse(readFileSync(join(__dirname, '../../../web/src/locales', locale, 'imports.json'), 'utf8')) as { issues: Record<string, string> }).issues;

  it.each(['en', 'ar'])('the web imports.json issues.* covers exactly the codes the report labels (%s)', (dir) => {
    // Wording may differ (the screen adds details beside the word); coverage must match.
    expect(Object.keys(webIssues(dir)).sort()).toEqual(Object.keys(IMPORT_ISSUE_LABELS).sort());
  });
});
