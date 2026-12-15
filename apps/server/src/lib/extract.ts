import { Worker } from 'node:worker_threads';

const TIMEOUT_MS = 30_000;
/** Enough for several hundred pages. */
const MAX_CHARS = 2_000_000;

export type DocumentKind = 'pdf' | 'docx';
export type Extracted = { ok: true; text: string | null } | { ok: false };

/**
 * Text of a document for the search. A broken or huge file ends its own thread
 * and never blocks the app.
 */
export function extractDocument(path: string, kind: DocumentKind): Promise<Extracted> {
  // Bundled as dist/extractWorker.js; from source (tests, dev) Node runs the .ts file itself
  const file = import.meta.url.endsWith('.ts') ? '../extractWorker.ts' : './extractWorker.js';
  return new Promise((resolve) => {
    const worker = new Worker(new URL(file, import.meta.url), {
      workerData: { path, kind },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
      // pdf.js reports every oddity of a file; the content does not belong into the log
      stdout: true,
      stderr: true,
      env: {},
      execArgv: [],
    });
    const finish = (result: Extracted) => {
      clearTimeout(timer);
      resolve(result);
      void worker.terminate();
    };
    const timer = setTimeout(() => finish({ ok: false }), TIMEOUT_MS);
    worker.once('message', (text: string | null) =>
      finish(text === null ? { ok: false } : { ok: true, text: tidy(text) }),
    );
    worker.once('error', () => finish({ ok: false }));
    worker.once('exit', () => finish({ ok: false }));
  });
}

/** Postgres does not accept NUL characters. */
function tidy(text: string): string | null {
  return (
    text
      .slice(0, MAX_CHARS)
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ')
      .replace(/[^\S\n]+/g, ' ')
      .trim() || null
  );
}
