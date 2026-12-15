import { sql } from 'drizzle-orm';
import type { Db } from './client.js';
import { users } from './schema.js';

/** Arbitrary but fixed key so two starting instances cannot both create an admin. */
const LOCK_KEY = 72_310_001;

/**
 * Plan 4.1: While the database has no users, INITIAL_ADMIN_EMAIL becomes the
 * first admin. Afterwards the value is ignored.
 */
export async function ensureInitialAdmin(
  db: Db,
  email: string | undefined,
): Promise<'created' | 'exists' | 'not-configured'> {
  if (!email) return 'not-configured';
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
    const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
    if ((row?.count ?? 0) > 0) return 'exists';
    await tx
      .insert(users)
      .values({ email: email.trim().toLowerCase(), isAdmin: true, group: 'kader' });
    return 'created';
  });
}
