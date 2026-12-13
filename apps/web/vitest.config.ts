import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      // Final review I2, a backstop only: a test that takes 1 s alone must not fail at 5 s on a loaded machine.
      testTimeout: 15_000,
      include: ['src/**/*.test.{ts,tsx}', 'security-headers.test.ts', 'security-txt.test.ts', 'sentry-dsn.test.ts'],
    },
  }),
);
