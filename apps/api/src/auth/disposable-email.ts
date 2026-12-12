import { DISPOSABLE_DOMAINS_TEXT } from './disposable-domains.generated';

/** Built once at module load from the vendored list (D-095). */
const DISPOSABLE = new Set(DISPOSABLE_DOMAINS_TEXT.split('\n').filter((d) => d !== ''));

/**
 * D-095: true when the email's domain, or any parent domain of it, is on the vendored disposable-email-domains
 * list (`x.mailinator.com` is refused as `mailinator.com` is). The walk stops before the bare TLD, which is
 * never a listed entry. Case-insensitive; the domain is what follows the last '@'.
 */
export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const labels = email.slice(at + 1).trim().toLowerCase().split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    if (DISPOSABLE.has(labels.slice(i).join('.'))) return true;
  }
  return false;
}

/** The number of listed domains (tests assert the list loaded). */
export const DISPOSABLE_DOMAIN_COUNT = DISPOSABLE.size;
