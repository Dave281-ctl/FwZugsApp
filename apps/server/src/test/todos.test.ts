import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { absences, attendanceEntries, eventCategories, events, users } from '../db/schema.js';
import { removeOldAttendance } from '../lib/attendance.js';
import { addDays, todayIn, zonedToUtc } from '../lib/dates.js';
import { createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const TZ = 'Europe/Zurich';
const TODAY = todayIn(TZ);

interface Todo {
  id: string;
  text: string;
  done: boolean;
  canCheck: boolean;
}
interface Detail {
  todos: Todo[] | null;
  attendance: boolean;
  visitors: number | null;
}
interface List {
  title: string;
  people: { id: string; declined: boolean; start: boolean; end: boolean }[];
  visitors: { id: string; name: string; start: boolean; end: boolean }[];
}

describe.skipIf(!TEST_DB_URL)('ToDos und Präsenzliste', () => {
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
    t.mails.length = 0;
  });
  afterAll(async () => {
    await t.app.close();
    await t.pool.end();
  });

  async function event(extra: object = {}) {
    const [category] = await t.db.select().from(eventCategories).limit(1);
    const body = {
      categoryId: category?.id,
      title: 'Übung',
      date: TODAY,
      inviteKader: true,
      inviteMannschaft: true,
      ...extra,
    };
    const res = await t.post('/api/events', body, s.kader.cookie);
    expect(res.statusCode).toBe(200);
    return res.json<{ id: string }>().id;
  }
  async function todo(eventId: string | null, body: object, status = 200) {
    const res = await t.post(
      '/api/todos',
      { eventId, visibility: 'kader', ...body },
      s.kader.cookie,
    );
    expect(res.statusCode).toBe(status);
    return res.json<{ id: string }>().id;
  }
  const detail = async (id: string, cookie: string) =>
    (await t.get(`/api/events/${id}`, cookie)).json<Detail>();
  const mine = async (cookie: string) =>
    (await t.get('/api/events/mine', cookie)).json<{ todos: { text: string }[] }>().todos;
  const modules = (extra: object) =>
    t.send('PUT', '/api/admin/settings/modules', extra, s.admin.cookie);
  const status = async (p: Promise<{ statusCode: number }>) => (await p).statusCode;

  it('Kader sieht alle, Mannschaft nur die eigenen', async () => {
    const id = await event();
    const own = await todo(id, { text: 'Schläuche', assigneeId: s.sdt.id });
    const other = await todo(id, { text: 'Funk' });

    expect((await detail(id, s.kader.cookie)).todos).toMatchObject([
      { text: 'Schläuche', canEdit: true },
      { text: 'Funk', assignee: null },
    ]);
    expect((await detail(id, s.sdt.cookie)).todos).toMatchObject([
      { text: 'Schläuche', canCheck: true, canEdit: false },
    ]);
    expect((await detail(id, s.gfr.cookie)).todos).toEqual([]);

    const done = (todoId: string, cookie: string) =>
      status(t.send('PUT', `/api/todos/${todoId}/done`, { done: true }, cookie));
    expect(await done(own, s.gfr.cookie)).toBe(404);
    expect(await done(other, s.sdt.cookie)).toBe(404);
    expect(await done(own, s.sdt.cookie)).toBe(200);
    expect((await detail(id, s.kader.cookie)).todos?.[0]?.done).toBe(true);

    const body = { text: 'x' };
    expect(await status(t.send('PUT', `/api/todos/${own}`, body, s.sdt.cookie))).toBe(403);
    expect(await status(t.send('DELETE', `/api/todos/${own}`, {}, s.sdt.cookie))).toBe(403);
    expect(await status(t.send('DELETE', `/api/todos/${own}`, {}, s.kader.cookie))).toBe(200);
    expect((await detail(id, s.kader.cookie)).todos).toHaveLength(1);
  });

  it('Termin-Kader sieht alle ToDos, hakt aber nur die eigenen ab', async () => {
    const id = await event({ eventKader: [s.sdt.id] });
    const other = await todo(id, { text: 'Funk' });
    expect((await detail(id, s.sdt.cookie)).todos).toMatchObject([
      { text: 'Funk', canCheck: false },
    ]);
    expect(
      await status(t.send('PUT', `/api/todos/${other}/done`, { done: true }, s.sdt.cookie)),
    ).toBe(404);
  });

  it('verrät keine unsichtbaren Termine', async () => {
    const id = await event({ inviteMannschaft: false });
    await todo(id, { text: 'geheim', assigneeId: s.sdt.id }, 400);
    const options = async (cookie: string) =>
      (await t.get('/api/todos/options', cookie)).json<{
        people: { id: string }[];
        events: { id: string; visibleTo: string[] }[];
      }>();
    expect((await options(s.kader.cookie)).events[0]?.visibleTo.sort()).toEqual(
      [s.admin.id, s.kader.id].sort(),
    );
    expect(await options(s.sdt.cookie)).toMatchObject({ people: [{ id: s.sdt.id }], events: [] });

    // Assigned while the Mannschaft was invited, then the event became Kader only
    const open = await event();
    const own = await todo(open, { text: 'später geheim', assigneeId: s.sdt.id, dueDate: TODAY });
    expect(await mine(s.sdt.cookie)).toHaveLength(1);
    await t.db.update(events).set({ inviteMannschaft: false }).where(eq(events.id, open));
    expect(await mine(s.sdt.cookie)).toHaveLength(0);
    expect(
      await status(t.send('PUT', `/api/todos/${own}/done`, { done: true }, s.sdt.cookie)),
    ).toBe(404);
    const found = await t.get('/api/search?q=geheim', s.sdt.cookie);
    expect(found.json<{ todos: unknown[] }>().todos).toEqual([]);
  });

  it('Terminliste, Suche und Kalender-Abo', async () => {
    const id = await event({ date: addDays(TODAY, 9) });
    await todo(id, { text: 'später', assigneeId: s.sdt.id, dueDate: addDays(TODAY, 3) });
    const late = await todo(id, {
      text: 'überfällig',
      assigneeId: s.sdt.id,
      dueDate: addDays(TODAY, -2),
    });
    await todo(id, { text: 'ohne Datum', assigneeId: s.sdt.id });
    await todo(id, { text: 'fremd', assigneeId: s.gfr.id, dueDate: TODAY });
    expect((await mine(s.sdt.cookie)).map((x) => x.text)).toEqual(['überfällig', 'später']);

    const search = async (q: string, cookie: string) =>
      (await t.get(`/api/search?q=${q}`, cookie)).json<{ todos: { text: string }[] }>().todos;
    expect(await search('uberfallig', s.sdt.cookie)).toMatchObject([{ text: 'überfällig' }]);
    expect(await search('fremd', s.sdt.cookie)).toEqual([]);
    expect(await search('fremd', s.kader.cookie)).toHaveLength(1);

    const { url } = (await t.post('/api/me/ical/link', {}, s.sdt.cookie)).json<{ url: string }>();
    const calendar = async () => (await t.get(new URL(url).pathname)).body;
    expect(await calendar()).toContain('SUMMARY:ToDo: überfällig');
    expect(await calendar()).not.toContain('fremd');
    await t.send('PUT', `/api/todos/${late}/done`, { done: true }, s.sdt.cookie);
    expect(await calendar()).not.toContain('überfällig');
    expect((await mine(s.sdt.cookie)).map((x) => x.text)).toEqual(['später']);

    await modules({ todos: false });
    expect(await mine(s.sdt.cookie)).toEqual([]);
    expect(await calendar()).not.toContain('ToDo');
    expect(await search('später', s.sdt.cookie)).toEqual([]);
    expect((await detail(id, s.kader.cookie)).todos).toBeNull();
    await todo(id, { text: 'x' }, 404);
  });

  it('Mitteilung bei Zuweisung und Zusammenfassung nach den Ferien', async () => {
    let now = zonedToUtc(addDays(TODAY, 1), '12:00', TZ);
    t.app.notifier.clock = () => now;
    const later = async (ms: number) => {
      now = new Date(now.getTime() + ms);
      await t.app.notifier.tick();
    };
    const id = await event({ date: addDays(TODAY, 20) });
    await later(120_000);
    const notify = { types: { todo: { push: false, mail: true } } };
    await t.send('PUT', '/api/me/notifications', notify, s.sdt.cookie);
    await t.send('PUT', '/api/me/notifications', notify, s.kader.cookie);
    t.mails.length = 0;

    const first = await todo(id, { text: 'Funk laden', assigneeId: s.sdt.id });
    await todo(id, { text: 'für mich selbst', assigneeId: s.kader.id });
    await later(120_000);
    expect(t.mails.map((m) => [m.to, m.subject])).toEqual([
      ['sdt@example.ch', 'Neues ToDo: Funk laden – FwZugsApp'],
    ]);

    // Changing the text tells nobody, done in the meantime neither
    t.mails.length = 0;
    const body = { text: 'Funk prüfen', assigneeId: s.sdt.id, eventId: id, visibility: 'kader' };
    await t.send('PUT', `/api/todos/${first}`, body, s.kader.cookie);
    const quick = await todo(id, { text: 'schnell', assigneeId: s.sdt.id });
    await t.send('PUT', `/api/todos/${quick}/done`, { done: true }, s.sdt.cookie);
    await later(120_000);
    expect(t.mails).toHaveLength(0);

    await todo(id, { text: 'eins', assigneeId: s.sdt.id });
    await todo(id, { text: 'zwei', assigneeId: s.sdt.id });
    await later(120_000);
    expect(t.mails.map((m) => m.subject)).toEqual(['2 neue ToDos – FwZugsApp']);

    await t.db
      .insert(absences)
      .values({ userId: s.sdt.id, fromDay: addDays(TODAY, -3), toDay: TODAY });
    t.mails.length = 0;
    await later(1000);
    expect(t.mails.at(-1)?.text).toContain('3 ToDos');
  });

  type Seen = {
    id: string;
    text: string;
    visibility: string;
    assignee: { id: string } | null;
    event: { id: string } | null;
    helpers: { id: string }[];
  };
  const overview = async (cookie: string) => (await t.get('/api/todos', cookie)).json<Seen[]>();
  const texts = async (cookie: string) => (await overview(cookie)).map((x) => x.text).sort();

  it('ohne Termin: Privates sehen nur Ersteller und zugewiesene Person, auch kein Admin', async () => {
    await todo(null, { text: 'privat', visibility: 'privat' });
    const forSdt = await todo(null, {
      text: 'für Sdt',
      visibility: 'privat',
      assigneeId: s.sdt.id,
      dueDate: TODAY,
    });
    await todo(null, { text: 'gemeinsam' });

    expect(await texts(s.kader.cookie)).toEqual(['für Sdt', 'gemeinsam', 'privat']);
    expect(await texts(s.admin.cookie)).toEqual(['gemeinsam']);
    expect(await texts(s.sdt.cookie)).toEqual(['für Sdt']);
    expect(await texts(s.gfr.cookie)).toEqual([]);
    // Without a person it belongs to whoever wrote it
    expect((await overview(s.kader.cookie)).find((x) => x.text === 'privat')?.assignee?.id).toBe(
      s.kader.id,
    );

    for (const cookie of [s.admin.cookie, s.gfr.cookie]) {
      expect((await t.get('/api/search?q=für', cookie)).body).not.toContain('für Sdt');
      const url = `/api/todos/${forSdt}`;
      expect(await status(t.send('PUT', `${url}/done`, { done: true }, cookie))).toBe(404);
      expect(await status(t.send('PUT', url, { text: 'x' }, cookie))).toBe(404);
      expect(await status(t.send('DELETE', url, {}, cookie))).toBe(404);
    }
    expect((await mine(s.sdt.cookie)).map((x) => x.text)).toEqual(['für Sdt']);
    expect(await status(t.send('PUT', `/api/todos/${forSdt}`, { text: 'x' }, s.sdt.cookie))).toBe(
      403,
    );
    expect(
      await status(t.send('PUT', `/api/todos/${forSdt}/done`, { done: true }, s.sdt.cookie)),
    ).toBe(200);
  });

  it('Mannschaft: eigene ToDos immer, anderen zuweisen nur mit dem Recht', async () => {
    const add = (body: object) =>
      status(t.post('/api/todos', { text: 'x', ...body }, s.sdt.cookie));
    expect(await add({ text: 'Stiefel' })).toBe(200);
    expect(await add({ assigneeId: s.gfr.id })).toBe(403);
    expect(await add({ visibility: 'kader' })).toBe(403);
    expect(await texts(s.kader.cookie)).toEqual([]);

    await t.send(
      'PUT',
      `/api/admin/users/${s.sdt.id}/permissions`,
      { permissions: ['todos.assign'] },
      s.admin.cookie,
    );
    expect(await add({ text: 'Helm', assigneeId: s.gfr.id })).toBe(200);
    expect(await texts(s.gfr.cookie)).toEqual(['Helm']);
  });

  it('Verknüpfen: Sichtbarkeit ändert nur der Ersteller, der Termin muss passen', async () => {
    const id = await todo(null, { text: 'Funk', visibility: 'privat', assigneeId: s.sdt.id });
    const open = await event({ eventKader: [s.gfr.id] });
    const hidden = await event({ inviteMannschaft: false });
    const put = (body: object, cookie = s.kader.cookie) =>
      status(
        t.send('PUT', `/api/todos/${id}`, { text: 'Funk', assigneeId: s.sdt.id, ...body }, cookie),
      );
    expect(await put({ eventId: hidden })).toBe(400);
    expect(await put({ eventId: open })).toBe(200);
    // Linking alone shows it to nobody else
    expect(await texts(s.gfr.cookie)).toEqual([]);
    expect(await texts(s.admin.cookie)).toEqual([]);

    expect(await put({ eventId: open, visibility: 'kader' })).toBe(200);
    expect(await texts(s.gfr.cookie)).toEqual(['Funk']);
    expect((await overview(s.kader.cookie))[0]?.helpers).toMatchObject([{ id: s.gfr.id }]);
    // The Mannschaft does not learn who belongs to the Termin-Kader
    expect((await overview(s.sdt.cookie))[0]?.helpers).toEqual([]);
    expect(await put({ eventId: open, visibility: 'privat' }, s.admin.cookie)).toBe(403);
    expect(await put({ visibility: 'kader' })).toBe(200);
    expect(await texts(s.gfr.cookie)).toEqual([]);
  });

  it('Termin gelöscht: offene ToDos bleiben, erledigte gehen mit', async () => {
    const id = await event();
    await todo(id, { text: 'offen' });
    const done = await todo(id, { text: 'erledigt' });
    await t.send('PUT', `/api/todos/${done}/done`, { done: true }, s.kader.cookie);
    await t.send('DELETE', `/api/events/${id}`, {}, s.kader.cookie);
    expect(await overview(s.kader.cookie)).toMatchObject([{ text: 'offen', event: null }]);
  });

  const list = async (id: string, cookie = s.kader.cookie) =>
    (await t.get(`/api/events/${id}/attendance`, cookie)).json<List>();
  const tick = (id: string, who: string, round: 'start' | 'end', present = true) =>
    t.send('PUT', `/api/events/${id}/attendance/${who}`, { round, present }, s.kader.cookie);

  it('Präsenz: Start und Ende getrennt, gleichzeitiges Abhaken', async () => {
    const id = await event();
    await t.send('PUT', `/api/events/${id}/status`, { status: 'abgemeldet' }, s.gfr.cookie);
    const sdt = `people/${s.sdt.id}`;
    const codes = await Promise.all([tick(id, sdt, 'start'), tick(id, sdt, 'end')]);
    expect(codes.map((c) => c.statusCode)).toEqual([200, 200]);
    const person = async (p: string) => (await list(id)).people.find((x) => x.id === p);
    expect(await person(s.sdt.id)).toMatchObject({ start: true, end: true, declined: false });
    expect(await person(s.gfr.id)).toMatchObject({ start: false, declined: true });
    await tick(id, sdt, 'end', false);
    expect(await person(s.sdt.id)).toMatchObject({ start: true, end: false });

    const add = { name: 'Frau Gast', round: 'start' };
    await t.post(`/api/events/${id}/attendance/visitors`, add, s.kader.cookie);
    const [visitor] = (await list(id)).visitors;
    expect(visitor).toMatchObject({ name: 'Frau Gast', start: true, end: false });
    await tick(id, `visitors/${visitor?.id}`, 'end');
    expect((await list(id)).visitors[0]).toMatchObject({ start: true, end: true });
    await t.send(
      'DELETE',
      `/api/events/${id}/attendance/visitors/${visitor?.id}`,
      {},
      s.kader.cookie,
    );
    expect((await list(id)).visitors).toEqual([]);

    // Ticked persons stay, others cannot be added
    await t.db.update(events).set({ inviteMannschaft: false }).where(eq(events.id, id));
    expect((await list(id)).people.map((p) => p.id)).toContain(s.sdt.id);
    expect((await tick(id, sdt, 'end')).statusCode).toBe(200);
    expect((await tick(id, `people/${s.gfr.id}`, 'end')).statusCode).toBe(404);
  });

  it('Präsenz: nur mit Recht, Modul und Datum, 30 Tage lang', async () => {
    const id = await event();
    const url = `/api/events/${id}/attendance`;
    expect((await detail(id, s.kader.cookie)).attendance).toBe(true);
    expect((await detail(id, s.sdt.cookie)).attendance).toBe(false);
    expect(await status(t.get(url, s.sdt.cookie))).toBe(404);
    const add = { name: 'Gast', round: 'start' };
    expect(await status(t.post(`${url}/visitors`, add, s.sdt.cookie))).toBe(404);
    expect(await status(t.post(`${url}/visitors`, add, s.kader.cookie))).toBe(200);
    // Everyone sees how many, but not who
    expect((await detail(id, s.sdt.cookie)).visitors).toBe(1);

    const undated = await event({
      date: null,
      relevantFrom: TODAY,
      relevantUntil: addDays(TODAY, 3),
    });
    expect((await detail(undated, s.kader.cookie)).attendance).toBe(false);

    const move = (days: number) =>
      t.db
        .update(events)
        .set({ date: addDays(TODAY, days) })
        .where(eq(events.id, id));
    const ctx = { db: t.db, config: t.config } as Parameters<typeof removeOldAttendance>[0];
    await t.db.update(users).set({ createdAt: new Date('2020-01-01') });
    await move(-30);
    await removeOldAttendance(ctx);
    expect((await list(id)).visitors).toHaveLength(1);
    await move(-31);
    await removeOldAttendance(ctx);
    expect(await t.db.select().from(attendanceEntries)).toHaveLength(0);
    expect(await status(t.get(url, s.kader.cookie))).toBe(404);

    await move(0);
    await modules({ attendance: false });
    expect(await status(t.get(url, s.kader.cookie))).toBe(404);
  });
});
