import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

// `pnpm screens:capture` (M12 Task 13, checklist 01 "screenshots role x route x viewport x language"): runs
// e2e/capture-screens.ts with the browser suite's servers, environment checks and test-database guard, all inherited
// from playwright.config.ts. A config of its own, like playwright.guide.config.ts, so `playwright test` never
// runs it; in CI only the `screens` workflow does. The images go to out/evidence/m12-screens/ (git-ignored: `out/` in .gitignore).
export default defineConfig({
  ...base,
  testMatch: 'capture-screens.ts',
  reporter: 'list',
  // One project per language, named by its locale: the script reads the name.
  projects: (['en', 'ar'] as const).map((lang) => ({
    name: lang,
    use: {
      browserName: 'chromium' as const,
      locale: lang,
      deviceScaleFactor: 1,
      storageState: { cookies: [], origins: [{ origin: 'http://localhost:5173', localStorage: [{ name: 'raseed.locale', value: lang }] }] },
    },
  })),
});
