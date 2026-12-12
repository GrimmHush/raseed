import { DISPOSABLE_DOMAIN_COUNT, isDisposableEmail } from './disposable-email';
import { parseDomainList, renderModule } from '../../scripts/update-disposable-domains';

describe('isDisposableEmail (D-095)', () => {
  it('loads the vendored list', () => {
    expect(DISPOSABLE_DOMAIN_COUNT).toBeGreaterThan(1000);
  });

  it('refuses a listed domain, in any case', () => {
    expect(isDisposableEmail('x@mailinator.com')).toBe(true);
    expect(isDisposableEmail('X@MailInator.COM')).toBe(true);
  });

  it('refuses a subdomain of a listed domain', () => {
    expect(isDisposableEmail('x@sub.mailinator.com')).toBe(true);
    expect(isDisposableEmail('x@a.b.mailinator.com')).toBe(true);
  });

  it('accepts the common real providers', () => {
    for (const domain of ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'proton.me']) {
      expect(isDisposableEmail(`someone@${domain}`)).toBe(false);
    }
  });

  it('does not match on a suffix that is not a whole label, nor on the bare TLD', () => {
    expect(isDisposableEmail('x@zzmailinator.com')).toBe(false);
    expect(isDisposableEmail('x@com')).toBe(false);
    expect(isDisposableEmail('no-at-sign')).toBe(false);
  });

  it('accepts every domain the test suites and scripts sign up with', () => {
    // Swept from apps/api/test, apps/api/scripts, e2e/, scripts/ and docker/ on 2026-12-12 (D-095).
    for (const domain of [
      'example.com', 'example.co.ke', 'acme.co.ke', 'b.co', 'x.co', 'k.co', 'horseman.com', 'raseedstock.com',
      'raseed.test', 'raseed.example', 'raseed.local', 'pilot.example.com', 'example.test',
    ]) {
      expect(isDisposableEmail(`someone@${domain}`)).toBe(false);
    }
  });
});

describe('update-disposable-domains', () => {
  it('lowercases, de-duplicates and sorts, skipping blanks and comments', () => {
    const text = ['# c', 'B.example', '', 'a.example', 'b.example', ...Array.from({ length: 1000 }, (_, i) => `d${i}.example`)].join('\r\n');
    const out = parseDomainList(text);
    expect(out.slice(0, 2)).toEqual(['a.example', 'b.example']);
    expect(out).toHaveLength(1002);
  });

  it('refuses a line that is not a domain, and a suspiciously short list', () => {
    expect(() => parseDomainList('a.example\nnot a domain\n')).toThrow(/line 2/);
    expect(() => parseDomainList('a.example\n')).toThrow(/refusing/);
  });

  it('renders a module whose text round-trips', () => {
    const src = renderModule(['a.example', 'b.example'], '2026-12-12');
    expect(src).toContain('// Entries: 2');
    expect(src).toContain('CC0');
    expect(src).toContain('`\na.example\nb.example\n`');
  });
});
