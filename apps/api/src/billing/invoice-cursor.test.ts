import { DomainException } from '../common/errors/domain.exception';
import { decodeInvoiceCursor, encodeInvoiceCursor } from './billing.service';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A refusal is the 422 VALIDATION_FAILED on `cursor`, never a value the database would then refuse with a 500. */
function refused(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).getStatus()).toBe(422);
    return;
  }
  throw new Error('the cursor was accepted');
}

describe('invoice number cursor (M15 Task 13 fix round 1)', () => {
  it('round-trips a number', () => {
    expect(decodeInvoiceCursor(encodeInvoiceCursor(42))).toBe(42);
    expect(decodeInvoiceCursor(encodeInvoiceCursor(2_147_483_647))).toBe(2_147_483_647);
  });

  it('refuses a number past the INT4 column, zero, a fraction or a string', () => {
    for (const value of [[3_000_000_000], [2_147_483_648], [0], [-1], [1.5], ['7'], [], 7]) refused(() => decodeInvoiceCursor(b64(value)));
  });
});
