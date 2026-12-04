import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { beforeEach } from 'vitest';
import { resetLocalStore } from '../offline/session';

// Each test starts with an empty local store (D-046), as it starts with a fresh fetch stub.
beforeEach(async () => {
  await resetLocalStore();
  // Most suites were written Arabic-first; the product default is now English (spec 2026-12-04).
  // Suites that test the default clear storage themselves.
  if (typeof localStorage !== 'undefined') localStorage.setItem('raseed.locale', 'ar');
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
