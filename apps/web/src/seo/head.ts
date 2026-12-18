import { useEffect } from 'react';
import { Locale, type LocaleValue } from '@raseed/shared';
import { CANONICAL_ORIGIN } from './site';

/** The landing's URL for a language (M19-c): English at `/`, Arabic at `/ar`. */
export function landingPath(locale: LocaleValue): '/' | '/ar' {
  return locale === Locale.AR ? '/ar' : '/';
}

export interface HeadSpec {
  title: string;
  description: string;
  canonicalPath: '/' | '/ar';
  jsonLd: object | null;
}

/** Marks what `applyHead` added, so the restore removes exactly that. */
const MARK = 'data-seo-head';

function absolute(path: '/' | '/ar'): string {
  return CANONICAL_ORIGIN + path;
}

/**
 * Sets the landing's head tags at runtime (M19-b, D-178): one shell serves every route, so index.html carries no
 * canonical and no og:url. Returns a restore that puts back the title and description and removes what it added.
 * The JSON-LD is built with createElement and textContent, never an HTML string, so `</script>` in a value cannot
 * end the element.
 */
export function applyHead(spec: HeadSpec): () => void {
  const previousTitle = document.title;
  document.title = spec.title;

  let meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  const createdMeta = meta === null;
  const previousDescription = meta?.getAttribute('content') ?? null;
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'description');
    meta.setAttribute(MARK, '');
    document.head.append(meta);
  }
  meta.setAttribute('content', spec.description);

  const added: HTMLElement[] = [];
  const addLink = (rel: string, href: string, hreflang?: string) => {
    const link = document.createElement('link');
    link.setAttribute('rel', rel);
    if (hreflang) link.setAttribute('hreflang', hreflang);
    link.setAttribute('href', href);
    link.setAttribute(MARK, '');
    document.head.append(link);
    added.push(link);
  };
  addLink('canonical', absolute(spec.canonicalPath));
  addLink('alternate', absolute('/'), 'en');
  addLink('alternate', absolute('/ar'), 'ar');
  addLink('alternate', absolute('/'), 'x-default');

  if (spec.jsonLd) {
    const script = document.createElement('script');
    script.setAttribute('type', 'application/ld+json');
    script.setAttribute(MARK, '');
    // JSON.stringify leaves `<` as is; escaping it keeps `</script>` and `<!--` from ever appearing in the text.
    script.textContent = JSON.stringify(spec.jsonLd).replace(/</g, '\\u003c');
    document.head.append(script);
    added.push(script);
  }

  return () => {
    document.title = previousTitle;
    if (createdMeta) meta.remove();
    else if (previousDescription === null) meta.removeAttribute('content');
    else meta.setAttribute('content', previousDescription);
    for (const el of added) el.remove();
  };
}

export function useHead(spec: HeadSpec): void {
  const { title, description, canonicalPath, jsonLd } = spec;
  const ld = jsonLd ? JSON.stringify(jsonLd) : null;
  useEffect(
    () => applyHead({ title, description, canonicalPath, jsonLd: ld ? (JSON.parse(ld) as object) : null }),
    [title, description, canonicalPath, ld],
  );
}
