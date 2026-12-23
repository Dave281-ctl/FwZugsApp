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
  /** Complete URL, or the single values below (Docker Compose), which need no encoding. */
  DATABASE_URL: optional(z.string().regex(/^postgres(ql)?:\/\//, 'muss mit postgres:// beginnen')),
  DATABASE_HOST: optional(z.string()),
  DATABASE_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  POSTGRES_USER: optional(z.string()),
  POSTGRES_PASSWORD: optional(z.string()),
  POSTGRES_DB: optional(z.string()),
  INITIAL_ADMIN_EMAIL: optional(z.email().transform((v) => v.trim().toLowerCase())),
  PUBLIC_URL: optional(z.url()),
  // Only the Synology reverse proxy can reach the app (port bound to 127.0.0.1),
  // so trusting loopback and private networks means trusting exactly that proxy.
  TRUST_PROXY: z.string().default('loopback,uniquelocal'),
  /** Key for hashing login codes and tokens (HMAC). */
  APP_SECRET: z.string().min(32, 'mindestens 32 Zeichen (openssl rand -hex 32)'),
  /** Cookies only over https. Off only for local development over http. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  /** Time zone for «today», reminders and the calendar subscription. */
  TZ: z.string().default('Europe/Zurich'),
  UPLOAD_DIR: z.string().default('./data/uploads'),
  /** Backups of the database; without it none are made (local development). */
  BACKUP_DIR: optional(z.string()),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  /** Shared secret with the updater; without it updates are only possible by hand. */
  UPDATER_TOKEN: optional(z.string()),
  /** Asks GitHub for new releases (also without updater). */
  UPDATE_CHECK: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(200),
  SMTP_HOST: optional(z.string()),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: optional(z.string()),
  SMTP_PASSWORD: optional(z.string()),
  SMTP_FROM: z.string().default('FwZugsApp <noreply@localhost>'),
});

type DatabaseKey = 'DATABASE_HOST' | 'DATABASE_PORT' | `POSTGRES_${'USER' | 'PASSWORD' | 'DB'}`;
type Parsed = z.infer<typeof schema>;
export type Config = Omit<Parsed, 'COOKIE_SECURE' | 'DATABASE_URL' | DatabaseKey> & {
  COOKIE_SECURE: boolean;
  DATABASE_URL: string;
};

/** Names every missing value; without DATABASE_URL all single values are needed. */
function missingDatabase(env: NodeJS.ProcessEnv): string[] {
  if (env.DATABASE_URL?.trim()) return [];
  return ['DATABASE_HOST', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB']
    .filter((key) => !env[key]?.trim())
    .map((key) => `  - ${key}: fehlt (oder DATABASE_URL setzen)`);
}

/** Special characters in the password (#, /, %, …) would break a URL put together by Compose. */
function databaseUrl(d: Parsed): string {
  if (d.DATABASE_URL) return d.DATABASE_URL;
  const part = (value: string | undefined) => encodeURIComponent(value ?? '');
  return `postgres://${part(d.POSTGRES_USER)}:${part(d.POSTGRES_PASSWORD)}@${d.DATABASE_HOST}:${d.DATABASE_PORT}/${part(d.POSTGRES_DB)}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  const missing = missingDatabase(env);
  if (!result.success || missing.length > 0) {
    const issues = result.error?.issues ?? [];
    const lines = [...issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`), ...missing];
    throw new Error(`Ungültige Konfiguration:\n${lines.join('\n')}`);
  }
  const { DATABASE_HOST, DATABASE_PORT, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, ...data } =
    result.data;
  return {
    ...data,
    DATABASE_URL: databaseUrl({
      ...data,
      DATABASE_HOST,
      DATABASE_PORT,
      POSTGRES_USER,
      POSTGRES_PASSWORD,
      POSTGRES_DB,
    }),
    COOKIE_SECURE: data.COOKIE_SECURE ?? data.NODE_ENV !== 'development',
  };
}
