import arCommon from '../locales/ar/common.json';
import arErrors from '../locales/ar/errors.json';
import enCommon from '../locales/en/common.json';
import enErrors from '../locales/en/errors.json';

/** M15 (O8, D-128): what a STALE_WRITE refusal shows, per locale, read from the shipped catalogues. */
export const STALE_TEXT = {
  en: { message: enErrors.STALE_WRITE, reload: enCommon.actions.reload, save: enCommon.actions.save },
  ar: { message: arErrors.STALE_WRITE, reload: arCommon.actions.reload, save: arCommon.actions.save },
} as const;

/** The 409 body the API answers a stale save with. */
export const staleBody = (current: Record<string, unknown>) => ({ code: 'STALE_WRITE', details: { current }, requestId: 'req-stale' });
