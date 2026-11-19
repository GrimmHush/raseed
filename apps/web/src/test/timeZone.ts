import { afterAll, beforeAll } from 'vitest';

/**
 * D-024 fixtures. `LATE` is 22:30 UTC on the 18th: still the 18th in UTC, already the 19th in
 * Nairobi (UTC+3 all year). Pinning the process zone to UTC means a screen that shows `NAIROBI_DAY`
 * for it can only have read the company zone; reading the device zone or slicing the ISO string
 * both give the 18th.
 */
export const COMPANY_ZONE = 'Africa/Nairobi';
export const LATE = '2026-11-18T22:30:00.000Z';
export const NAIROBI_DAY = '2026-11-19';

/** Pins `process.env.TZ` for the enclosing describe and restores it afterwards. */
export function pinProcessTimeZone(zone: string): void {
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = zone;
  });
  afterAll(() => {
    // Deleted, not assigned: `process.env.TZ = undefined` leaves the string "undefined", which ICU reads as Etc/Unknown.
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
}
