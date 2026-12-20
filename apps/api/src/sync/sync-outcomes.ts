import { ERROR_CODES } from '@raseed/shared';

/**
 * M26 (D-197): what `/sync/commands` counts per company per week. APPLIED is applied; REJECTED is rejected, except
 * SUBSCRIPTION_READ_ONLY (the client resends it unchanged after payment, so it is not an issue with the command);
 * DUPLICATE is neither (the first send was counted). Refusals are counted per send: a command retried from Sync issues
 * and refused again counts again.
 */
export function countOutcomes(results: readonly { status: string; code?: string }[]): { applied: number; rejected: number } {
  let applied = 0;
  let rejected = 0;
  for (const r of results) {
    if (r.status === 'APPLIED') applied += 1;
    else if (r.status === 'REJECTED' && r.code !== ERROR_CODES.SUBSCRIPTION_READ_ONLY) rejected += 1;
  }
  return { applied, rejected };
}
