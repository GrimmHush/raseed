/**
 * M18 (owner answers O2 and Q3, ruling M18-b, D-170): a company is ACTIVATED once its STOREKEEPERs together have
 * recorded `movements` qualifying movements within `windowHours` of the company's signup (`companies.createdAt`,
 * absolute hours, not zone days). Which movements qualify is `activationMovementWhere` in
 * `apps/api/src/metrics/activation.ts`, the one definition the rollup job (windowed) and the dashboard checklist
 * (unwindowed progress) both use.
 */
export const ACTIVATION = {
  movements: 10,
  windowHours: 72,
  role: 'STOREKEEPER',
} as const;
