import { unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { asc, desc, eq } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Ctx } from '../context.js';
import type { Db } from '../db/client.js';
import {
  documentVersions,
  events,
  planningStatuses,
  ranks,
  teamPdfs,
  users,
} from '../db/schema.js';
import { personRef, type EventRow } from './events.js';
import { extractDocument, type DocumentKind } from './extract.js';
import { cleanName, receive, type UploadPart } from './files.js';
import { HttpError } from './http.js';
import { getSetting } from './settings.js';

const MIME: Record<DocumentKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
/** Larger files are stored, but not searched. */
const MAX_SEARCH_BYTES = 50 * 1024 * 1024;

export const documentDir = (config: Config) => join(config.UPLOAD_DIR, 'documents');

/** Stores a PDF (or DOCX) and reads its text. The type is checked by content (plan 13). */
export async function storeDocument(config: Config, part: UploadPart, allowed: DocumentKind[]) {
  const refuse = () =>
    new HttpError(
      415,
      allowed.includes('docx')
        ? 'Nur Word-Dateien (.docx) und PDF sind möglich.'
        : 'Nur PDF-Dateien sind möglich.',
    );
  const name = cleanName(part.filename);
  const extension = extname(name).slice(1).toLowerCase();
  const kind = allowed.find((k) => k === extension);
  if (!kind) {
    part.file.resume();
    throw refuse();
  }
  const { file, path, size, head } = await receive(config, documentDir(config), part);
  try {
    if (!head.toString('latin1').startsWith(kind === 'pdf' ? '%PDF-' : 'PK\x03\x04')) {
      throw refuse();
    }
    const result =
      size <= MAX_SEARCH_BYTES
        ? await extractDocument(path, kind)
        : { ok: true as const, text: null };
    // An unreadable PDF (e.g. with a password) may still open on the phone
    if (!result.ok && kind === 'docx') {
      throw new HttpError(415, 'Diese Word-Datei ist beschädigt oder geschützt.');
    }
    return { file, name, size, mime: MIME[kind], text: result.ok ? result.text : null };
  } catch (err) {
    await removeDocuments(config, [file]);
    throw err;
  }
}

export async function removeDocuments(config: Config, files: string[]) {
  for (const file of files) await unlink(join(documentDir(config), file)).catch(() => {});
}

/** Call before deleting the event: the database removes the rows, but not the files. */
export async function documentFilesOf(db: Db, eventId: string): Promise<string[]> {
  const [versions, pdfs] = await Promise.all([
    db
      .select({ file: documentVersions.file })
      .from(documentVersions)
      .where(eq(documentVersions.eventId, eventId)),
    db.select({ file: teamPdfs.file }).from(teamPdfs).where(eq(teamPdfs.eventId, eventId)),
  ]);
  return [...versions, ...pdfs].map((r) => r.file);
}

type Uploader = { user: typeof users.$inferSelect | null; rank: typeof ranks.$inferSelect | null };
const person = ({ user, rank }: Uploader) => (user ? personRef({ user, rank }) : null);

export async function teamPdfOf({ db }: Ctx, eventId: string) {
  if (!(await getSetting(db, 'modules')).documents) return null;
  const [row] = await db
    .select({ pdf: teamPdfs, user: users, rank: ranks })
    .from(teamPdfs)
    .leftJoin(users, eq(users.id, teamPdfs.uploadedBy))
    .leftJoin(ranks, eq(ranks.id, users.rankId))
    .where(eq(teamPdfs.eventId, eventId));
  if (!row) return null;
  return {
    name: row.pdf.name,
    size: row.pdf.size,
    createdAt: row.pdf.createdAt,
    uploadedBy: person(row),
  };
}

/** What the admin chose for the Kader area (plan 7.1); null = documents are switched off. */
export async function planningMode(db: Db): Promise<'document' | 'status' | null> {
  const { mode } = await getSetting(db, 'planning');
  if (mode === 'status') return mode;
  return (await getSetting(db, 'modules')).documents ? mode : null;
}

export async function kaderPlanning({ db }: Ctx, event: EventRow) {
  const mode = await planningMode(db);
  if (mode === 'document') {
    const rows = await db
      .select({
        version: documentVersions.version,
        name: documentVersions.name,
        mime: documentVersions.mime,
        size: documentVersions.size,
        createdAt: documentVersions.createdAt,
        user: users,
        rank: ranks,
      })
      .from(documentVersions)
      .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(eq(documentVersions.eventId, event.id))
      .orderBy(desc(documentVersions.version));
    return {
      mode,
      documents: rows.map(({ user, rank, mime, ...r }) => ({
        ...r,
        isPdf: mime === MIME.pdf,
        uploadedBy: person({ user, rank }),
      })),
    };
  }
  if (mode === 'status') {
    const [row] = await db
      .select({ status: planningStatuses, user: users, rank: ranks })
      .from(events)
      .leftJoin(planningStatuses, eq(planningStatuses.id, events.planningStatusId))
      .leftJoin(users, eq(users.id, events.planningChangedBy))
      .leftJoin(ranks, eq(ranks.id, users.rankId))
      .where(eq(events.id, event.id));
    return {
      mode,
      planning: {
        status: row?.status ? planningStatusDto(row.status) : null,
        changedAt: event.planningChangedAt,
        changedBy: row ? person(row) : null,
      },
    };
  }
  return { mode };
}

export const planningStatusDto = (s: typeof planningStatuses.$inferSelect) => ({
  id: s.id,
  name: s.name,
  color: s.color,
  done: s.done,
  active: s.active,
});

export const loadPlanningStatuses = (db: Pick<Db, 'select'>) =>
  db
    .select()
    .from(planningStatuses)
    .orderBy(asc(planningStatuses.sortOrder), asc(planningStatuses.name));

/** New events start with the first status. */
export async function firstPlanningStatus(db: Pick<Db, 'select'>): Promise<string | null> {
  return (await loadPlanningStatuses(db)).find((s) => s.active)?.id ?? null;
}
