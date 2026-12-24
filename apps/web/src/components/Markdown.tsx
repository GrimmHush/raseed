import { Fragment, type ReactNode } from 'react';

/**
 * M17c Task 3 (T2, C3): the Terms bodies are Markdown held in `terms_versions`. The web has no Markdown dependency, so
 * this small renderer covers what the legal texts use: headings, paragraphs, nested lists, pipe tables, block quotes,
 * rules, and bold, emphasis, code and links inline.
 *
 * Safety: it parses to React elements, never to an HTML string, so every character of the source is text (React escapes
 * it) and no `dangerouslySetInnerHTML` is involved. A link is rendered only for `http:`, `https:`, `mailto:` or a
 * same-site path; anything else (`javascript:`, `data:`) stays as its literal text.
 *
 * Headings move one level down (`#` is an h2), so the page around the body keeps its one h1.
 *
 * D-199: one version body holds the Terms, the Privacy Policy and the DPA, so a heading may end in an anchor,
 * `# Part B: Privacy Policy {#privacy}`, which becomes the heading's `id` (lower-case letters, digits and hyphens only),
 * and a link may point at one, `[Privacy Policy](#privacy)`.
 *
 * M30 (D-213): the role guides show pictures of the app. A picture is a line of its own, with a description and its
 * size on the page, `![The receipt form](/guide/roles/en/storekeeper-receipt.png "360x640")`, and only from `/guide/`;
 * anything else never loads a picture (at most, its `[text](link)` part is an ordinary link). The size holds the picture's place while it loads.
 */

type Block =
  | { kind: 'heading'; level: number; text: string; id: string | null }
  | { kind: 'paragraph'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'rule' }
  | { kind: 'image'; alt: string; src: string; width: number; height: number }
  | { kind: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { kind: 'table'; header: string[]; rows: string[][] };

interface ListItem {
  text: string;
  children: Block[];
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
/** An explicit heading anchor at the end of the heading text: `{#privacy}`. */
const HEADING_ANCHOR = /\s*\{#([a-z][a-z0-9-]{0,40})\}$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const IMAGE = /^\s{0,3}!\[([^\]]+)\]\((\/guide\/[a-z0-9/-]+\.png) "(\d{2,4})x(\d{2,4})"\)\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const isBlank = (line: string) => line.trim() === '';

/**
 * Whether `line` starts a block other than a paragraph (so it ends a running paragraph). As in CommonMark, an ordered
 * item interrupts a paragraph only when it is numbered 1, so a hard-wrapped line that happens to begin "2026. " stays
 * part of its sentence.
 */
function startsBlock(line: string, next: string | undefined): boolean {
  const item = LIST_ITEM.exec(line);
  const listStart = item !== null && (!/\d/.test(item[2]!) || parseInt(item[2]!, 10) === 1);
  return HEADING.test(line) || RULE.test(line) || IMAGE.test(line) || listStart || QUOTE.test(line) || (TABLE_ROW.test(line) && next !== undefined && TABLE_SEPARATOR.test(next));
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Builds the list at `lines` (each a list item or its continuation), nesting by indentation. */
function buildList(lines: string[]): Block {
  const first = LIST_ITEM.exec(lines[0]!)!;
  const baseIndent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const start = ordered ? parseInt(first[2]!, 10) : 1;
  const items: ListItem[] = [];
  let i = 0;
  while (i < lines.length) {
    const m = LIST_ITEM.exec(lines[i]!);
    if (!m || m[1]!.length > baseIndent) {
      // A continuation line (or a stray deeper line before any item): joined to the current item's text.
      if (items.length === 0) items.push({ text: lines[i]!.trim(), children: [] });
      else items[items.length - 1]!.text += ` ${lines[i]!.trim()}`;
      i += 1;
      continue;
    }
    const item: ListItem = { text: m[3]!.trim(), children: [] };
    i += 1;
    const nested: string[] = [];
    while (i < lines.length) {
      const line = lines[i]!;
      const sub = LIST_ITEM.exec(line);
      if (sub && sub[1]!.length <= baseIndent) break;
      if (sub || nested.length > 0) nested.push(line);
      else item.text += ` ${line.trim()}`;
      i += 1;
    }
    if (nested.length > 0) item.children.push(buildList(nested));
    items.push(item);
  }
  return { kind: 'list', ordered, start, items };
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) { i += 1; continue; }
    const heading = HEADING.exec(line);
    if (heading) {
      const anchor = HEADING_ANCHOR.exec(heading[2]!);
      const text = anchor ? heading[2]!.slice(0, anchor.index) : heading[2]!;
      blocks.push({ kind: 'heading', level: heading[1]!.length, text, id: anchor ? anchor[1]! : null });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      i += 1;
      continue;
    }
    const image = IMAGE.exec(line);
    if (image) {
      blocks.push({ kind: 'image', alt: image[1]!, src: image[2]!, width: Number(image[3]), height: Number(image[4]) });
      i += 1;
      continue;
    }
    if (TABLE_ROW.test(line) && lines[i + 1] !== undefined && TABLE_SEPARATOR.test(lines[i + 1]!)) {
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i]!)) {
        rows.push(cells(lines[i]!));
        i += 1;
      }
      blocks.push({ kind: 'table', header, rows });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const listLines: string[] = [];
      const head = LIST_ITEM.exec(line)!;
      const ordered = /\d/.test(head[2]!);
      // An item of the other kind at the list's own indent starts a new list (as in CommonMark).
      const sameList = (l: string) => {
        const m = LIST_ITEM.exec(l);
        return m !== null && (m[1]!.length > head[1]!.length || /\d/.test(m[2]!) === ordered);
      };
      while (i < lines.length) {
        const current = lines[i]!;
        if (listLines.length > 0 && LIST_ITEM.test(current) && !sameList(current)) break;
        if (isBlank(current)) {
          // A blank line inside a list (a "loose" list): the list goes on if the next text is another item or is
          // indented under one, so `1. a`, blank, `2. b` stays one list numbered 1, 2.
          let j = i;
          while (j < lines.length && isBlank(lines[j]!)) j += 1;
          if (j < lines.length && (sameList(lines[j]!) || (!LIST_ITEM.test(lines[j]!) && indentOf(lines[j]!) > 0))) { i = j; continue; }
          break;
        }
        // A heading, rule, quote or table at the list's own indent ends it; a deeper line belongs to an item.
        if (listLines.length > 0 && !LIST_ITEM.test(current) && indentOf(current) === 0 && startsBlock(current, lines[i + 1])) break;
        listLines.push(current);
        i += 1;
      }
      blocks.push(buildList(listLines));
      continue;
    }
    if (QUOTE.test(line)) {
      const parts: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!) && !isBlank(QUOTE.exec(lines[i]!)![1]!)) {
        parts.push(QUOTE.exec(lines[i]!)![1]!.trim());
        i += 1;
      }
      if (parts.length === 0) { i += 1; continue; }
      blocks.push({ kind: 'quote', text: parts.join(' ') });
      continue;
    }
    const parts: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && !isBlank(lines[i]!) && !startsBlock(lines[i]!, lines[i + 1])) {
      parts.push(lines[i]!.trim());
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: parts.join(' ') });
  }
  return blocks;
}

/** A link target this renderer will follow; anything else is shown as text. */
export function safeHref(href: string): string | null {
  // Fix round 1 (M1): no control characters anywhere (a browser strips tabs and newlines, which can rebuild a scheme).
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(href)) return null;
  if (/^(https?:|mailto:)/i.test(href)) return href;
  // D-199: an anchor on this page (a heading's `{#id}`).
  if (/^#[a-z][a-z0-9-]{0,40}$/.test(href)) return href;
  // A same-site path only: `//host` and `/\host` (browsers read a backslash as a slash) both leave the site.
  if (/^\/(?![\\/])/.test(href)) return href;
  return null;
}

// Code first (its content is literal), then a link, bold, emphasis.
const INLINE = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const [whole, code, linkText, href, bold, em] = m;
    if (code !== undefined) out.push(<code key={key++} className="rounded bg-surface px-1 text-[0.95em]">{code}</code>);
    else if (linkText !== undefined && href !== undefined) {
      const safe = safeHref(href);
      if (safe === null) out.push(whole);
      else {
        const external = /^https?:/i.test(safe);
        out.push(
          <a
            key={key++}
            href={safe}
            className="font-medium text-brand-700 underline"
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            {inline(linkText)}
          </a>,
        );
      }
    } else if (bold !== undefined) out.push(<strong key={key++} className="font-semibold">{inline(bold)}</strong>);
    else if (em !== undefined) out.push(<em key={key++}>{inline(em)}</em>);
    last = at + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const HEADING_CLASS: Record<number, string> = {
  2: 'mt-8 text-xl font-bold text-ink',
  3: 'mt-6 text-lg font-semibold text-ink',
  4: 'mt-5 text-base font-semibold text-ink',
  5: 'mt-4 text-sm font-semibold text-ink',
  6: 'mt-4 text-sm font-semibold text-ink-muted',
};

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const level = Math.min(block.level + 1, 6);
      const Tag = `h${level}` as 'h2';
      return (
        <Tag key={key} {...(block.id ? { id: block.id, tabIndex: -1 } : {})} className={HEADING_CLASS[level]}>
          {inline(block.text)}
        </Tag>
      );
    }
    case 'paragraph':
      return <p key={key} className="mt-3 leading-relaxed">{inline(block.text)}</p>;
    case 'quote':
      return <blockquote key={key} className="mt-3 border-s-4 border-slate-200 ps-3 text-ink-muted">{inline(block.text)}</blockquote>;
    case 'rule':
      return <hr key={key} className="my-6 border-slate-200" />;
    case 'image':
      return (
        <img
          key={key}
          src={block.src}
          alt={block.alt}
          width={block.width}
          height={block.height}
          loading="lazy"
          className="mt-4 h-auto max-w-full rounded-card border border-slate-200"
        />
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          key={key}
          {...(block.ordered && block.start !== 1 ? { start: block.start } : {})}
          className={`mt-3 space-y-1 ps-6 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="leading-relaxed">
              <Fragment>{inline(item.text)}</Fragment>
              {item.children.map(renderBlock)}
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <div key={key} className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {block.header.map((c, i) => (
                  <th key={i} scope="col" className="border border-slate-200 bg-surface px-2 py-1 text-start font-semibold">{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((c, i) => (
                    <td key={i} className="border border-slate-200 px-2 py-1 align-top">{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  return <div className={className}>{parseMarkdown(source).map(renderBlock)}</div>;
}
