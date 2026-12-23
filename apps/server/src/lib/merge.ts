import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { kaderNotes, users } from '../db/schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

interface Reference {
  table: string;
  column: string;
  /** Other columns of a unique key that contains the column (empty if there is none). */
  keys: string[][];
}

/**
 * Every column that points to a person, read from the database itself: a table added later
 * is merged too, without anyone having to remember this function.
 */
async function references(tx: Tx): Promise<Reference[]> {
  const rows = await tx.execute<{ table: string; column: string; keys: string[][] | null }>(sql`
    select c.conrelid::regclass::text as "table", a.attname as "column",
      (select json_agg(others) from (
        select coalesce(array_agg(o.attname) filter (where o.attnum <> a.attnum), '{}') as others
        from pg_index i
        join pg_attribute o on o.attrelid = i.indrelid and o.attnum = any(i.indkey)
        where i.indrelid = c.conrelid and i.indisunique and a.attnum = any(i.indkey)
        group by i.indexrelid
      ) k) as keys
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'users'::regclass
  `);
  return rows.rows.map((r) => ({ table: r.table, column: r.column, keys: r.keys ?? [] }));
}

const id = (name: string) => sql.identifier(name);

/**
 * A contact without login and the account of the same person become one: everything that
 * belongs to the contact moves to the account. Where both have an entry (e.g. the same event),
 * the one of the account stays. Fields the account has not filled in are taken from the contact.
 * Returns the picture files of the contact that are no longer used.
 */
export async function mergePeople(db: Db, sourceId: string, targetId: string) {
  return db.transaction(async (tx) => {
    const [source] = await tx.select().from(users).where(eq(users.id, sourceId)).for('update');
    const [target] = await tx.select().from(users).where(eq(users.id, targetId)).for('update');
    if (!source || !target) throw new Error('Person nicht gefunden');

    // Kader notes: one per person, so both texts are kept
    const notes = await tx.select().from(kaderNotes).where(eq(kaderNotes.userId, sourceId));
    const [own] = await tx.select().from(kaderNotes).where(eq(kaderNotes.userId, targetId));
    if (notes[0] && own) {
      await tx
        .update(kaderNotes)
        .set({ text: `${own.text}\n\n${notes[0].text}`.trim() })
        .where(eq(kaderNotes.userId, targetId));
    }

    for (const ref of await references(tx)) {
      const clash = ref.keys.map((others) =>
        others.length === 0
          ? sql`exists (select 1 from ${id(ref.table)} x where x.${id(ref.column)} = ${targetId})`
          : sql`exists (select 1 from ${id(ref.table)} x where x.${id(ref.column)} = ${targetId} and ${sql.join(
              others.map((o) => sql`x.${id(o)} = t.${id(o)}`),
              sql` and `,
            )})`,
      );
      await tx.execute(sql`
        update ${id(ref.table)} t set ${id(ref.column)} = ${targetId}
        where t.${id(ref.column)} = ${sourceId}
        ${clash.length > 0 ? sql`and not (${sql.join(clash, sql` or `)})` : sql``}
      `);
    }

    // Mentions are stored as a list of ids
    await tx.execute(sql`
      update messages set mentions = (
        select coalesce(jsonb_agg(distinct case when m = ${sourceId} then ${targetId} else m end), '[]')
        from jsonb_array_elements_text(mentions) m
      )
      where mentions ? ${sourceId}
    `);

    await tx
      .update(users)
      .set({
        phone: target.phone ?? source.phone,
        birthDate: target.birthDate ?? source.birthDate,
        drivingLicense: target.drivingLicense ?? source.drivingLicense,
        specialization: target.specialization ?? source.specialization,
        avatar: target.avatar ?? source.avatar,
        avatarSource: target.avatar ? target.avatarSource : source.avatarSource,
        rankId: target.rankId ?? source.rankId,
        updatedAt: new Date(),
      })
      .where(eq(users.id, targetId));
    // What is left of the contact (entries the account already had) goes with it
    await tx.delete(users).where(eq(users.id, sourceId));
    return target.avatar ? [source.avatar, source.avatarSource] : [];
  });
}
