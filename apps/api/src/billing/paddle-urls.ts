import type { LocaleValue } from '@raseed/shared';
import { getEnv } from '../config/env';

const origin = (url: string) => url.replace(/\/+$/, '');

/** The checkout page for one Paddle transaction. On another host it cannot read the app's stored language, so the link says it. On its own host when PADDLE_PAY_ORIGIN is set (D-203). */
export function payPageUrl(transactionId: string, locale: LocaleValue): string {
  const env = getEnv();
  return `${origin(env.PADDLE_PAY_ORIGIN ?? env.PUBLIC_WEB_URL)}/pay?_ptxn=${encodeURIComponent(transactionId)}&lang=${locale}`;
}

/** Where the checkout page sends the buyer back to: always the app, whichever host the page is on. */
export function billingPageUrl(): string {
  return `${origin(getEnv().PUBLIC_WEB_URL)}/settings/billing`;
}
