/**
 * Where the in-app support dialog points (M18 Task 10, owner answers O3 and Q4, ruling M18-e, D-167).
 *
 * Both values are build-time web variables (Dockerfile ARGs, as VITE_SENTRY_DSN is), not an API call: the dialog must
 * work signed out and offline. The owner sets them on the Railway `web` service, and a change reaches a phone with the
 * next PWA update.
 */

/** General enquiries (an ImprovMX alias, forwarded to the owner). The landing footer shows it; support falls back to it (Q4). */
export const CONTACT_EMAIL = 'info@raseedstock.com';

/**
 * M27 (owner answer 2026-12-22, D-198, plan ruling 16): the support WhatsApp number, +254 795 029 950, as E.164 digits.
 * Used when VITE_SUPPORT_WHATSAPP is unset or malformed; a valid VITE_SUPPORT_WHATSAPP still wins.
 */
export const SUPPORT_WHATSAPP = '254795029950';

export interface SupportConfig {
  /** The address the dialog shows and mails to: VITE_SUPPORT_EMAIL, else CONTACT_EMAIL. */
  email: string;
  /** VITE_SUPPORT_WHATSAPP as E.164 digits (country code first, no `+`), else SUPPORT_WHATSAPP (M27). */
  whatsapp: string;
  /** VITE_STATUS_URL, an https URL with no query or fragment; null hides the footer status link (R15, D-179). */
  statusUrl: string | null;
}

/**
 * E.164: a country code that does not start with 0, then up to 15 digits in all. Digits only, so nothing else can reach
 * the wa.me link.
 */
const WHATSAPP_DIGITS = /^[1-9]\d{6,14}$/;

/** An https origin with an optional plain path: no query, fragment, credentials or port, so nothing else can reach the link. */
const STATUS_URL = /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~/-]*)?$/;

/**
 * A plain address. No `?`, `&`, `%`, `,`, `;`, quotes or white space, so the value cannot add a recipient or a
 * header to the `mailto:` link it is put in.
 */
const EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/**
 * Reads the three variables. A malformed value counts as unset: a typo in a Railway variable must never put a broken or
 * foreign link in front of a customer. Spaces are trimmed, and a leading `+` on the number is allowed and dropped.
 */
export function readSupportConfig(env: Record<string, unknown>): SupportConfig {
  const rawEmail = typeof env.VITE_SUPPORT_EMAIL === 'string' ? env.VITE_SUPPORT_EMAIL.trim() : '';
  const rawWhatsapp = typeof env.VITE_SUPPORT_WHATSAPP === 'string' ? env.VITE_SUPPORT_WHATSAPP.trim().replace(/^\+/, '') : '';
  const rawStatus = typeof env.VITE_STATUS_URL === 'string' ? env.VITE_STATUS_URL.trim() : '';
  return {
    email: EMAIL.test(rawEmail) ? rawEmail : CONTACT_EMAIL,
    whatsapp: WHATSAPP_DIGITS.test(rawWhatsapp) ? rawWhatsapp : SUPPORT_WHATSAPP,
    statusUrl: STATUS_URL.test(rawStatus) ? rawStatus : null,
  };
}

/** This build's support channels. */
export function supportConfig(): SupportConfig {
  return readSupportConfig(import.meta.env);
}

/**
 * M27: the number as people read it, `+254 795 029 950` for a Kenyan number (+254, then 3, 3 and 3 digits); any other
 * number as `+` and its digits.
 */
export function displayWhatsapp(digits: string): string {
  const kenyan = /^254(\d{3})(\d{3})(\d{3})$/.exec(digits);
  return kenyan ? `+254 ${kenyan[1]} ${kenyan[2]} ${kenyan[3]}` : `+${digits}`;
}

/** The chat link: the number alone, never a prefilled message (D-147: customer data stays off WhatsApp). */
export function whatsappLink(digits: string): string {
  return `https://wa.me/${digits}`;
}

/** A `mailto:` link with the subject and body encoded, so no text in them can add a header. */
export function mailtoLink(email: string, subject: string, body?: string): string {
  const query = [`subject=${encodeURIComponent(subject)}`, ...(body ? [`body=${encodeURIComponent(body)}`] : [])].join('&');
  return `mailto:${email}?${query}`;
}
