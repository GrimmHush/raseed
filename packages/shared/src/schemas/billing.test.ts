import { describe, expect, it } from 'vitest';
import { billingQuoteQuerySchema, cancelSchema, extraSeatsPurchaseSchema, formatInvoiceNumber, paymentMethodsFor } from './billing';
import { platformCompanyCountrySchema } from './platform';

describe('billing schemas (D-050, D-051)', () => {
  it('formats invoice numbers as INV-000123', () => {
    expect(formatInvoiceNumber(1)).toBe('INV-000001');
    expect(formatInvoiceNumber(123)).toBe('INV-000123');
    expect(formatInvoiceNumber(1_234_567)).toBe('INV-1234567');
  });

  it('a quote names the fields its kind needs; qty arrives as text and is coerced', () => {
    expect(billingQuoteQuerySchema.safeParse({ kind: 'SUBSCRIPTION', planId: 'BASIC', interval: 'MONTHLY' }).success).toBe(true);
    expect(billingQuoteQuerySchema.safeParse({ kind: 'SUBSCRIPTION', planId: 'BASIC' }).success).toBe(false);
    expect(billingQuoteQuerySchema.safeParse({ kind: 'UPGRADE' }).success).toBe(false);
    const seats = billingQuoteQuerySchema.parse({ kind: 'EXTRA_SEAT', projectId: '00000000-0000-4000-8000-000000000001', qty: '3' });
    expect(seats.qty).toBe(3);
    expect(billingQuoteQuerySchema.safeParse({ kind: 'EXTRA_SEAT', projectId: '00000000-0000-4000-8000-000000000001', qty: '51' }).success).toBe(false);
    expect(billingQuoteQuerySchema.safeParse({ kind: 'SETUP_FEE' }).success).toBe(false);
  });

  it('extra seats are bought 1 to 50 at a time', () => {
    const projectId = '00000000-0000-4000-8000-000000000001';
    expect(extraSeatsPurchaseSchema.safeParse({ projectId, qty: 1 }).success).toBe(true);
    expect(extraSeatsPurchaseSchema.safeParse({ projectId, qty: 50 }).success).toBe(true);
    expect(extraSeatsPurchaseSchema.safeParse({ projectId, qty: 0 }).success).toBe(false);
    expect(extraSeatsPurchaseSchema.safeParse({ projectId, qty: 51 }).success).toBe(false);
  });

  it('cancellation must be confirmed', () => {
    expect(cancelSchema.safeParse({ confirm: true }).success).toBe(true);
    expect(cancelSchema.safeParse({ confirm: false }).success).toBe(false);
    expect(cancelSchema.safeParse({}).success).toBe(false);
  });
});

describe('payment methods by country (M15, C18, D-123)', () => {
  it('offers M-Pesa to KE and to a company with no country; a set non-KE country gets card only', () => {
    expect(paymentMethodsFor('KE')).toEqual(['MPESA', 'CARD']);
    expect(paymentMethodsFor(null)).toEqual(['MPESA', 'CARD']);
    expect(paymentMethodsFor('EG')).toEqual(['CARD']);
    expect(paymentMethodsFor('TR')).toEqual(['CARD']);
  });

  it('the platform country body takes two letters (upper-cased) or null, and nothing else', () => {
    expect(platformCompanyCountrySchema.parse({ country: 'ke' })).toEqual({ country: 'KE' });
    expect(platformCompanyCountrySchema.parse({ country: null })).toEqual({ country: null });
    for (const country of ['K', 'KEN', '1A', '', undefined]) {
      expect(platformCompanyCountrySchema.safeParse({ country }).success).toBe(false);
    }
    expect(platformCompanyCountrySchema.safeParse({ country: 'KE', extra: 1 }).success).toBe(false);
  });
});
