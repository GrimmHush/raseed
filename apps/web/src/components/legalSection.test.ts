import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { legalSection } from './legalSection';

const BODY = [
  '# Part A {#terms}', '', '## 10. Read-only', 'Ten.', '', '## 11. Refunds', 'See [Part B](#privacy).', '', '### Detail', 'More.', '', '## 12. Ending', 'Twelve.', '', '---', '',
  '# Part B {#privacy}', '', '## 1. Who', 'See [Part A](#terms) and [here](#privacy).', '', '## 11. Children', 'Kids.', '', '---', '',
  '# Part C {#dpa}', '', 'C.',
].join('\n');

describe('legalSection (M31 Task 1)', () => {
  it('privacy: the whole part, without the next one or the rule between them', () => {
    const text = legalSection(BODY, 'privacy', 'v1')!;
    expect(text.startsWith('# Part B {#privacy}')).toBe(true);
    expect(text).toContain('Kids.');
    expect(text).not.toMatch(/Part C|---/);
  });

  it('points a link to another part at the full version, and keeps a link to its own', () => {
    const text = legalSection(BODY, 'privacy', 'v1')!;
    expect(text).toContain('[Part A](/terms/v1#terms)');
    expect(text).toContain('[here](#privacy)');
  });

  it('refunds: section 11 of Part A with its sub-headings, not section 11 of another part', () => {
    const text = legalSection(BODY, 'refunds', 'v1')!;
    expect(text).toContain('## 11. Refunds');
    expect(text).toContain('More.');
    expect(text).not.toMatch(/Ten\.|Twelve|Kids/);
  });

  it('refunds: its own anchor wins over the number', () => {
    const text = legalSection('# A {#terms}\n\n## 11. Other\n\nx\n\n## 12. Refunds {#refunds}\n\ny', 'refunds', 'v1')!;
    expect(text).toContain('y');
    expect(text).not.toContain('Other');
  });

  it('null when the version has no such part', () => {
    expect(legalSection('# Terms\n\n## 11. Refunds\n\nx', 'refunds', 'v1')).toBeNull();
    expect(legalSection('# Terms\n\nx', 'privacy', 'v1')).toBeNull();
  });
});

describe('the published texts hold both parts, in both languages', () => {
  const root = resolve(process.cwd(), '../../docs/legal/publish');
  const files = readdirSync(root).flatMap((v) => (['en', 'ar'] as const).map((lang) => [v, lang] as const));
  const topic = { privacy: { en: /Privacy Policy/, ar: /سياسة الخصوصية/ }, refunds: { en: /refunds/i, ar: /الاسترداد/ } };

  it.each(files)('%s %s', (version, lang) => {
    const body = readFileSync(resolve(root, version, `terms.${lang}.md`), 'utf8');
    for (const name of ['privacy', 'refunds'] as const) {
      const heading = legalSection(body, name, version)?.split('\n')[0];
      expect(heading).toMatch(topic[name][lang]);
    }
  });
});
