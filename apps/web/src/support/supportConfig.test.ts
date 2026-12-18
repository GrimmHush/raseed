import { describe, expect, it } from 'vitest';
import { CONTACT_EMAIL, mailtoLink, readSupportConfig, whatsappLink } from './supportConfig';

describe('readSupportConfig (M18 Task 10, Q4, D-167)', () => {
  it('unset: info@raseedstock.com, and no WhatsApp', () => {
    expect(CONTACT_EMAIL).toBe('info@raseedstock.com');
    expect(readSupportConfig({})).toEqual({ email: CONTACT_EMAIL, whatsapp: null, statusUrl: null });
    expect(readSupportConfig({ VITE_SUPPORT_EMAIL: '', VITE_SUPPORT_WHATSAPP: '' })).toEqual({ email: CONTACT_EMAIL, whatsapp: null, statusUrl: null });
  });

  it('set: the support address and the number, trimmed, with a leading + dropped', () => {
    expect(readSupportConfig({ VITE_SUPPORT_EMAIL: ' support@raseedstock.com ', VITE_SUPPORT_WHATSAPP: ' +254700000001 ' }))
      .toEqual({ email: 'support@raseedstock.com', whatsapp: '254700000001', statusUrl: null });
  });

  it.each([
    ['a second recipient', 'support@raseedstock.com,other@example.com'],
    ['a header', 'support@raseedstock.com?cc=other@example.com'],
    ['an encoded header', 'support@raseedstock.com%3Fcc=x@example.com'],
    ['white space', 'support @raseedstock.com'],
    ['no domain', 'support@'],
    ['not an address', 'support'],
  ])('a malformed email (%s) counts as unset', (_label, value) => {
    expect(readSupportConfig({ VITE_SUPPORT_EMAIL: value }).email).toBe(CONTACT_EMAIL);
  });

  it.each([
    ['spaces inside', '254 700 000 001'],
    ['a leading 0', '0700000001'],
    ['too long', '2547000000011111'],
    ['too short', '25470'],
    ['text', '254700000001?text=hi'],
    ['a URL', 'https://wa.me/254700000001'],
  ])('a malformed WhatsApp number (%s) counts as unset', (_label, value) => {
    expect(readSupportConfig({ VITE_SUPPORT_WHATSAPP: value }).whatsapp).toBeNull();
  });

  it('a value that is not a string counts as unset', () => {
    expect(readSupportConfig({ VITE_SUPPORT_EMAIL: true, VITE_SUPPORT_WHATSAPP: 254700000001, VITE_STATUS_URL: 5 })).toEqual({ email: CONTACT_EMAIL, whatsapp: null, statusUrl: null });
  });

  // R15 (D-179): the status page link is hidden until a clean https URL is set.
  it('VITE_STATUS_URL: an https URL is kept, trimmed', () => {
    expect(readSupportConfig({ VITE_STATUS_URL: ' https://raseed.betteruptime.com ' }).statusUrl).toBe('https://raseed.betteruptime.com');
    expect(readSupportConfig({ VITE_STATUS_URL: 'https://status.raseedstock.com/page-1' }).statusUrl).toBe('https://status.raseedstock.com/page-1');
  });

  it.each([
    ['http', 'http://raseed.betteruptime.com'],
    ['javascript', 'javascript:alert(1)'],
    ['a query', 'https://x.com/a?b'],
    ['a fragment', 'https://x.com/#a'],
    ['credentials', 'https://u:p@x.com'],
    ['empty', ''],
  ])('VITE_STATUS_URL with %s counts as unset', (_label, value) => {
    expect(readSupportConfig({ VITE_STATUS_URL: value }).statusUrl).toBeNull();
  });
});

describe('links', () => {
  it('WhatsApp is the number alone: no prefilled text (D-147)', () => {
    expect(whatsappLink('254700000001')).toBe('https://wa.me/254700000001');
  });

  it('mailto encodes the subject and body, so neither can add a header', () => {
    const href = mailtoLink('info@raseedstock.com', 'Problem report', 'line 1\nline 2 & cc=x@example.com?');
    expect(href).toBe('mailto:info@raseedstock.com?subject=Problem%20report&body=line%201%0Aline%202%20%26%20cc%3Dx%40example.com%3F');
    expect(mailtoLink('info@raseedstock.com', 'Suggestion')).toBe('mailto:info@raseedstock.com?subject=Suggestion');
  });
});
