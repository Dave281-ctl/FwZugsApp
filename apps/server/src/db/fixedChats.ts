import type { Db } from './client.js';
import { chats } from './schema.js';

/** Plan 6.1: the Zug and the Kader chat always exist. */
export async function ensureFixedChats(db: Db) {
  await db
    .insert(chats)
    .values([{ type: 'zug' }, { type: 'kader' }])
    .onConflictDoNothing();
}
