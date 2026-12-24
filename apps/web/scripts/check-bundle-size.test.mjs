// node --test scripts/check-bundle-size.test.mjs (part of the web `test` script).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { staticImports } from './check-bundle-size.mjs';

const SCRIPT = fileURLToPath(new URL('./check-bundle-size.mjs', import.meta.url));
const KB = 1024;
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A chunk whose gzip size is about `kb` KB: random bytes do not compress (gzip adds a few dozen bytes). */
function chunk(header, kb) {
  return Buffer.concat([Buffer.from(header + '\n'), randomBytes(Math.round(kb * KB))]);
}

function dist(files) {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-size-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-A1.js"></script></head></html>');
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, 'assets', name), content);
  return dir;
}

/** A build with everything production has: no reserve is held back. */
const PRODUCTION = { VITE_SENTRY_DSN: 'https://k@o1.ingest.de.sentry.io/1', SENTRY_AUTH_TOKEN: 'made-up' };

function run(dir, env = PRODUCTION) {
  const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', env: { ...process.env, VITE_SENTRY_DSN: '', SENTRY_AUTH_TOKEN: '', ...env } });
  return { status: result.status, out: result.stdout + result.stderr };
}

describe('check-bundle-size', () => {
  it('fails a 220 KB entry', () => {
    const { status, out } = run(dist({ 'index-A1.js': chunk('console.log(1);', 220) }));
    assert.equal(status, 1);
    assert.match(out, /initial JS is 220\.\d\d KB gzip, over the 210\.00 KB budget/);
  });

  it('keeps room for the error tracking a plain build does not have (D-215)', () => {
    const dir = dist({ 'index-A1.js': chunk('console.log(1);', 209) });
    assert.equal(run(dir).status, 0);
    const plain = run(dir, {});
    assert.equal(plain.status, 1);
    assert.match(plain.out, /initial JS is 209\.\d\d KB gzip, over the 208\.25 KB budget/);
  });

  it('passes a 205 KB entry (the budget is 210 KB since M25, D-196)', () => {
    const { status, out } = run(dist({ 'index-A1.js': chunk('console.log(1);', 205) }));
    assert.equal(status, 0, out);
    assert.match(out, /initial JS: 205\.\d\d KB gzip of 210\.00 KB/);
  });

  it('passes a 150 KB entry with an 80 KB lazy chunk', () => {
    const { status, out } = run(dist({
      'index-A1.js': chunk('const load=()=>import("./Lazy-B2.js");', 150),
      'Lazy-B2.js': chunk('export const x=1;', 80),
    }));
    assert.equal(status, 0, out);
    assert.match(out, /assets\/Lazy-B2\.js\s+80\.\d\d\s+lazy/);
    assert.match(out, /initial JS: 150\.\d\d KB gzip/);
  });

  it('fails a 120 KB entry that statically imports a 100 KB vendor chunk, though no one file is over', () => {
    // Just under the lazy limit on its own, so only the summed initial JS can fail this.
    const vendor = chunk('export const v=1;', 99.8);
    assert.ok(gzipSync(vendor, { level: 9 }).length <= 100 * KB);
    const { status, out } = run(dist({
      'index-A1.js': chunk('import{v as a}from"./vendor-C3.js";', 120),
      'vendor-C3.js': vendor,
    }));
    assert.equal(status, 1);
    assert.match(out, /assets\/vendor-C3\.js\s+\d+\.\d\d\s+initial/);
    assert.match(out, /initial JS is 2(19|20)\.\d\d KB gzip, over the 210\.00 KB budget/);
    assert.doesNotMatch(out, /lazy chunk/);
  });

  it('follows static imports and re-exports at the top, never dynamic import()', () => {
    const code = 'import{a as b}from"./a.js";import"./b.js";export{c}from"./c.js";import x from "react";\nconst d=()=>import("./d.js");';
    assert.deepEqual(staticImports(code), ['./a.js', './b.js', './c.js']);
  });

  it('reads past the preload map Vite puts first in a chunk with dynamic imports', () => {
    const code = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/a.js","assets/index.css"])))=>i.map(i=>d[i]);\n'
      + 'import{r as c}from"./index-A1.js";import{C as P}from"./Dialog-B2.js";\nconst x=()=>import("./Lazy.js");';
    assert.deepEqual(staticImports(code), ['./index-A1.js', './Dialog-B2.js']);
  });

  it('finds an import that follows helper code, as Rollup emits for a manualChunks vendor chunk', () => {
    const code = 'var r=Object.defineProperty;var a=(t,i)=>r(t,i);import{D as f1}from"./vendor-dexie-C3.js";var x=a.import;';
    assert.deepEqual(staticImports(code), ['./vendor-dexie-C3.js']);
  });
});
