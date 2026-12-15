import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { eq, inArray, or } from 'drizzle-orm';
import exif from 'exif-reader';
import sharp from 'sharp';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { attachments, chats } from '../db/schema.js';
import { HttpError } from './http.js';

/** Suffixes of the previews next to the original. */
export const PREVIEWS = { thumb: 320, preview: 1600 } as const;
export type Preview = keyof typeof PREVIEWS;

export const chatDir = (config: Config) => join(config.UPLOAD_DIR, 'chat');

/** Programs and active web content have no place in the chat. */
const BLOCKED_EXTENSIONS = new Set(
  (
    'exe msi bat cmd com scr pif ps1 vbs vbe js mjs jse wsf hta jar apk ipa dmg pkg app deb rpm ' +
    'sh bash html htm xhtml svg lnk reg dll sys'
  ).split(' '),
);

const IMAGE_FORMATS: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heif: 'image/heic',
  avif: 'image/avif',
  tiff: 'image/tiff',
};

/** Type by content, not by name (plan 13). Unknown content stays a neutral download. */
function sniff(head: Buffer): string {
  const ascii = head.toString('latin1');
  const executable =
    ascii.startsWith('MZ') ||
    ascii.startsWith('\x7fELF') ||
    ascii.startsWith('#!') ||
    ['cffaedfe', 'cefaedfe', 'cafebabe'].includes(head.subarray(0, 4).toString('hex'));
  if (executable) throw new HttpError(415, 'Programme können nicht verschickt werden.');
  if (ascii.startsWith('%PDF-')) return 'application/pdf';
  if (ascii.startsWith('PK\x03\x04')) return 'application/zip';
  return 'application/octet-stream';
}

/** Only the last part of the name, without control characters. */
export function cleanName(name: string | undefined): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim();
  return clean.slice(-150) || 'Datei';
}

function degrees(value: unknown, ref: unknown): number | null {
  if (!Array.isArray(value) || value.length < 3) return null;
  const [d, m, s] = value.map(Number) as [number, number, number];
  const result = d + m / 60 + s / 3600;
  if (!Number.isFinite(result)) return null;
  return ref === 'S' || ref === 'W' ? -result : result;
}

function readExif(buffer: Buffer | undefined) {
  const none = { lat: null, lon: null, takenAt: null };
  if (!buffer) return none;
  try {
    const { GPSInfo: gps, Photo: photo } = exif(buffer);
    const lat = degrees(gps?.GPSLatitude, gps?.GPSLatitudeRef);
    const lon = degrees(gps?.GPSLongitude, gps?.GPSLongitudeRef);
    const located =
      lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon);
    const taken = photo?.DateTimeOriginal;
    return {
      lat: located ? lat : null,
      lon: located ? lon : null,
      takenAt:
        taken instanceof Date && !Number.isNaN(taken.getTime())
          ? taken.toISOString().slice(0, 19)
          : null,
    };
  } catch {
    return none; // damaged metadata is no reason to refuse a photo
  }
}

async function createPreviews(path: string) {
  // Phones take photos with up to 200 megapixels
  const load = () => sharp(path, { failOn: 'none', limitInputPixels: 268_000_000 });
  const meta = await load().metadata();
  const mime = meta.format ? IMAGE_FORMATS[meta.format] : undefined;
  if (!mime) return null;
  for (const [name, size] of Object.entries(PREVIEWS)) {
    await load()
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 })
      .toFile(`${path}.${name}`);
  }
  const { width, height } = await sharp(`${path}.preview`).metadata();
  return { mime, width, height, ...readExif(meta.exif) };
}

export async function removeFiles(config: Config, files: string[]) {
  for (const file of files) {
    const path = join(chatDir(config), file);
    for (const p of [path, ...Object.keys(PREVIEWS).map((s) => `${path}.${s}`)]) {
      await unlink(p).catch(() => {});
    }
  }
}

export interface UploadPart {
  file: Readable & { truncated: boolean };
  filename?: string;
}

/** Streams the upload to disk under a random name, so large files never fill the memory. */
export async function receive(config: Config, dir: string, part: UploadPart) {
  const file = randomUUID();
  const path = join(dir, file);
  await mkdir(dir, { recursive: true });
  try {
    await pipeline(part.file, createWriteStream(path, { flags: 'wx' }));
    if (part.file.truncated) {
      throw new HttpError(413, `Die Datei ist zu gross (höchstens ${config.MAX_UPLOAD_MB} MB).`);
    }
    const { size } = await stat(path);
    if (size === 0) throw new HttpError(400, 'Die Datei ist leer.');
    const head = Buffer.alloc(512);
    const handle = await open(path);
    try {
      await handle.read(head, 0, head.length, 0);
    } finally {
      await handle.close();
    }
    return { file, path, size, head };
  } catch (err) {
    await unlink(path).catch(() => {});
    throw err;
  }
}

/** Opens a stored file; missing on disk answers like missing in the database. */
export async function openFile(path: string) {
  const stream = createReadStream(path);
  await new Promise<void>((resolve, reject) => {
    stream.once('open', () => resolve());
    stream.once('error', () => reject(new HttpError(404, 'Datei nicht gefunden')));
  });
  return stream;
}

export function contentDisposition(type: 'inline' | 'attachment', name: string): string {
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16)}`,
  );
  return `${type}; filename="datei"; filename*=UTF-8''${encoded}`;
}

export async function storeUpload(config: Config, part: UploadPart) {
  const name = cleanName(part.filename);
  if (BLOCKED_EXTENSIONS.has(extname(name).slice(1).toLowerCase())) {
    part.file.resume();
    throw new HttpError(415, 'Dieser Dateityp kann nicht verschickt werden.');
  }
  const { file, path, size, head } = await receive(config, chatDir(config), part);
  try {
    const mime = sniff(head);
    // Formats we cannot show (e.g. HEIC without a decoder) are sent as a file
    const image = await createPreviews(path).catch(() => null);
    return {
      file,
      name,
      size,
      mime: image?.mime ?? mime,
      isImage: image !== null,
      width: image?.width ?? null,
      height: image?.height ?? null,
      lat: image?.lat ?? null,
      lon: image?.lon ?? null,
      takenAt: image?.takenAt ?? null,
    };
  } catch (err) {
    await removeFiles(config, [file]);
    throw err;
  }
}

/** Call before deleting: the database removes the rows, but not the files. */
export async function filesOfEvent(db: Db, eventId: string): Promise<string[]> {
  const rows = await db
    .select({ file: attachments.file })
    .from(attachments)
    .innerJoin(chats, eq(chats.id, attachments.chatId))
    .where(eq(chats.eventId, eventId));
  return rows.map((r) => r.file);
}

export async function filesOfChats(db: Db, chatIds: string[]): Promise<string[]> {
  if (chatIds.length === 0) return [];
  const rows = await db
    .select({ file: attachments.file })
    .from(attachments)
    .innerJoin(chats, eq(chats.id, attachments.chatId))
    .where(or(inArray(chats.id, chatIds), inArray(chats.parentChatId, chatIds)));
  return rows.map((r) => r.file);
}
