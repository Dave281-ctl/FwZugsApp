// Runs in its own thread with a memory limit (see lib/extract.ts), because the files
// come from outside. Only imports packages, so it also runs without bundling (tests, dev).
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { strFromU8, unzip } from 'fflate';
import { extractText, getDocumentProxy } from 'unpdf';

/** Far more than any exercise programme needs; stops «zip bombs». */
const MAX_XML_BYTES = 50 * 1024 * 1024;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decode = (xml: string) =>
  xml.replace(
    /&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos));/g,
    (all, dec, hex, name) => {
      if (name) return ENTITIES[name as string] ?? all;
      const code = dec ? Number(dec) : parseInt(hex as string, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    },
  );

/** The texts of a Word document: body, headers, footers and notes. Null = not a DOCX. */
async function docxText(data: Uint8Array): Promise<string | null> {
  let total = 0;
  const parts = await new Promise<Record<string, Uint8Array>>((resolve, reject) =>
    unzip(
      data,
      {
        filter: (f) => {
          if (!/^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(f.name)) {
            return false;
          }
          total += f.originalSize;
          return total <= MAX_XML_BYTES;
        },
      },
      (err, files) => (err ? reject(err) : resolve(files)),
    ),
  );
  if (!parts['word/document.xml']) return null;
  const names = Object.keys(parts).sort((a, b) =>
    a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b),
  );
  return names
    .map((name) =>
      [
        ...strFromU8(parts[name] as Uint8Array).matchAll(
          /<w:t(?: [^<>]*)?>([^<]*)<\/w:t>|<\/w:p>|<w:(?:tab|br|cr)\b/g,
        ),
      ]
        .map((m) => (m[1] !== undefined ? decode(m[1]) : m[0] === '</w:p>' ? '\n' : ' '))
        .join(''),
    )
    .join('\n');
}

async function pdfText(data: Uint8Array): Promise<string> {
  const { text } = await extractText(await getDocumentProxy(data), { mergePages: true });
  return text;
}

const { path, kind } = workerData as { path: string; kind: 'pdf' | 'docx' };
const data = new Uint8Array(await readFile(path));
parentPort?.postMessage(kind === 'pdf' ? await pdfText(data) : await docxText(data));
