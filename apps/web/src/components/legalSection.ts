/**
 * M31 Task 1: `/privacy` and `/refunds` show one part of the published Terms body, so the Terms page and these two pages
 * always read the same text. The body is Markdown (`Markdown.tsx`), and a part starts at a heading.
 */
export type LegalSectionName = 'privacy' | 'refunds';

const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const ANCHOR = /\{#([a-z][a-z0-9-]{0,40})\}$/;
/** The refund section's number in Part A, for versions published before it had its own `{#refunds}` anchor. */
const REFUNDS_NUMBER = /^11\.\s/;

/** The lines from the first heading at or after `from` that `matches`, up to the next heading of its level or higher. */
function sectionAt(lines: string[], from: number, matches: (text: string) => boolean): string[] | null {
  for (let start = from; start < lines.length; start += 1) {
    const heading = HEADING.exec(lines[start]!);
    if (!heading || !matches(heading[2]!)) continue;
    const level = heading[1]!.length;
    const rest = lines.slice(start + 1);
    const length = rest.findIndex((line) => (HEADING.exec(line)?.[1]!.length ?? Infinity) <= level);
    return [lines[start]!, ...(length === -1 ? rest : rest.slice(0, length))];
  }
  return null;
}

const hasAnchor = (id: string) => (text: string) => ANCHOR.exec(text)?.[1] === id;

/**
 * One part of a version's body, or null when the version has no such part. A link to an anchor outside the part
 * (`#terms`) is pointed at that version's full page, where the anchor exists.
 */
export function legalSection(body: string, name: LegalSectionName, version: string): string | null {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const terms = name === 'refunds' ? sectionAt(lines, 0, hasAnchor('terms')) : null;
  const found = sectionAt(lines, 0, hasAnchor(name)) ?? (terms && sectionAt(terms, 1, (text) => REFUNDS_NUMBER.test(text)));
  if (!found) return null;
  const own = new Set(found.map((line) => ANCHOR.exec(HEADING.exec(line)?.[2] ?? '')?.[1]).filter(Boolean));
  return found
    .join('\n')
    .replace(/\]\(#([a-z][a-z0-9-]{0,40})\)/g, (link, id: string) => (own.has(id) ? link : `](/terms/${version}#${id})`))
    .replace(/\n+(?:-{3,}\s*)?$/, '\n');
}
