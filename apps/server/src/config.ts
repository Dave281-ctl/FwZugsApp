import { z } from 'zod';

/** Empty strings in .env count as "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    schema.optional(),
  );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'muss mit postgres:// beginnen'),
  INITIAL_ADMIN_EMAIL: optional(z.email().transform((v) => v.trim().toLowerCase())),
  PUBLIC_URL: optional(z.url()),
  // Only the Synology reverse proxy can reach the app (port bound to 127.0.0.1),
  // so trusting loopback and private networks means trusting exactly that proxy.
  TRUST_PROXY: z.string().default('loopback,uniquelocal'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Ungültige Konfiguration:\n${lines.join('\n')}`);
  }
  return result.data;
}
