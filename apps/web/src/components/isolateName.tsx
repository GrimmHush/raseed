import { Fragment, type ReactNode } from 'react';

// A private-use character that cannot occur in a translation or a name.
const MARK = '';

/**
 * Renders a translated sentence containing a user-supplied name with the name
 * isolated (<bdi>), so a Latin company or person name inside Arabic text cannot
 * reorder the punctuation around it, wherever the name falls in the sentence.
 */
export function isolateName(
  t: (key: string, options: Record<string, string | number>) => string,
  key: string,
  name: string,
  /** Other placeholders of the sentence, already formatted. */
  extra: Record<string, string | number> = {},
): ReactNode {
  return isolateValues(t, key, { name: <bdi>{name}</bdi> }, extra);
}

/**
 * The general form: each of `nodes` (a <bdi>, or a fragment holding several) takes its placeholder's place,
 * wherever the language puts it. The key stays plain text, so the same key also serves a copied summary.
 */
export function isolateValues(
  t: (key: string, options: Record<string, string | number>) => string,
  key: string,
  nodes: Record<string, ReactNode>,
  extra: Record<string, string | number> = {},
): ReactNode {
  const names = Object.keys(nodes);
  const marked = t(key, { ...extra, ...Object.fromEntries(names.map((n) => [n, `${MARK}${n}${MARK}`])) });
  // "A: <MARK>value<MARK>" splits into ["A: ", "value", ""]: the odd parts are placeholder names.
  return marked.split(MARK).map((part, i) => <Fragment key={i}>{i % 2 === 1 ? nodes[part] : part}</Fragment>);
}
