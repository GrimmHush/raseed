import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyDocumentDirection, MANIFEST_HREF } from '../i18n';

function addHead(html: string): void {
  document.head.insertAdjacentHTML('beforeend', html);
}

describe('the manifest link follows the UI language (M22 Task 14)', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
  });
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('names both manifests', () => {
    expect(MANIFEST_HREF).toEqual({ en: '/manifest.webmanifest', ar: '/manifest-ar.webmanifest' });
  });

  it('points the manifest link at the Arabic manifest in Arabic and back', () => {
    addHead('<link rel="manifest" href="/manifest.webmanifest">');
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
    applyDocumentDirection('ar');
    expect(link.getAttribute('href')).toBe('/manifest-ar.webmanifest');
    applyDocumentDirection('en');
    expect(link.getAttribute('href')).toBe('/manifest.webmanifest');
  });

  it('does nothing without a manifest link (dev server)', () => {
    expect(() => applyDocumentDirection('ar')).not.toThrow();
    expect(document.head.querySelector('link[rel="manifest"]')).toBeNull();
    expect(document.head.querySelector('meta[name="apple-mobile-web-app-title"]')).toBeNull();
  });

  it('swaps the iOS title', () => {
    addHead('<meta name="apple-mobile-web-app-title" content="Raseed Stock">');
    const meta = document.head.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]')!;
    applyDocumentDirection('ar');
    expect(meta.content).toBe('رصيد ستوك');
    applyDocumentDirection('en');
    expect(meta.content).toBe('Raseed Stock');
  });
});
