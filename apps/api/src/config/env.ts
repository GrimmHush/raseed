import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    /**
     * Number of reverse-proxy hops whose X-Forwarded-For to trust (Express
     * `trust proxy`). Digits only: a bare 'true' would trust every hop and let a
     * client choose the IP recorded in the audit log, so it is rejected at boot.
     * 0 = trust nothing (req.ip is the socket address).
     */
    TRUST_PROXY: z
      .string()
      .regex(/^\d+$/, 'TRUST_PROXY must be a non-negative integer hop count (e.g. 0 or 1), not a boolean')
      .default('0')
      .transform(Number),

    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().min(1),
    AUTH_DATABASE_URL: z.string().min(1),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
    JWT_REFRESH_TTL: z.coerce.number().int().positive().default(2_592_000),

    CORS_ORIGINS: z
      .string()
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
      .refine((v) => v.length > 0, 'CORS_ORIGINS must list at least one origin'),
    PUBLIC_WEB_URL: z.string().url(),
    MAIL_FROM: z.string().email(),
  })
  .refine((v) => v.JWT_ACCESS_SECRET !== v.JWT_REFRESH_SECRET, {
    message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ',
    path: ['JWT_REFRESH_SECRET'],
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv | Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  // Boot must fail with every problem listed, not just the first, so a
  // misconfigured deploy is fixed in one pass. Values are never printed --
  // these are secrets.
  const lines = result.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
  throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
}

let cached: Env | undefined;

/** Parsed lazily so importing this module in a unit test does not require a full env. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test-only. */
export function resetEnvCache(): void {
  cached = undefined;
}
