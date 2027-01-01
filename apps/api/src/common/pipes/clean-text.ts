/** Drops NUL and half of a surrogate pair (an emoji cut in two). Postgres text and jsonb refuse both. */
const storable = (text: string): string => text.replaceAll('\u0000', '').replace(/\p{Surrogate}/gu, '');

/**
 * D-236: drops the characters no text column can hold from every string of a parsed request, in place. Nobody types them
 * and nobody can see them, so dropping them (as an import does, `cleanCellText`) beats refusing an entry for something
 * the user cannot find. A password is left exactly as sent: it is hashed, never stored.
 * A loop, not recursion: a body may nest deeper than the stack.
 */
export function cleanText(value: unknown): unknown {
  if (typeof value === 'string') return storable(value);
  const queue: unknown[] = [value];
  while (queue.length > 0) {
    const node = queue.pop();
    if (typeof node !== 'object' || node === null) continue;
    const record = node as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const child = record[key];
      if (typeof child !== 'string') queue.push(child);
      else if (!/password/i.test(key)) {
        const cleaned = storable(child);
        if (cleaned !== child) record[key] = cleaned;
      }
    }
  }
  return value;
}
