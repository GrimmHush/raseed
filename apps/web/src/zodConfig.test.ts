import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The CSP has no 'unsafe-eval', so zod's eval probe and its compiled parsers are CSP violations (M25 Task 5,
// packages/shared/src/zod-config.ts). The web gets zod only through @raseed/shared.
describe('zod never attempts eval', () => {
  afterEach(() => vi.restoreAllMocks());

  it("shared's entry makes zod jitless before any schema module", () => {
    const index = readFileSync(resolve(process.cwd(), '../../packages/shared/src/index.ts'), 'utf8');
    expect(index.match(/^(import|export) [^\r\n]*/m)?.[0]).toBe("import './zod-config';");
  });

  // M37: the package says its modules have no side effects, so the build drops unused ones. It would drop this one too.
  it('the package keeps zod-config, the entry that loads it and the decimal rounding out of what a build may drop', () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), '../../packages/shared/package.json'), 'utf8')) as { sideEffects: string[] };
    expect(pkg.sideEffects).toEqual(['**/index.*', '**/zod-config.*', '**/money.*']);
  });

  it('a shared object schema parses without calling Function', async () => {
    const fn = vi.spyOn(globalThis, 'Function');
    const { createItemSchema } = await import('@raseed/shared');

    const parsed = createItemSchema.safeParse({
      code: 'C-1',
      nameEn: 'Cement',
      categoryId: '0b5f2b5e-9a7c-4f62-8f43-0d7e8d3c2a11',
      unit: 'bag',
    });
    expect(parsed.success).toBe(true);
    expect(fn).not.toHaveBeenCalled();
  });
});
