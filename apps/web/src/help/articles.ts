import { searchFold } from '@raseed/shared';

/**
 * M26 Task 2: the help centre's articles. Each is a Markdown file under `content/<locale>/<slug>.md`, bundled as text
 * (never in a locale namespace: that chunk loads at start) and loaded when the help page opens. The first line is
 * `# Title`; the rest is the body, written `#` for a section and `##` under it (`Markdown` renders them as h2 and h3,
 * under the page's h1, the title).
 */
export const HELP_SLUGS = [
  'getting-started', 'roles', 'guide-storekeeper', 'guide-accountant', 'guide-stores-manager', 'guide-management', 'movements', 'transfers', 'valuation', 'imports', 'offline', 'billing', 'faq', 'whats-new',
] as const;
export type HelpSlug = (typeof HELP_SLUGS)[number];

export interface HelpArticle {
  slug: HelpSlug;
  title: string;
  body: string;
}

/** `files` is the glob's `{ './slug.md': text }`. A slug with no file is left out. */
export function parseArticles(files: Record<string, string>): HelpArticle[] {
  const articles: HelpArticle[] = [];
  for (const slug of HELP_SLUGS) {
    const raw = files[`./${slug}.md`];
    if (raw === undefined) continue;
    // A Windows checkout gives `?raw` text with CRLF.
    const [first = '', ...rest] = raw.replace(/\r\n?/g, '\n').split('\n');
    articles.push({ slug, title: first.replace(/^#\s+/, '').trim(), body: rest.join('\n').trim() });
  }
  return articles;
}

export async function loadArticles(locale: string): Promise<HelpArticle[]> {
  const content = locale === 'ar' ? await import('./content/ar') : await import('./content/en');
  return parseArticles(content.default);
}

/** A picture's description is searched; its file and size are not. */
const searchable = (body: string) => body.replace(/^!\[([^\]]+)\]\(\/guide\/[^)]*\)$/gm, '$1');

/** Title matches first, then body-only matches, each group in article order. An empty query returns everything. */
export function filterArticles(articles: HelpArticle[], query: string): HelpArticle[] {
  const needle = searchFold(query).trim();
  if (needle === '') return articles;
  const inTitle = articles.filter((a) => searchFold(a.title).includes(needle));
  const inBody = articles.filter((a) => !inTitle.includes(a) && searchFold(searchable(a.body)).includes(needle));
  return [...inTitle, ...inBody];
}
