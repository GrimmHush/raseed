import type { BillingPlan, LocaleValue } from '@raseed/shared';
import { CANONICAL_ORIGIN } from './site';
import { landingPath } from './head';

/** schema.org SoftwareApplication for the landing, with one USD Offer per live plan (M19 T2). */
export function softwareApplicationJsonLd(plans: BillingPlan[], locale: LocaleValue): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Raseed Stock',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web, Android, iOS',
    inLanguage: locale,
    url: CANONICAL_ORIGIN + landingPath(locale),
    ...(plans.length > 0
      ? {
          offers: plans.map((p) => ({
            '@type': 'Offer',
            name: p.id,
            price: String(p.monthlyPriceUsd),
            priceCurrency: 'USD',
          })),
        }
      : {}),
  };
}
