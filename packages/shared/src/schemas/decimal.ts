import { z } from 'zod';
import { dec } from '../money';

/** Whole-number digits allowed before the point; keeps values inside the DB column. */
const MAX_INTEGER_DIGITS = 15;

function tryDec(v: string) {
  try {
    return dec(v);
  } catch {
    return null;
  }
}

/**
 * A non-negative decimal carried as a string.
 *
 * Quantities and prices cross the wire as strings because a JSON number cannot
 * hold a decimal exactly and HANDOVER section 7.3 forbids floats for persisted
 * values. The accepted grammar is plain digits with an optional fractional part:
 * no sign, no exponent, no hex, no Infinity -- all things `new Decimal()` would
 * happily parse. `dec()` is still called as the final gate so this schema can
 * never accept a value the rest of the codebase would refuse.
 *
 * The scale is bounded (not rounded): '1.0001' for a 3-place field is an error
 * the user should see, not a value to be silently truncated into the ledger.
 *
 * zod runs every refine in a chain even after an earlier one failed, so each
 * check tolerates input the earlier checks already rejected (see tryDec).
 */
export function decimalString(maxDp: number) {
  const grammar = new RegExp(String.raw`^\d{1,${MAX_INTEGER_DIGITS}}(\.\d{1,${maxDp}})?$`);
  return z
    .string()
    .trim()
    .refine((v) => grammar.test(v), { message: `Expected a decimal with at most ${maxDp} places` })
    .refine((v) => tryDec(v) !== null, { message: 'Not a finite number' });
}

/** As decimalString, but strictly greater than zero (quantities). */
export function positiveDecimalString(maxDp: number) {
  return decimalString(maxDp).refine((v) => tryDec(v)?.gt(0) === true, {
    message: 'Must be greater than zero',
  });
}
