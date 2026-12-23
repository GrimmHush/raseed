import { PAYMENT_HOLD_MS } from '@raseed/shared';

/**
 * M-Pesa confirmation is polled every 3 s (D-054) for up to 3 minutes: as long as the server's hold
 * (PAYMENT_HOLD_MS, D-123), so the panel never gives up while a second Pay would still be refused.
 */
export const POLL_INTERVAL_MS = 3000;
export const POLL_MAX_TICKS = PAYMENT_HOLD_MS / POLL_INTERVAL_MS;
