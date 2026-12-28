import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, eventCategories, kaderNotesLog, users } from '../db/schema.js';
import { addDays, todayIn } from '../lib/dates.js';
import { createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const TODAY = todayIn('Europe/Zurich');

interface Detail {
  participants: {
    id: string;
    status: string;
    eventKader?: boolean;
    canSet?: boolean;
    responsible?: boolean;
  }[];
  invite?: { responsible: string[] };
  kaderArea?: { notes: string | null };
  [key: string]: unknown;
}

describe.skipIf(!TEST_DB_URL)('Termine, Zusatzfelder, Kader-Bemerkungen', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  beforeEach(async () => {
    await t.reset();
  });
  afterAll(async () => {
    await t.app.close();
    await t.pool.end();
  });

  async function setup() {
    const admin = await t.createUser('chef@example.ch', { isAdmin: true, rank: 'Oblt' });
    const kader = await t.createUser('kpl@example.ch', { rank: 'Kpl' });
    const sdt = await t.createUser('sdt@example.ch', { rank: 'Sdt' });
    const gfr = await t.createUser('gfr@example.ch', { rank: 'Gfr' });
    return {
      admin,
      kader,
      sdt,
      gfr,
      adminCookie: await t.login(admin.email),
      kaderCookie: await t.login(kader.email),
      sdtCookie: await t.login(sdt.email),
      gfrCookie: await t.login(gfr.email),
    };
  }

  async function category(official = true) {
    const [row] = await t.db
      .select()
      .from(eventCategories)
      .where(eq(eventCategories.official, official))
      .limit(1);
    if (!row) throw new Error('Kategorie fehlt');
    return row.id;
  }

  async function create(cookie: string, body: Record<string, unknown> = {}, official = true) {
    const res = await t.post(
      '/api/events',
      {
        categoryId: await category(official),
        title: 'Übung Brand',
        date: addDays(TODAY, 5),
        startTime: '19:30',
        inviteKader: true,
        inviteMannschaft: true,
        ...body,
      },
      cookie,
    );
    if (res.statusCode !== 200) throw new Error(res.body);
    return (res.json() as { id: string }).id;
  }

  const detail = async (id: string, cookie: string) =>
    (await t.get(`/api/events/${id}`, cookie)).json() as Detail;
  const mine = async (cookie: string, query = '') =>
    (
      (await t.get(`/api/events/mine${query}`, cookie)).json() as {
        events: { id: string; title: string; urgency: string | null }[];
      }
    ).events;

  it('lädt Gruppen ein, einzelne Personen dazu oder weg', async () => {
    const { kader, sdt, gfr, kaderCookie, gfrCookie } = await setup();
    const id = await create(kaderCookie, {
      inviteKader: false,
      exclude: [gfr.id],
      include: [kader.id],
    });
    const ids = (await detail(id, kaderCookie)).participants.map((p) => p.id);
    expect(ids.sort()).toEqual([kader.id, sdt.id].sort());
    expect(await mine(gfrCookie)).toHaveLength(0);

    // Someone who joins later belongs to the invited group automatically
    const late = await t.createUser('neu@example.ch');
    expect((await detail(id, kaderCookie)).participants.map((p) => p.id)).toContain(late.id);
  });

  it('Verantwortliche werden gespeichert und in der Liste gezeigt', async () => {
    const { sdt, gfr, kaderCookie } = await setup();
    const id = await create(kaderCookie, { responsible: [sdt.id, gfr.id], exclude: [gfr.id] });
    const d = await detail(id, kaderCookie);
    expect(d.participants.filter((p) => p.responsible).map((p) => p.id)).toEqual([sdt.id]);
    expect(d.invite?.responsible).toEqual([sdt.id]);
    const list = (
      (await t.get(`/api/events?from=${TODAY}&to=${addDays(TODAY, 30)}`, kaderCookie)).json() as {
        events: { id: string; responsible: { id: string }[] }[];
      }
    ).events;
    expect(list.find((e) => e.id === id)?.responsible.map((p) => p.id)).toEqual([sdt.id]);

    // Editing without responsible removes them
    await t.send(
      'PUT',
      `/api/events/${id}`,
      {
        categoryId: await category(),
        title: 'X',
        date: addDays(TODAY, 5),
        inviteKader: true,
        inviteMannschaft: true,
      },
      kaderCookie,
    );
    expect((await detail(id, kaderCookie)).participants.some((p) => p.responsible)).toBe(false);
  });

  it('Mannschaft erfährt weder, wer vom Kader kommt, noch wer verantwortlich ist', async () => {
    const { admin, kader, sdt, gfr, adminCookie, kaderCookie, sdtCookie, gfrCookie } =
      await setup();
    const id = await create(kaderCookie, { responsible: [kader.id, sdt.id], eventKader: [gfr.id] });
    const range = `/api/events?from=${TODAY}&to=${addDays(TODAY, 30)}`;

    const seen = await detail(id, sdtCookie);
    expect(seen.participants.map((p) => p.id).sort()).toEqual([sdt.id, gfr.id].sort());
    expect(seen.participants.some((p) => p.responsible)).toBe(false);
    for (const url of [`/api/events/${id}`, range, '/api/events/mine']) {
      const { body } = await t.get(url, sdtCookie);
      expect(body).toContain('Übung Brand');
      expect(body).not.toContain(kader.id);
      expect(body).not.toContain(admin.id);
      expect(body).not.toContain('"responsible":true');
    }

    // Kader, admin and the Termin-Kader of this event see everybody
    for (const cookie of [adminCookie, kaderCookie, gfrCookie]) {
      expect((await detail(id, cookie)).participants).toHaveLength(4);
      expect((await t.get('/api/events/mine', cookie)).body).toContain(kader.id);
    }

    // Whoever organises an event has to see all guests
    await t.send(
      'PUT',
      `/api/admin/users/${sdt.id}/permissions`,
      { permissions: ['events.create'] },
      adminCookie,
    );
    const own = await create(sdtCookie, { title: 'Zugsabend' }, false);
    expect((await detail(own, sdtCookie)).participants).toHaveLength(4);
    expect((await detail(id, sdtCookie)).participants).toHaveLength(2);
  });

  it('Planungsstatus in der Liste: nur fürs Kader und nur in diesem Modus', async () => {
    const { adminCookie, kaderCookie, sdtCookie } = await setup();
    await create(kaderCookie);
    const planning = async (cookie: string) =>
      (
        (await t.get('/api/events/mine', cookie)).json() as {
          events: { planning: { name: string; color: string } | null }[];
        }
      ).events[0]?.planning;
    expect(await planning(kaderCookie)).toBeNull();
    await t.send('PUT', '/api/admin/settings/planning', { mode: 'status' }, adminCookie);
    expect(await planning(kaderCookie)).toMatchObject({ name: 'Offen' });
    expect(await planning(sdtCookie)).toBeNull();
  });

  it('An- und Abmelden bleibt beim Bearbeiten erhalten', async () => {
    const { sdt, kaderCookie, sdtCookie } = await setup();
    const id = await create(kaderCookie);
    const status = await t.send(
      'PUT',
      `/api/events/${id}/status`,
      { status: 'abgemeldet' },
      sdtCookie,
    );
    expect(status.statusCode).toBe(200);
    const res = await t.send(
      'PUT',
      `/api/events/${id}`,
      {
        categoryId: await category(),
        title: 'Neuer Titel',
        date: addDays(TODAY, 6),
        inviteKader: true,
        inviteMannschaft: true,
      },
      kaderCookie,
    );
    expect(res.statusCode).toBe(200);
    const d = await detail(id, kaderCookie);
    expect(d.title).toBe('Neuer Titel');
    expect(d.participants.find((p) => p.id === sdt.id)?.status).toBe('abgemeldet');
  });

  it('Kader-Termine sind für die Mannschaft unsichtbar', async () => {
    const { kaderCookie, sdtCookie } = await setup();
    const id = await create(kaderCookie, { inviteMannschaft: false });
    expect((await t.get(`/api/events/${id}`, sdtCookie)).statusCode).toBe(404);
    const range = `/api/events?from=${TODAY}&to=${addDays(TODAY, 30)}`;
    expect((await t.get(range, sdtCookie)).json()).toMatchObject({ events: [], undated: [] });
    expect(((await t.get(range, kaderCookie)).json() as { events: unknown[] }).events).toHaveLength(
      1,
    );
    expect(
      (await t.send('PUT', `/api/events/${id}/status`, { status: 'dabei' }, sdtCookie)).statusCode,
    ).toBe(404);
  });

  it('Kader-Notizen: nur für Kader und Termin-Kader, ohne Hinweis für andere', async () => {
    const { sdt, kaderCookie, sdtCookie, gfrCookie } = await setup();
    const id = await create(kaderCookie, { eventKader: [sdt.id] });
    await t.send('PUT', `/api/events/${id}/kader-notes`, { text: 'Figurant bereit' }, kaderCookie);
    expect((await detail(id, kaderCookie)).kaderArea?.notes).toBe('Figurant bereit');
    expect((await detail(id, sdtCookie)).kaderArea?.notes).toBe('Figurant bereit');

    const other = await t.get(`/api/events/${id}`, gfrCookie);
    expect(other.statusCode).toBe(200);
    expect(other.body).not.toMatch(/kaderArea|Figurant|eventKader/);
    const write = await t.send('PUT', `/api/events/${id}/kader-notes`, { text: 'x' }, gfrCookie);
    expect(write.statusCode).toBe(404);
  });

  it('Mannschaft erstellt nur mit Einzelrecht und bearbeitet nur eigene Termine', async () => {
    const { sdt, adminCookie, kaderCookie, sdtCookie } = await setup();
    const foreign = await create(kaderCookie);
    await expect(create(sdtCookie)).rejects.toThrow(/Berechtigung/);
    await t.send(
      'PUT',
      `/api/admin/users/${sdt.id}/permissions`,
      { permissions: ['events.create'] },
      adminCookie,
    );
    const own = await create(sdtCookie, { title: 'Zugsabend' }, false);
    expect((await t.send('DELETE', `/api/events/${own}`, {}, sdtCookie)).statusCode).toBe(200);
    expect((await t.send('DELETE', `/api/events/${foreign}`, {}, sdtCookie)).statusCode).toBe(403);
  });

  it('Liste: Termine ohne Datum, Dringlichkeit nur fürs Kader, Vergangenes getrennt', async () => {
    const { kaderCookie, sdtCookie } = await setup();
    const undated = (from: number, until: number, title: string) =>
      create(kaderCookie, {
        title,
        date: null,
        startTime: null,
        relevantFrom: addDays(TODAY, from),
        relevantUntil: addDays(TODAY, until),
      });
    await undated(-5, 2, 'offen');
    await undated(3, 20, 'noch nicht relevant');
    await create(kaderCookie, { title: 'heute', date: TODAY });
    await t.db.update(users).set({ createdAt: new Date('2020-01-01') });
    const past = await create(kaderCookie, { title: 'gestern', date: addDays(TODAY, -1) });

    expect(await mine(kaderCookie)).toMatchObject([
      { title: 'heute', urgency: null },
      { title: 'offen', urgency: 'dringend' },
    ]);
    expect((await mine(sdtCookie))[1]).toMatchObject({ title: 'offen', urgency: null });
    expect((await mine(sdtCookie, '?past=1')).map((e) => e.title)).toEqual(['gestern']);
    const late = await t.send('PUT', `/api/events/${past}/status`, { status: 'dabei' }, sdtCookie);
    expect(late.statusCode).toBe(400);
  });

  it('prüft Eingaben: Datum oder Zeitraum nötig, keine erfundenen Daten', async () => {
    const { kaderCookie } = await setup();
    await expect(create(kaderCookie, { date: null })).rejects.toThrow(/relevantFrom/);
    await expect(create(kaderCookie, { date: '2027-02-30' })).rejects.toThrow(/Datum/);
    await expect(create(kaderCookie, { endDate: addDays(TODAY, 1) })).rejects.toThrow(/endDate/);
  });

  it('Kalender-Abo: Auswahl, Abmeldung und neuer Link wirken', async () => {
    const { kaderCookie, sdtCookie } = await setup();
    await create(kaderCookie, { title: 'Offiziell' });
    const party = await create(kaderCookie, { title: 'Zugsabend' }, false);
    const link = (await t.post('/api/me/ical/link', {}, sdtCookie)).json() as { url: string };
    const path = new URL(link.url).pathname;

    const first = await t.get(path);
    expect(first.headers['content-type']).toContain('text/calendar');
    expect(first.body).toContain('SUMMARY:Zugsabend');
    expect(first.body).not.toContain('Offiziell');

    await t.send('PUT', '/api/me/ical', { events: 'all', todos: true }, sdtCookie);
    await t.send('PUT', `/api/events/${party}/status`, { status: 'abgemeldet' }, sdtCookie);
    const second = await t.get(path);
    expect(second.body).toContain('SUMMARY:Offiziell');
    expect(second.body).not.toContain('Zugsabend');

    const renewed = (await t.post('/api/me/ical/link', {}, sdtCookie)).json() as { url: string };
    expect((await t.get(path)).statusCode).toBe(404);
    expect((await t.get(new URL(renewed.url).pathname)).statusCode).toBe(200);
    await t.send('DELETE', '/api/me/ical/link', {}, sdtCookie);
    expect((await t.get(new URL(renewed.url).pathname)).statusCode).toBe(404);
  });

  it('Darstellung der Terminliste: eigene Wahl, sonst Standard des Admins', async () => {
    const { adminCookie, sdtCookie } = await setup();
    const list = { avatars: false, subtitle: true, location: true, status: true };
    await t.send('PUT', '/api/admin/settings/user-defaults', { theme: 'light', list }, adminCookie);
    const me = async () => (await t.get('/api/me', sdtCookie)).json() as { settings: unknown };
    expect((await me()).settings).toMatchObject({ theme: 'light', list });
    await t.send('PUT', '/api/me/settings', { list: { ...list, avatars: true } }, sdtCookie);
    expect((await me()).settings).toMatchObject({ theme: 'light', list: { avatars: true } });
  });

  it('Teilnahme setzen: Kader für die Mannschaft, Admin für alle', async () => {
    const { admin, kader, sdt, gfr, adminCookie, kaderCookie, sdtCookie } = await setup();
    const id = await create(kaderCookie);
    const set = (userId: string, status: string, cookie: string) =>
      t.send('PUT', `/api/events/${id}/participants/${userId}/status`, { status }, cookie);
    const statusOf = async (userId: string) =>
      (await detail(id, adminCookie)).participants.find((p) => p.id === userId)?.status;

    expect((await set(sdt.id, 'abgemeldet', kaderCookie)).statusCode).toBe(200);
    expect(await statusOf(sdt.id)).toBe('abgemeldet');
    expect((await set(admin.id, 'dabei', kaderCookie)).statusCode).toBe(403);
    expect((await set(gfr.id, 'dabei', sdtCookie)).statusCode).toBe(403);
    expect((await set(kader.id, 'abgemeldet', adminCookie)).statusCode).toBe(200);
    expect(await statusOf(kader.id)).toBe('abgemeldet');

    const seen = (await detail(id, kaderCookie)).participants;
    const canSet = Object.fromEntries(seen.map((p) => [p.id, p.canSet]));
    expect(canSet).toEqual({
      [admin.id]: false,
      [kader.id]: false,
      [sdt.id]: true,
      [gfr.id]: true,
    });
  });

  describe('persönliche Termine', () => {
    const personal = async (cookie: string, body: object = {}) => {
      const res = await t.post(
        '/api/events/personal',
        { title: 'Zahnarzt', date: addDays(TODAY, 2), startTime: '10:00', ...body },
        cookie,
      );
      expect(res.statusCode).toBe(200);
      return (res.json() as { id: string }).id;
    };
    const RANGE = `/api/events?from=${TODAY}&to=${addDays(TODAY, 30)}`;

    it('sieht nur, wer ihn erstellt hat, auch kein Kader und kein Admin', async () => {
      const { sdt, adminCookie, kaderCookie, sdtCookie, gfrCookie } = await setup();
      const id = await personal(sdtCookie);
      expect(await detail(id, sdtCookie)).toMatchObject({
        personal: true,
        canEdit: true,
        myStatus: 'dabei',
        creator: { id: sdt.id },
        participants: [{ id: sdt.id }],
        visitors: null,
        canEditTeamPdf: false,
      });
      expect(await mine(sdtCookie)).toHaveLength(1);

      for (const cookie of [adminCookie, kaderCookie, gfrCookie]) {
        for (const url of [
          `/api/events/${id}`,
          `/api/events/${id}/threads`,
          `/api/events/${id}/media`,
          `/api/events/${id}/attendance`,
          `/api/events/${id}/team-pdf`,
        ]) {
          expect((await t.get(url, cookie)).statusCode).toBe(404);
        }
        for (const url of [
          RANGE,
          '/api/events/mine',
          '/api/search?q=Zahnarzt',
          '/api/todos/options',
        ]) {
          expect((await t.get(url, cookie)).body).not.toContain('Zahnarzt');
        }
        const change = { title: 'x', date: TODAY };
        expect((await t.send('PUT', `/api/events/${id}`, change, cookie)).statusCode).toBe(404);
        expect((await t.send('DELETE', `/api/events/${id}`, {}, cookie)).statusCode).toBe(404);
      }

      // The log of the admin does not give it away either
      expect((await t.send('DELETE', `/api/events/${id}`, {}, sdtCookie)).statusCode).toBe(200);
      const log = await t.db.select().from(auditLog).where(eq(auditLog.action, 'event.delete'));
      expect(JSON.stringify(log)).not.toContain('Zahnarzt');
    });

    it('Eingeladene sehen einander, aber es gibt keinen Kader-Bereich', async () => {
      const { sdt, kader, gfr, adminCookie, kaderCookie, sdtCookie, gfrCookie } = await setup();
      const id = await personal(sdtCookie, { title: 'Grillabend', include: [kader.id, gfr.id] });
      const all = [sdt.id, kader.id, gfr.id].sort();
      for (const cookie of [kaderCookie, gfrCookie]) {
        const d = await detail(id, cookie);
        expect(d.participants.map((p) => p.id).sort()).toEqual(all);
        expect(d).toMatchObject({ canEdit: false, attendance: false, planning: null });
        expect(d.kaderArea).toBeUndefined();
        expect(d.participants.some((p) => p.canSet)).toBe(false);
        expect((await t.get(`/api/events/${id}/threads`, cookie)).json()).toEqual([]);
      }
      expect((await t.get(`/api/events/${id}`, adminCookie)).statusCode).toBe(404);

      const put = async (path: string, body: object) =>
        (await t.send('PUT', `/api/events/${id}/${path}`, body, kaderCookie)).statusCode;
      expect(await put('kader-notes', { text: 'x' })).toBe(404);
      expect(await put(`participants/${sdt.id}/status`, { status: 'abgemeldet' })).toBe(403);
      expect(await put('status', { status: 'dabei' })).toBe(200);
      expect(
        (await t.post(`/api/events/${id}/threads`, { kind: 'zug' }, sdtCookie)).statusCode,
      ).toBe(404);
      const todo = { text: 'Kohle', eventId: id };
      const add = async (visibility: string) =>
        (await t.post('/api/todos', { ...todo, visibility }, kaderCookie)).statusCode;
      expect(await add('kader')).toBe(400);
      expect(await add('privat')).toBe(200);
    });

    it('Bearbeiten: bleibt persönlich, Ersteller bleibt dabei, Antworten bleiben', async () => {
      const { sdt, gfr, kaderCookie, sdtCookie, gfrCookie } = await setup();
      const id = await personal(sdtCookie, { inviteMannschaft: true });
      expect((await detail(id, gfrCookie)).participants).toHaveLength(2);
      await t.send('PUT', `/api/events/${id}/status`, { status: 'dabei' }, gfrCookie);
      const res = await t.send(
        'PUT',
        `/api/events/${id}`,
        {
          title: 'Neu',
          date: addDays(TODAY, 3),
          include: [gfr.id],
          exclude: [sdt.id],
          inviteKader: true,
          eventKader: [gfr.id],
          categoryId: await category(),
        },
        sdtCookie,
      );
      expect(res.statusCode).toBe(200);
      const d = await detail(id, sdtCookie);
      expect(d).toMatchObject({ title: 'Neu', personal: true, date: addDays(TODAY, 3) });
      expect(d.participants.map((p) => [p.id, p.status]).sort()).toEqual(
        [
          [sdt.id, 'dabei'],
          [gfr.id, 'dabei'],
        ].sort(),
      );
      expect((await detail(id, gfrCookie)).kaderArea).toBeUndefined();
      expect((await t.get(`/api/events/${id}`, kaderCookie)).statusCode).toBe(404);
      expect(
        (await t.post('/api/events/personal', { title: 'ohne Datum' }, sdtCookie)).statusCode,
      ).toBe(400);
    });
  });

  it('Zeitvorlagen: nur Admin setzt sie, sortiert und ohne Doppelte', async () => {
    const { adminCookie, kaderCookie } = await setup();
    const put = (list: unknown, cookie: string) =>
      t.send('PUT', '/api/admin/event-times', { list }, cookie);
    expect((await put([{ start: '19:30', end: '22:00' }], kaderCookie)).statusCode).toBe(403);
    expect((await put([{ start: '25:00', end: null }], adminCookie)).statusCode).toBe(400);
    const saved = await put(
      [
        { start: '19:30', end: '22:00' },
        { start: '08:00', end: null },
        { start: '19:30', end: '22:00' },
      ],
      adminCookie,
    );
    expect(saved.statusCode).toBe(200);
    expect((await t.get('/api/event-times', kaderCookie)).json()).toEqual([
      { start: '08:00', end: null },
      { start: '19:30', end: '22:00' },
    ]);
  });

  it('Kategorie: eigenes SVG wird zu PNG, verwendete sind nicht löschbar', async () => {
    const { adminCookie, kaderCookie } = await setup();
    const created = await t.post(
      '/api/admin/event-categories',
      { name: 'Test', official: true, color: '#112233', icon: 'star' },
      adminCookie,
    );
    const { id } = created.json() as { id: string };
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10"/></svg>';
    const upload = await t.app.inject({
      method: 'PUT',
      url: `/api/admin/event-categories/${id}/icon`,
      headers: {
        'x-fwzug': '1',
        cookie: adminCookie,
        'content-type': 'multipart/form-data; boundary=grenze',
      },
      payload: `--grenze\r\nContent-Disposition: form-data; name="file"; filename="a.svg"\r\nContent-Type: image/svg+xml\r\n\r\n${svg}\r\n--grenze--\r\n`,
    });
    expect(upload.statusCode).toBe(200);
    const icon = await t.get(`/api/category-icons/${id}`, kaderCookie);
    expect((await sharp(icon.rawPayload).metadata()).format).toBe('png');

    await create(kaderCookie, { categoryId: id });
    const remove = () => t.send('DELETE', `/api/admin/event-categories/${id}`, {}, adminCookie);
    expect((await remove()).statusCode).toBe(409);
    await t.db.execute('truncate events cascade');
    expect((await remove()).statusCode).toBe(200);
  });

  it('Zusatzfelder: Sichtbarkeit und Werte werden geprüft', async () => {
    const { sdt, adminCookie, kaderCookie, sdtCookie } = await setup();
    const add = async (body: object) =>
      ((await t.post('/api/admin/custom-fields', body, adminCookie)).json() as { id: string }).id;
    const size = await add({
      name: 'Grösse',
      type: 'select',
      options: ['M', 'L'],
      visibility: 'all',
    });
    const secret = await add({ name: 'Potenzial', type: 'text', visibility: 'kader' });
    await add({ name: 'Intern', type: 'number', visibility: 'admin' });
    const url = `/api/people/${sdt.id}/custom-fields`;
    const names = async (cookie: string) =>
      ((await t.get(url, cookie)).json() as { name: string }[]).map((f) => f.name);
    expect(await names(sdtCookie)).toEqual(['Grösse']);
    expect(await names(kaderCookie)).toEqual(['Grösse', 'Potenzial']);
    expect(await names(adminCookie)).toHaveLength(3);

    const put = async (values: object, cookie: string) =>
      (await t.send('PUT', url, { values }, cookie)).statusCode;
    expect(await put({ [size]: 'L' }, sdtCookie)).toBe(200);
    expect(await put({ [size]: 'XXL' }, sdtCookie)).toBe(400);
    expect(await put({ [secret]: 'hoch' }, sdtCookie)).toBe(400);
    expect(await put({ [secret]: 'hoch' }, kaderCookie)).toBe(200);
  });

  it('Kader-Bemerkung: kein Hinweis für Unberechtigte, Protokoll und Auszug', async () => {
    const { sdt, adminCookie, kaderCookie, sdtCookie } = await setup();
    const url = `/api/people/${sdt.id}/kader-note`;
    const denied = await t.get(url, sdtCookie);
    const unknown = await t.get(`/api/people/${sdt.id}/gibt-es-nicht`, sdtCookie);
    expect([denied.statusCode, denied.body]).toEqual([unknown.statusCode, unknown.body]);
    expect((await t.get(`/api/people/${sdt.id}`, sdtCookie)).body).not.toMatch(/note|bemerkung/i);

    await t.send('PUT', url, { text: 'Geeignet als Kpl' }, kaderCookie);
    await t.send('PUT', url, { text: 'Kurs angemeldet' }, kaderCookie);
    await t.send('PUT', url, { text: 'Kurs angemeldet' }, kaderCookie);
    expect((await t.get(url, kaderCookie)).json()).toMatchObject({
      text: 'Kurs angemeldet',
      updatedBy: 'kpl Test',
    });
    const log = await t.db.select().from(kaderNotesLog);
    expect(log).toHaveLength(2);

    const extract = await t.get(`/api/admin/people/${sdt.id}/extract`, adminCookie);
    expect(extract.headers['content-disposition']).toContain('attachment');
    expect(extract.body).toContain('Vorher: Geeignet als Kpl');
    const forbidden = await t.get(`/api/admin/people/${sdt.id}/extract`, kaderCookie);
    expect(forbidden.statusCode).toBe(403);
  });
});
