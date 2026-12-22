import { z } from 'zod';

/** What Raseed sells through Paddle: the three plans and the two add-ons. */
export const PADDLE_PRODUCT_KEYS = ['BASIC', 'PROFESSIONAL', 'ENTERPRISE', 'EXTRA_SEAT', 'EXTRA_PROJECT'] as const;
export type PaddleProductKey = (typeof PADDLE_PRODUCT_KEYS)[number];
export type PaddleProductIds = Readonly<Record<PaddleProductKey, string>>;

const productId = z.string().regex(/^pro_[0-9a-z]{26}$/);
const productIds = z
  .object({ BASIC: productId, PROFESSIONAL: productId, ENTERPRISE: productId, EXTRA_SEAT: productId, EXTRA_PROJECT: productId })
  .strict()
  // Two names for one product would make a paid item mean two things.
  .refine((ids) => new Set(Object.values(ids)).size === PADDLE_PRODUCT_KEYS.length);

/** `PADDLE_PRODUCT_IDS` as an object: every key once, each a different Paddle product id. */
export function parsePaddleProducts(raw: string, ctx: z.RefinementCtx): PaddleProductIds {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = undefined;
  }
  const parsed = productIds.safeParse(json);
  if (parsed.success) return parsed.data;
  ctx.addIssue({ code: z.ZodIssueCode.custom, message: `must be JSON with a different pro_ id for each of ${PADDLE_PRODUCT_KEYS.join(', ')}` });
  return z.NEVER;
}

/** How a key of each environment starts. */
const PREFIXES = {
  sandbox: { PADDLE_API_KEY: 'pdl_sdbx_apikey_', PADDLE_CLIENT_TOKEN: 'test_' },
  live: { PADDLE_API_KEY: 'pdl_live_apikey_', PADDLE_CLIENT_TOKEN: 'live_' },
} as const;

interface PaddleSettings {
  PADDLE_ENV?: 'sandbox' | 'live';
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_PRODUCT_IDS?: PaddleProductIds;
}

/** A type, not an interface: zod's `addIssue` takes only an object type it can index. */
type PaddleProblem = {
  code: 'custom';
  path: string[];
  message: string;
};

/** What is wrong with the settings when Paddle is the provider. Messages name variables, never values. */
export function paddleProblems(v: PaddleSettings): PaddleProblem[] {
  const names = ['PADDLE_ENV', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET', 'PADDLE_CLIENT_TOKEN', 'PADDLE_PRODUCT_IDS'] as const;
  const issue = (name: string, message: string): PaddleProblem => ({ code: 'custom', path: [name], message });
  const missing = names.filter((name) => v[name] === undefined).map((name) => issue(name, 'required when PAYMENT_PROVIDER=paddle'));
  const env = v.PADDLE_ENV;
  if (!env) return missing;
  const mismatched = (['PADDLE_API_KEY', 'PADDLE_CLIENT_TOKEN'] as const)
    .filter((name) => v[name] !== undefined && !v[name].startsWith(PREFIXES[env][name]))
    .map((name) => issue(name, `must start with ${PREFIXES[env][name]} when PADDLE_ENV=${env}`));
  return [...missing, ...mismatched];
}
