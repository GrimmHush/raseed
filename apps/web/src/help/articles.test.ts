import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchRoutes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { appRoutes } from '../App';
import { HELP_SLUGS, filterArticles, parseArticles, type HelpArticle, type HelpSlug } from './articles';

const article = (slug: HelpSlug, title: string, body: string): HelpArticle => ({ slug, title, body });
const en = import.meta.glob<string>('./content/en/*.md', { query: '?raw', import: 'default', eager: true });
const ar = import.meta.glob<string>('./content/ar/*.md', { query: '?raw', import: 'default', eager: true });
const files = [...Object.entries(en), ...Object.entries(ar)].map(([path, text]) => ({ path, text, slug: path.split('/').pop()!.replace(/\.md$/, '') }));

describe('help articles (M26 Task 2)', () => {
  it('parseArticles keeps HELP_SLUGS order and splits the title from the body', () => {
    const parsed = parseArticles({ './faq.md': '# Questions\n\nBody', './getting-started.md': '# Start\n\nGo', './unknown.md': '# x' });
    expect(parsed).toEqual([
      { slug: 'getting-started', title: 'Start', body: 'Go' },
      { slug: 'faq', title: 'Questions', body: 'Body' },
    ]);
  });

  it('parseArticles reads a CRLF file the same as an LF one', () => {
    const lf = '# Title\n\n# Section\n\nText';
    expect(parseArticles({ './faq.md': lf.replace(/\n/g, '\r\n') })).toEqual(parseArticles({ './faq.md': lf }));
  });

  const sample = [
    article('roles', 'Roles', 'Who can send a transfer'),
    article('transfers', 'Send a transfer', 'Move stock'),
    article('faq', 'Questions', 'Prices use 2 decimals'),
  ];

  it('filterArticles: an empty query returns every article', () => {
    expect(filterArticles(sample, '')).toEqual(sample);
    expect(filterArticles(sample, '   ')).toEqual(sample);
  });

  it('filterArticles: a title match sorts before a body match', () => {
    expect(filterArticles(sample, 'transfer').map((a) => a.slug)).toEqual(['transfers', 'roles']);
  });

  it("filterArticles folds Arabic: 'إرسال' finds a body that says 'ارسال', and '٢' finds '2'", () => {
    const found = filterArticles([article('faq', 'عنوان', 'ارسال التحويل'), article('roles', 'دور', 'يظهر 2 بند')], 'إرسال');
    expect(found.map((a) => a.slug)).toEqual(['faq']);
    expect(filterArticles([article('roles', 'دور', 'يظهر 2 بند')], '٢').map((a) => a.slug)).toEqual(['roles']);
  });

  it("filterArticles searches a picture's description, not its file or size (M30)", () => {
    const guide = [article('guide-storekeeper', 'Guide', '![A receipt form](/guide/roles/en/x.png "360x760")')];
    expect(filterArticles(guide, 'receipt form')).toHaveLength(1);
    for (const term of ['png', '760', 'roles']) expect(filterArticles(guide, term), term).toEqual([]);
  });

  it('filterArticles: no match returns []', () => {
    expect(filterArticles(sample, 'zebra')).toEqual([]);
  });

  it("en and ar each hold exactly the HELP_SLUGS, each file starts with '# ', and Arabic bodies hold no Arabic-Indic digits", () => {
    for (const dir of ['/en/', '/ar/']) {
      expect(files.filter((f) => f.path.includes(dir)).map((f) => f.slug).sort(), dir).toEqual([...HELP_SLUGS].sort());
    }
    for (const f of files) expect(f.text.startsWith('# '), f.path).toBe(true);
    for (const f of files.filter((x) => x.path.includes('/ar/'))) expect(f.text, f.path).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
  });

  it('every link in every article points at /help/<a HELP_SLUGS member> or at a path that resolves in appRoutes', () => {
    for (const f of files) {
      for (const m of f.text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const href = m[1]!;
        const help = /^\/help\/([^/]+)$/.exec(href);
        if (help) expect(HELP_SLUGS as readonly string[], `${f.path} ${href}`).toContain(help[1]);
        else expect(matchRoutes(appRoutes, href)?.at(-1)?.route.path, `${f.path} ${href}`).not.toBe('*');
      }
    }
  });

  it('every picture exists in its own language, at the shape its article gives, and both languages show the same ones (M30)', () => {
    const shown: Record<string, string[]> = { en: [], ar: [] };
    for (const f of files) {
      const lang = f.path.includes('/ar/') ? 'ar' : 'en';
      const lines = f.text.split('\n').filter((l) => l.includes('](') && l.trimStart().startsWith('!'));
      for (const line of lines) {
        const m = /^!\[[^\]]{20,}\]\((\/guide\/roles\/(en|ar)\/([a-z-]+)\.png) "(\d{2,4})x(\d{2,4})"\)$/.exec(line.trim());
        expect(m, `${f.path}: ${line}`).not.toBeNull();
        expect(m![2], line).toBe(lang);
        const file = join(process.cwd(), 'public', m![1]!); // vitest runs in apps/web
        expect(existsSync(file), m![1]).toBe(true);
        // A PNG's width and height are the two big-endian numbers at byte 16 of the file.
        const png = readFileSync(file);
        expect(png.readUInt32BE(16) * Number(m![5]), m![1]).toBe(png.readUInt32BE(20) * Number(m![4]));
        shown[lang]!.push(`${f.slug}/${m![3]}`);
      }
    }
    expect(shown.en).toHaveLength(14);
    expect([...shown.ar!].sort()).toEqual([...shown.en!].sort());
  });

  it("no article body has a '##' heading before its first '#' heading, and none has '###'", () => {
    for (const f of files) {
      const headings = f.text.split('\n').slice(1).filter((l) => /^#{1,6}\s/.test(l)).map((l) => /^#+/.exec(l)![0].length);
      expect(headings[0] ?? 1, f.path).toBe(1);
      expect(Math.max(0, ...headings), f.path).toBeLessThanOrEqual(2);
    }
  });
});
