import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyHead, landingPath, type HeadSpec } from './head';

const SPEC: HeadSpec = { title: 'T', description: 'D', canonicalPath: '/ar', jsonLd: { name: 'Raseed Stock' } };

function reset() {
  document.head.querySelectorAll('[data-seo-head], link[rel=canonical], link[rel=alternate], script[type="application/ld+json"], meta[name=description]').forEach((e) => e.remove());
}

describe('applyHead', () => {
  beforeEach(() => {
    reset();
    document.title = 'Before';
    const m = document.createElement('meta');
    m.setAttribute('name', 'description');
    m.setAttribute('content', 'old description');
    document.head.append(m);
  });
  afterEach(reset);

  it('writes the canonical, the three alternates, the title, the description and the JSON-LD', () => {
    applyHead(SPEC);
    expect(document.title).toBe('T');
    expect(document.head.querySelector('meta[name=description]')?.getAttribute('content')).toBe('D');
    expect(document.head.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe('https://raseedstock.com/ar');
    const alts = [...document.head.querySelectorAll('link[rel=alternate][hreflang]')].map((l) => [l.getAttribute('hreflang'), l.getAttribute('href')]);
    expect(alts).toEqual([['en', 'https://raseedstock.com/'], ['ar', 'https://raseedstock.com/ar'], ['x-default', 'https://raseedstock.com/']]);
    const ld = document.head.querySelectorAll('script[type="application/ld+json"]');
    expect(ld).toHaveLength(1);
    expect(JSON.parse(ld[0]!.textContent!)).toEqual({ name: 'Raseed Stock' });
  });

  it('puts everything back on restore', () => {
    const restore = applyHead(SPEC);
    restore();
    expect(document.title).toBe('Before');
    expect(document.head.querySelector('meta[name=description]')?.getAttribute('content')).toBe('old description');
    expect(document.head.querySelector('link[rel=canonical]')).toBeNull();
    expect(document.head.querySelectorAll('link[rel=alternate]')).toHaveLength(0);
    expect(document.head.querySelector('script[type="application/ld+json"]')).toBeNull();
  });

  it('removes a description tag it created', () => {
    document.head.querySelector('meta[name=description]')!.remove();
    const restore = applyHead(SPEC);
    expect(document.head.querySelector('meta[name=description]')).not.toBeNull();
    restore();
    expect(document.head.querySelector('meta[name=description]')).toBeNull();
  });

  it('keeps a plan name containing </script> inside the script text', () => {
    applyHead({ ...SPEC, jsonLd: { name: '</script><img src=x onerror=alert(1)>' } });
    const scripts = document.head.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.textContent).not.toContain('</script>');
    expect(JSON.parse(scripts[0]!.textContent!).name).toBe('</script><img src=x onerror=alert(1)>');
    expect(document.head.querySelector('img')).toBeNull();
  });

  it('maps a language to its landing path', () => {
    expect(landingPath('en')).toBe('/');
    expect(landingPath('ar')).toBe('/ar');
  });
});
