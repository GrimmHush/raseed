import type { ReactNode } from 'react';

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
  const [before = '', after = ''] = t(key, { ...extra, name: MARK }).split(MARK);
  return (
    <>
      {before}
      <bdi>{name}</bdi>
      {after}
    </>
  );
}
