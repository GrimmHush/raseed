/**
 * The instant a page cursor names, or null for one the database cannot hold. JavaScript reads years far past what Prisma
 * sends and Postgres stores (+275760, -271821), so a hand-made cursor would otherwise reach the query and answer 500. Only
 * years 1 to 9999 UTC pass; text that is no date has no year and fails the same test.
 */
export function cursorInstant(text: string): Date | null {
  const date = new Date(text);
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999 ? date : null;
}
