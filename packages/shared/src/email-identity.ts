/**
 * D-095: the key that makes address variants of one mailbox count as one address at signup. Stored on
 * `companies."signupEmailKey"` (UNIQUE), so one mailbox can start one trial however it is spelled.
 *
 * - lowercase and trim; the domain is what follows the LAST '@';
 * - the local part drops everything from its first '+' (sub-addressing), on every domain;
 * - gmail.com and googlemail.com are one domain (keyed as gmail.com), where dots in the local part are ignored;
 * - a local part that the rules would empty (`+x@…`, `.+x@gmail.com`) is kept as it was, never keyed as `@domain`.
 *
 * Pure and total: a string without '@' is returned lowercased and trimmed.
 */
export function emailIdentityKey(email: string): string {
  const normalised = email.trim().toLowerCase();
  const at = normalised.lastIndexOf('@');
  if (at < 0) return normalised;
  const original = normalised.slice(0, at);
  let domain = normalised.slice(at + 1);

  let local = original;
  const plus = local.indexOf('+');
  if (plus >= 0) local = local.slice(0, plus);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
    domain = 'gmail.com';
  }
  if (local === '') local = original;
  return `${local}@${domain}`;
}
