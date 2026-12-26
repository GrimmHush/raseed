import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { configure } from '@testing-library/react';
import { beforeEach } from 'vitest';
import { resetLocalStore } from '../offline/session';
import { tour } from '../tour/tourStore';

// Every fixture user is new to the app: the walkthrough would open over each screen a test renders. Tour.test.tsx turns it on.
tour.startsByItself = false;

// findBy*/waitFor wait up to 3 s instead of 1 s. Under the parallel `pnpm -r test` that CI's check job runs (API
// jest beside web vitest), a different handful of findBy* calls missed the 1 s default each run (M11 final gate); alone
// they pass. Kept under the 15 s test timeout (vitest.config.ts; final review I2). No assertion changes: a missing element still fails, later.
configure({ asyncUtilTimeout: 3000 });

// Each test starts with an empty local store (D-046), as it starts with a fresh fetch stub.
beforeEach(async () => {
  await resetLocalStore();
  // Most suites were written Arabic-first; the product default is now English (spec 2026-12-04).
  // Suites that test the default clear storage themselves.
  // M23: stored filters (raseed.filters.*) and the like must not leak from one test to the next in a file.
  if (typeof localStorage !== 'undefined') {
    localStorage.clear();
    localStorage.setItem('raseed.locale', 'ar');
  }
});

// jsdom has no modal <dialog> behaviour. The polyfill reproduces what the components rely on:
// showModal opens it, close closes it and fires `close`.
if (typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

// M22 Task 5: a data router (createBrowserRouter, createMemoryRouter) builds a `Request` for every navigation, passing
// an AbortController's signal. Under jsdom the controller is jsdom's while `Request` is Node's, which refuses a foreign
// signal ("Expected signal to be an instance of AbortSignal"; an instanceof check passes, undici's brand check does
// not). The app has no loaders or actions that could be aborted, so a signal Node refuses is dropped here.
if (typeof Request !== 'undefined') {
  const NodeRequest = Request;
  globalThis.Request = class extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, init?.signal && !acceptsSignal(init.signal) ? { ...init, signal: undefined } : init);
    }
  };
  function acceptsSignal(signal: AbortSignal): boolean {
    try {
      new NodeRequest('http://localhost/', { signal });
      return true;
    } catch {
      return false;
    }
  }
}
