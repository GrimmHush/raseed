import { describe, expect, it } from 'vitest';
import type { BillingPlan } from '@raseed/shared';
import { softwareApplicationJsonLd } from './jsonLd';

const plan = (id: BillingPlan['id'], monthlyPriceUsd: number): BillingPlan => ({
  id, monthlyPriceKes: 1, annualPriceKes: 10, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 1, extraProjectPriceKes: 1,
  monthlyPriceUsd, annualPriceUsd: monthlyPriceUsd * 10, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40,
});

describe('softwareApplicationJsonLd', () => {
  it('gives one USD Offer per plan', () => {
    const ld = softwareApplicationJsonLd([plan('BASIC', 75), plan('PROFESSIONAL', 140), plan('ENTERPRISE', 230)], 'en') as Record<string, unknown>;
    expect(ld).toMatchObject({
      '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Raseed Stock', applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Android, iOS', inLanguage: 'en', url: 'https://raseedstock.com/',
    });
    expect(ld.offers).toEqual([
      { '@type': 'Offer', name: 'BASIC', price: '75', priceCurrency: 'USD' },
      { '@type': 'Offer', name: 'PROFESSIONAL', price: '140', priceCurrency: 'USD' },
      { '@type': 'Offer', name: 'ENTERPRISE', price: '230', priceCurrency: 'USD' },
    ]);
  });

  it('points at /ar for Arabic and omits offers for an empty list', () => {
    const ld = softwareApplicationJsonLd([], 'ar');
    expect(ld).toMatchObject({ inLanguage: 'ar', url: 'https://raseedstock.com/ar' });
    expect('offers' in ld).toBe(false);
  });
});
