import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Audit-10 item 11 (M14): the PDF Chromium is the one playwright-core installs, so three pins must move in
 * step: the API's playwright-core, the Chromium the API image installs (apps/api/Dockerfile), and the root
 * @playwright/test the browser suite runs. A Dependabot bump changes the two package.json files only;
 * this test fails until the Dockerfile line follows.
 */
const repo = join(__dirname, '..', '..', '..');
const read = (path: string): string => readFileSync(join(repo, path), 'utf8');

describe('Playwright versions agree (audit-10 item 11)', () => {
  it('apps/api/Dockerfile installs the Chromium of apps/api/package.json\'s playwright-core, which is the root @playwright/test', () => {
    const api = (JSON.parse(read('apps/api/package.json')) as { dependencies: Record<string, string> }).dependencies['playwright-core'];
    const root = (JSON.parse(read('package.json')) as { devDependencies: Record<string, string> }).devDependencies['@playwright/test'];
    const docker = [...read('apps/api/Dockerfile').matchAll(/playwright-core@(\S+)/g)].map((m) => m[1]);

    expect(api).toMatch(/^\d+\.\d+\.\d+$/); // an exact pin, not a range
    expect(docker.length).toBeGreaterThan(0); // the install line exists: a renamed line must not pass vacuously
    expect(docker).toEqual(docker.map(() => api));
    expect(root).toBe(api);
  });
});
