import { createHash } from 'node:crypto';

/**
 * JSON with every object's keys in sorted order and no whitespace, so equal data always gives equal
 * text. `rowsSha256` (A1, Ruling F-8: over the loaded sheet, `sheetRowsSha256`) hashes it: two
 * uploads with the same data have the same hash whatever order a serializer emitted the keys in. `undefined` members are dropped, as JSON does.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}
