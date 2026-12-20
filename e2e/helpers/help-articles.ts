import { readFileSync } from 'node:fs';

/**
 * The title of a help article in a language: the first line of its Markdown file, as `parseArticles`
 * (apps/web/src/help/articles.ts) reads it, so a spec names the link or heading the page really shows.
 */
export function helpArticleTitle(lang: 'en' | 'ar', slug: string): string {
  const file = new URL(`../../apps/web/src/help/content/${lang}/${slug}.md`, import.meta.url);
  const [first = ''] = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  return first.replace(/^#\s+/, '').trim();
}
