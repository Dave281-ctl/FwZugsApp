import { readdir } from 'node:fs/promises';
import { asc } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventCategories, planningStatuses } from '../db/schema.js';
import { addDays, todayIn } from '../lib/dates.js';
import { documentDir } from '../lib/documents.js';
import { createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const TODAY = todayIn('Europe/Zurich');

function docx(...paragraphs: string[]): Buffer {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`);
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8(`<w:document><w:body>${body.join('')}</w:body></w:document>`),
      'word/header1.xml': strToU8('<w:hdr><w:p><w:r><w:t>Kopfzeile</w:t></w:r></w:p></w:hdr>'),
    }),
  );
}

/** The smallest PDF with one line of text. */
function pdf(text: string): Buffer {
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj${o}endobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

interface Detail {
  teamPdf: { name: string } | null;
  canEditTeamPdf: boolean;
  kaderArea?: {
    mode: string | null;
    canEdit: boolean;
    documents?: { version: number; name: string; uploadedBy: { id: string } | null }[];
    planning?: { status: { name: string }; changedBy: { id: string } | null };
  };
}
interface Found {
  documents: { kind: string; version: number | null; outdated: boolean; excerpt: string }[];
}

describe.skipIf(!TEST_DB_URL)('Dokumente und Planungsstatus', () => {
  let t: TestContext;
  let s: Record<'admin' | 'kader' | 'sdt' | 'gfr', { id: string; cookie: string }>;

  beforeAll(async () => {
    t = await createTestContext();
  });
  beforeEach(async () => {
    await t.reset();
    const person = async (email: string, rank: string, isAdmin = false) => {
      const { id } = await t.createUser(email, { rank, isAdmin });
      return { id, cookie: await t.login(email) };
    };
    s = {
      admin: await person('chef@example.ch', 'Oblt', true),
      kader: await person('kpl@example.ch', 'Kpl'),
      sdt: await person('sdt@example.ch', 'Sdt'),
      gfr: await person('gfr@example.ch', 'Gfr'),
    };
  });
  afterAll(async () => {
    await t.app.close();
    await t.pool.end();
  });

  async function create(extra: object = {}): Promise<string> {
    const [category] = await t.db.select().from(eventCategories).limit(1);
    const res = await t.post(
      '/api/events',
      {
        categoryId: category?.id,
        title: 'Übung',
        date: addDays(TODAY, 3),
        inviteKader: true,
        inviteMannschaft: true,
        ...extra,
      },
      s.kader.cookie,
    );
    expect(res.statusCode).toBe(200);
    return res.json<{ id: string }>().id;
  }
  const detail = async (id: string, cookie: string) =>
    (await t.get(`/api/events/${id}`, cookie)).json<Detail>();
  const search = async (q: string, cookie: string) =>
    (await t.get(`/api/search?q=${encodeURIComponent(q)}`, cookie)).json<Found>().documents;
  const setMode = (mode: string) =>
    t.send('PUT', '/api/admin/settings/planning', { mode }, s.admin.cookie);
  const files = () => readdir(documentDir(t.config)).catch(() => []);

  function upload(method: 'POST' | 'PUT', url: string, name: string, data: Buffer, cookie: string) {
    const head = `--grenze\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
    return t.app.inject({
      method,
      url,
      headers: { 'x-fwzug': '1', cookie, 'content-type': 'multipart/form-data; boundary=grenze' },
      payload: Buffer.concat([Buffer.from(head), data, Buffer.from('\r\n--grenze--\r\n')]),
    });
  }
  const addDoc = (id: string, name: string, data: Buffer, cookie = s.kader.cookie) =>
    upload('POST', `/api/events/${id}/documents`, name, data, cookie);
  const putPdf = (id: string, name: string, data: Buffer, cookie = s.kader.cookie) =>
    upload('PUT', `/api/events/${id}/team-pdf`, name, data, cookie);

  it('Kader-Dokument: jede Datei wird eine Version, alle bleiben ladbar', async () => {
    const id = await create();
    const first = docx('Ablauf mit Hubretter', 'Müller &amp; Söhne');
    expect((await addDoc(id, 'Ablauf.docx', first)).json()).toEqual({
      version: 1,
      searchable: true,
    });
    expect((await addDoc(id, 'Ablauf neu.pdf', pdf('Wassertransport'))).json()).toEqual({
      version: 2,
      searchable: true,
    });
    const area = (await detail(id, s.kader.cookie)).kaderArea;
    expect(area).toMatchObject({ mode: 'document', canEdit: true });
    expect(area?.documents?.map((d) => [d.version, d.name])).toEqual([
      [2, 'Ablauf neu.pdf'],
      [1, 'Ablauf.docx'],
    ]);
    expect(area?.documents?.[0]?.uploadedBy?.id).toBe(s.kader.id);

    const old = await t.get(`/api/events/${id}/documents/1`, s.kader.cookie);
    expect(old.rawPayload.equals(first)).toBe(true);
    expect(old.headers['content-disposition']).toMatch(/^attachment/);
    const shown = await t.get(`/api/events/${id}/documents/2`, s.kader.cookie);
    expect(shown.headers['content-disposition']).toMatch(/^inline/);
  });

  it('gleichzeitiges Hochladen ergibt verschiedene Versionen', async () => {
    const id = await create();
    const res = await Promise.all(['a', 'b', 'c'].map((n) => addDoc(id, `${n}.docx`, docx(n))));
    expect(res.map((r) => r.json<{ version: number }>().version).sort()).toEqual([1, 2, 3]);
  });

  it('Kader-Dokument: Mannschaft sieht nichts, Termin-Kader liest nur', async () => {
    const id = await create({ eventKader: [s.gfr.id] });
    await addDoc(id, 'Geheim.docx', docx('Überraschungsangriff'));

    expect((await detail(id, s.sdt.cookie)).kaderArea).toBeUndefined();
    const url = `/api/events/${id}/documents/1`;
    expect((await t.get(url, s.sdt.cookie)).statusCode).toBe(404);
    expect((await addDoc(id, 'x.docx', docx('x'), s.sdt.cookie)).statusCode).toBe(404);
    expect(await search('Überraschungsangriff', s.sdt.cookie)).toHaveLength(0);

    expect((await t.get(url, s.gfr.cookie)).statusCode).toBe(200);
    expect((await addDoc(id, 'x.docx', docx('x'), s.gfr.cookie)).statusCode).toBe(403);
    expect(await search('Überraschungsangriff', s.gfr.cookie)).toHaveLength(1);
  });

  it('nimmt nur echte Word- und PDF-Dateien an und lässt nichts liegen', async () => {
    const id = await create();
    const before = await files();
    for (const [name, data] of [
      ['a.txt', Buffer.from('Text')],
      ['a.docm', docx('Makro')],
      ['a.pdf', Buffer.from('<html></html>')],
      ['a.docx', pdf('falsch')],
      ['a.docx', Buffer.from(zipSync({ 'anderes.xml': strToU8('<a/>') }))],
      ['a.docx', docx('abgeschnitten').subarray(0, 60)],
    ] as const) {
      expect((await addDoc(id, name, data)).statusCode, name).toBe(415);
    }
    expect((await putPdf(id, 'a.docx', docx('x'))).statusCode).toBe(415);
    expect(await files()).toEqual(before);

    // Damaged PDF: kept, but not searchable
    const broken = await addDoc(id, 'kaputt.pdf', Buffer.from('%PDF-1.4\nkaputt'));
    expect(broken.json()).toEqual({ version: 1, searchable: false });
  });

  it('Mannschafts-PDF: für alle, neues ersetzt altes, Datei verschwindet', async () => {
    const id = await create();
    const before = (await files()).length;
    expect((await putPdf(id, 'Plan.pdf', pdf('Treffpunkt Magazin'))).statusCode).toBe(200);
    expect((await putPdf(id, 'Plan 2.pdf', pdf('Treffpunkt Schulhaus'))).statusCode).toBe(200);
    expect(await files()).toHaveLength(before + 1);

    const seen = await detail(id, s.sdt.cookie);
    expect(seen).toMatchObject({ teamPdf: { name: 'Plan 2.pdf' }, canEditTeamPdf: false });
    expect((await t.get(`/api/events/${id}/team-pdf`, s.sdt.cookie)).statusCode).toBe(200);
    expect(await search('magazin', s.sdt.cookie)).toHaveLength(0);
    expect(await search('schulhaus', s.sdt.cookie)).toMatchObject([{ kind: 'team' }]);

    expect((await putPdf(id, 'x.pdf', pdf('x'), s.sdt.cookie)).statusCode).toBe(403);
    const url = `/api/events/${id}/team-pdf`;
    expect((await t.send('DELETE', url, {}, s.sdt.cookie)).statusCode).toBe(403);
    expect((await t.send('DELETE', url, {}, s.kader.cookie)).statusCode).toBe(200);
    expect(await files()).toHaveLength(before);
  });

  it('Kadertermin: auch das Mannschafts-PDF bleibt unsichtbar', async () => {
    const id = await create({ inviteMannschaft: false });
    await putPdf(id, 'Plan.pdf', pdf('Kaderausflug'));
    expect((await t.get(`/api/events/${id}/team-pdf`, s.sdt.cookie)).statusCode).toBe(404);
    expect(await search('Kaderausflug', s.sdt.cookie)).toHaveLength(0);
  });

  it('Suche nennt die neuste Version mit einem Treffer', async () => {
    const id = await create();
    const long = 'Einleitung zum Programm. '.repeat(40);
    await addDoc(id, 'v1.docx', docx(`${long} Die Übungsleitung hat Meier.`));
    await addDoc(id, 'v2.docx', docx('Die Übungsleitung hat Huber.'));
    expect(await search('uebungsleitung', s.kader.cookie)).toMatchObject([
      { kind: 'kader', version: 2, outdated: false },
    ]);
    const [old] = await search('Meier', s.kader.cookie);
    expect(old).toMatchObject({ version: 1, outdated: true });
    expect(old?.excerpt).toContain('hat Meier');
    expect(await search('Kopfzeile', s.kader.cookie)).toHaveLength(1);
  });

  it('Termin löschen entfernt die Dateien', async () => {
    const id = await create();
    const before = (await files()).length;
    await addDoc(id, 'a.docx', docx('a'));
    await putPdf(id, 'b.pdf', pdf('b'));
    expect(await files()).toHaveLength(before + 2);
    await t.send('DELETE', `/api/events/${id}`, {}, s.kader.cookie);
    expect(await files()).toHaveLength(before);
  });

  it('Modul aus: Dokumente verschwinden und kommen wieder', async () => {
    const id = await create();
    await addDoc(id, 'a.docx', docx('Hohlstrahlrohr'));
    await putPdf(id, 'b.pdf', pdf('b'));
    const modules = (documents: boolean) =>
      t.send('PUT', '/api/admin/settings/modules', { documents }, s.admin.cookie);
    await modules(false);
    expect(await detail(id, s.kader.cookie)).toMatchObject({
      teamPdf: null,
      kaderArea: { mode: null },
    });
    expect((await t.get(`/api/events/${id}/team-pdf`, s.kader.cookie)).statusCode).toBe(404);
    expect((await t.get(`/api/events/${id}/documents/1`, s.kader.cookie)).statusCode).toBe(404);
    expect(await search('Hohlstrahlrohr', s.kader.cookie)).toHaveLength(0);
    await modules(true);
    expect((await detail(id, s.kader.cookie)).kaderArea?.documents).toHaveLength(1);
  });

  it('Planungsstatus: beginnt mit dem ersten, Kader ändert, Termin-Kader liest', async () => {
    const id = await create({ eventKader: [s.gfr.id] });
    await addDoc(id, 'a.docx', docx('Hohlstrahlrohr'));
    const all = await t.db.select().from(planningStatuses).orderBy(asc(planningStatuses.sortOrder));
    const url = `/api/events/${id}/planning-status`;
    const set = (cookie: string) => t.send('PUT', url, { statusId: all[1]?.id }, cookie);
    expect((await set(s.kader.cookie)).statusCode).toBe(404); // documents are chosen

    await setMode('status');
    const start = (await detail(id, s.kader.cookie)).kaderArea;
    expect(start).toMatchObject({
      mode: 'status',
      planning: { status: { name: 'Offen' }, changedBy: null },
    });
    expect(start?.documents).toBeUndefined();
    expect((await t.get(`/api/events/${id}/documents/1`, s.kader.cookie)).statusCode).toBe(404);
    expect(await search('Hohlstrahlrohr', s.kader.cookie)).toHaveLength(0);

    expect((await set(s.kader.cookie)).statusCode).toBe(200);
    expect((await set(s.gfr.cookie)).statusCode).toBe(404);
    expect((await set(s.sdt.cookie)).statusCode).toBe(404);
    expect((await detail(id, s.gfr.cookie)).kaderArea).toMatchObject({
      canEdit: false,
      planning: { status: { name: 'In Planung' }, changedBy: { id: s.kader.id } },
    });
    expect((await t.get('/api/planning-statuses', s.sdt.cookie)).statusCode).toBe(404);

    await setMode('document');
    expect((await detail(id, s.kader.cookie)).kaderArea?.documents).toHaveLength(1);
  });

  it('Planungsstatus verwalten: verwendete nur ausschalten, einer bleibt wählbar', async () => {
    await setMode('status');
    const id = await create();
    const admin = (method: 'POST' | 'PATCH' | 'DELETE', path: string, body: object = {}) =>
      t.send(method, `/api/admin/planning-statuses${path}`, body, s.admin.cookie);
    const status = { name: 'Test', color: '#123456', done: false };
    expect((await t.post('/api/admin/planning-statuses', status, s.kader.cookie)).statusCode).toBe(
      403,
    );
    const added = (await admin('POST', '', status)).json<{ id: string }>().id;
    const url = `/api/events/${id}/planning-status`;
    await t.send('PUT', url, { statusId: added }, s.kader.cookie);
    expect((await admin('DELETE', `/${added}`)).statusCode).toBe(409);

    await admin('PATCH', `/${added}`, { ...status, active: false });
    expect((await detail(id, s.kader.cookie)).kaderArea?.planning?.status.name).toBe('Test');
    const other = await create();
    expect(
      (
        await t.send(
          'PUT',
          `/api/events/${other}/planning-status`,
          { statusId: added },
          s.kader.cookie,
        )
      ).statusCode,
    ).toBe(400);

    await t.send('DELETE', `/api/events/${id}`, {}, s.kader.cookie);
    expect((await admin('DELETE', `/${added}`)).statusCode).toBe(200);

    const all = await t.db.select().from(planningStatuses).orderBy(asc(planningStatuses.sortOrder));
    const results: number[] = [];
    for (const x of all) {
      const body = { name: x.name, color: x.color, done: x.done, active: false };
      results.push((await admin('PATCH', `/${x.id}`, body)).statusCode);
    }
    expect(results).toEqual([200, 200, 200, 400]);
    await t.db.update(planningStatuses).set({ active: true });
  });
});
