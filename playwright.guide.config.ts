import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

// `pnpm guide:screenshots`: captures the import guide's screenshots (e2e/capture-guide-screenshots.ts) and the role
// guides' (e2e/capture-role-guides.ts; add the file's name to run one alone)
// with the browser suite's servers, environment checks and test-database guard, all inherited from
// playwright.config.ts. A config of its own rather than a project in that one, so a plain
// `playwright test` never rewrites the committed PNGs.
export default defineConfig({
  ...base,
  testMatch: ['capture-guide-screenshots.ts', 'capture-role-guides.ts'],
  reporter: 'list',
  // One project per language, named by its locale: the script reads the name. One fixed frame for every
  // image (the guide shows them at this aspect ratio), and the browser's own UI language set to match,
  // so a native control such as the file picker is not left in English on the Arabic screenshots.
  projects: (['en', 'ar'] as const).map((lang) => ({
    name: lang,
    use: {
      browserName: 'chromium' as const,
      // The full Chromium build in new headless mode: unlike the headless shell it carries the locale
      // packs that --lang needs to put the file picker's own words in Arabic.
      channel: 'chromium',
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      locale: lang,
      // Each project starts in its own language: nothing stored means English (the product default), and
      // the Arabic project keeps the Arabic-first state the browser suite uses.
      storageState: lang === 'ar' ? './e2e/arabic-first.storage.json' : { cookies: [], origins: [] },
      launchOptions: { args: [`--lang=${lang}`] },
    },
  })),
});
