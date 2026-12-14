import { errorContractBreaches } from './helpers/error-contract';

/**
 * M15 (C8, C9, D-127): fails the file when any error response it caused broke the error contract
 * (test/helpers/error-contract.ts). A `setupFilesAfterEnv` file, not part of setup-env.ts: `afterAll` does not exist
 * yet when `setupFiles` run. It imports only the contract helper (and @raseed/shared), never helpers/app.ts, so no
 * AppModule loads before a spec has set its environment.
 *
 * Known limit (accepted, M15 Task 11 review M2): jest-circus runs a block's afterAll hooks in declaration order, and
 * this one is declared before any spec's, so an error answered from a spec's own top-level afterAll (a cleanup call)
 * is recorded after this check has run and fails nothing. Requests made in tests and in beforeAll/afterEach are checked.
 */
afterAll(() => {
  const breaches = errorContractBreaches();
  if (breaches.length > 0) {
    throw new Error(`error contract broken by ${breaches.length} response(s):\n${[...new Set(breaches)].slice(0, 50).join('\n')}`);
  }
});
