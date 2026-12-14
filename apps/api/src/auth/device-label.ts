/**
 * O2 (D-109): a coarse "Browser · OS" label for a sign-in, from its User-Agent header, so a manager can tell
 * two devices apart in the audit log and on the Users screen (the opaque device id alone means nothing to them).
 *
 * The label is built only from the fixed words below plus at most four digits of a major version: no text from
 * the header is ever copied, so a crafted header cannot put markup or a long string into a stored row. A tiny
 * local matcher, not a dependency (Global Constraints); it only needs to be right for the common browsers.
 * Order matters: Edge, Opera and Samsung Internet also say "Chrome", and Chrome on iOS also says "Safari".
 */
const BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\/(\d{1,4})/, 'Edge'],
  [/\b(?:OPR|Opera)\/(\d{1,4})/, 'Opera'],
  [/\bSamsungBrowser\/(\d{1,4})/, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\/(\d{1,4})/, 'Firefox'],
  [/\b(?:CriOS|Chrome)\/(\d{1,4})/, 'Chrome'],
  [/\bVersion\/(\d{1,4})[^ ]* (?:Mobile\/[^ ]+ )?Safari\//, 'Safari'],
];

const SYSTEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:iPhone|iPad|iPod)\b/, 'iOS'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
];

/** Only the start of the header is read: every token above appears early, and a huge header costs nothing. */
const READ_LIMIT = 512;

/** "Chrome 120 · Android", or just the part recognised, or null when nothing is (or there is no header). */
export function deviceLabel(userAgent: string | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent.slice(0, READ_LIMIT);
  let browser: string | null = null;
  for (const [pattern, name] of BROWSERS) {
    const match = pattern.exec(ua);
    if (match) {
      browser = `${name} ${match[1]}`;
      break;
    }
  }
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1] ?? null;
  const parts = [browser, system].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}
