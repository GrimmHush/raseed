import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import enSettings from './en/settings.json';
import arSettings from './ar/settings.json';

const API_SRC = join(__dirname, '../../../api/src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Every code the API writes as an `action:` value, including both arms of a ternary on that line. */
function writtenActions(): string[] {
  const codes = new Set<string>();
  for (const file of sources(API_SRC)) {
    for (const line of readFileSync(file, 'utf8').matchAll(/\baction:\s*([^\n]*)/g)) {
      for (const code of line[1]!.matchAll(/'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'/g)) codes.add(code[1]!);
    }
  }
  return [...codes].sort();
}

describe('audit action labels', () => {
  const codes = writtenActions();

  it('finds the codes the API writes', () => {
    expect(codes.length).toBeGreaterThan(20);
  });

  it.each([['en', enSettings], ['ar', arSettings]] as const)('%s labels every action code the API writes', (_l, settings) => {
    const have = Object.keys(settings.audit.actions);
    expect(codes.filter((code) => !have.includes(code))).toEqual([]);
  });
});
