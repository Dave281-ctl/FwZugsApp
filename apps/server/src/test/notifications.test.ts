import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  absences,
  chats,
  eventCategories,
  notificationDeliveries,
  pushSubscriptions,
} from '../db/schema.js';
import { addDays, todayIn, zonedToUtc } from '../lib/dates.js';
import { PushError } from '../lib/push.js';
import { createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const TZ = 'Europe/Zurich';
const TODAY = todayIn(TZ);
const at = (days: number, time: string) => zonedToUtc(addDays(TODAY, days), time, TZ);

interface Held {
  quiet: { at: string; people: { id: string }[] }[];
  absent: { until: string; person: { id: string } }[];
}

describe.skipIf(!TEST_DB_URL)('Mitteilungen', () => {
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
    clock(1, '12:00');
  });
  afterAll(async () => {
    await t.app.close();
    await t.pool.end();
  });

  let now: Date;
  function clock(days: number, time: string) {
    now = at(days, time);
    t.app.notifier.clock = () => now;
  }
  async function later(ms: number) {
    now = new Date(now.getTime() + ms);
    await t.app.notifier.tick();
  }
  const MINUTE = 60_000;

  const endpoint = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
  const subscribe = (cookie: string, n: string) =>
    t.send(
      'PUT',
      '/api/push/subscription',
      { endpoint: endpoint(n), keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } },
      cookie,
    );
  const settings = (cookie: string, body: object) =>
    t.send('PUT', '/api/me/notifications', body, cookie);
  const chatId = async (type: 'zug' | 'kader') =>
    (await t.db.select().from(chats).where(eq(chats.type, type)))[0]!.id;
  async function say(chat: string, cookie: string, body: object | string) {
    const payload = typeof body === 'string' ? { text: body } : body;
    const res = await t.post(`/api/chats/${chat}/messages`, payload, cookie);
    expect(res.statusCode).toBe(200);
    return res.json<{ id: string; seq: number; held: Held }>();
  }
  async function create(extra: object = {}, official = true): Promise<string> {
    const [category] = await t.db
      .select()
      .from(eventCategories)
      .where(eq(eventCategories.official, official))
      .limit(1);
    const res = await t.post(
      '/api/events',
      eventBody({ categoryId: category?.id, ...extra }),
      s.kader.cookie,
    );
    expect(res.statusCode).toBe(200);
    return res.json<{ id: string }>().id;
  }
  const eventBody = (extra: object) => ({
    title: 'Übung',
    date: addDays(TODAY, 5),
    startTime: '19:30',
    inviteKader: true,
    inviteMannschaft: true,
    ...extra,
  });
  const change = async (id: string, extra: object) => {
    const [category] = await t.db.select().from(eventCategories).limit(1);
    const res = await t.send(
      'PUT',
      `/api/events/${id}`,
      eventBody({ categoryId: category?.id, ...extra }),
      s.kader.cookie,
    );
    expect(res.statusCode).toBe(200);
  };
  const to = (n: string) => t.pushes.filter((p) => p.endpoint === endpoint(n));

  it('Nachricht: Push an die anderen, mehrere werden zusammengefasst', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await subscribe(s.kader.cookie, 'kader');
    const zug = await chatId('zug');
    await say(zug, s.kader.cookie, 'Hoi');
    await t.app.notifier.tick();
    expect(t.pushes).toHaveLength(0); // a moment for those who read along
    await say(zug, s.kader.cookie, 'Bitte Helm mitnehmen');
    await later(5000);
    expect(t.pushes).toHaveLength(1);
    expect(to('sdt')[0]).toMatchObject({
      title: 'Zug-Chat (2 neue)',
      body: 'kpl: Bitte Helm mitnehmen',
      url: `/chats/${zug}`,
      tag: `chat:${zug}`,
    });
    await later(MINUTE);
    expect(t.pushes).toHaveLength(1);
    expect(t.mails).toHaveLength(0);
  });

  it('gelesene und gelöschte Nachrichten geben keinen Push', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    const zug = await chatId('zug');
    const m = await say(zug, s.kader.cookie, 'gelesen');
    await t.send('PUT', `/api/chats/${zug}/read`, { seq: m.seq }, s.sdt.cookie);
    await later(5000);
    const gone = await say(zug, s.kader.cookie, 'gelöscht');
    await t.send('DELETE', `/api/messages/${gone.id}`, {}, s.kader.cookie);
    await later(5000);
    expect(t.pushes).toHaveLength(0);
  });

  it('nur Erwähnungen: auch Einzelchats zählen; Kader-Chat bleibt beim Kader', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await subscribe(s.admin.cookie, 'admin');
    await settings(s.sdt.cookie, { types: { message: { push: 'mentions' } } });
    const zug = await chatId('zug');
    await say(zug, s.kader.cookie, 'an alle');
    await say(await chatId('kader'), s.kader.cookie, 'geheim');
    await later(5000);
    expect(to('sdt')).toHaveLength(0);
    expect(
      to('admin')
        .map((p) => p.title)
        .sort(),
    ).toEqual(['Kader-Chat', 'Zug-Chat']);
    await say(zug, s.kader.cookie, { text: '@sdt Test', mentions: [s.sdt.id] });
    const direct = (
      await t.post('/api/chats', { type: 'direct', userId: s.sdt.id }, s.kader.cookie)
    ).json<{ id: string }>().id;
    await say(direct, s.kader.cookie, 'nur du');
    await later(5000);
    expect(to('sdt')).toEqual([
      expect.objectContaining({ title: 'Zug-Chat', body: 'kpl: @sdt Test' }),
      expect.objectContaining({ title: 'kpl Test', body: 'nur du' }),
    ]);
  });

  it('Mail zu Nachrichten erst nach 10 Minuten und ohne Inhalt', async () => {
    await settings(s.sdt.cookie, { types: { message: { mail: 'all' } } });
    await say(await chatId('zug'), s.kader.cookie, 'Treffpunkt Magazin');
    await later(5000);
    expect(t.mails).toHaveLength(0);
    await later(10 * MINUTE);
    expect(t.mails).toHaveLength(1);
    expect(t.mails[0]?.to).toBe('sdt@example.ch');
    expect(JSON.stringify(t.mails[0])).not.toContain('Magazin');
  });

  it('Nachtruhe: Push wartet, der Absender erfährt es', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await settings(s.sdt.cookie, { quiet: { enabled: true, from: '22:00', until: '06:30' } });
    clock(1, '23:00');
    const zug = await chatId('zug');
    const { held } = await say(zug, s.kader.cookie, 'spät');
    expect(held.quiet).toMatchObject([
      { at: at(2, '06:30').toISOString(), people: [{ id: s.sdt.id }] },
    ]);
    await later(5000);
    expect(t.pushes).toHaveLength(0);
    clock(2, '06:31');
    await t.app.notifier.tick();
    expect(to('sdt')).toMatchObject([{ body: 'kpl: spät' }]);
  });

  it('Ferien: nichts, danach eine Zusammenfassung', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    const add = (fromDay: string, toDay: string) =>
      t.post('/api/me/absences', { fromDay, toDay }, s.sdt.cookie);
    expect((await add(addDays(TODAY, 3), TODAY)).statusCode).toBe(400);
    await add(TODAY, addDays(TODAY, 2));
    const { held } = await say(await chatId('zug'), s.kader.cookie, {
      text: '@sdt wo bist du?',
      mentions: [s.sdt.id],
    });
    expect(held.absent).toMatchObject([{ until: addDays(TODAY, 2), person: { id: s.sdt.id } }]);
    await create();
    await later(10 * MINUTE);
    expect(to('sdt')).toHaveLength(0);
    expect(t.mails.some((m) => m.to === 'sdt@example.ch')).toBe(false);

    clock(3, '07:00');
    await t.app.notifier.tick();
    expect(to('sdt')).toHaveLength(0);
    clock(3, '08:01');
    await t.app.notifier.tick();
    await later(MINUTE);
    expect(to('sdt')).toHaveLength(1);
    expect(to('sdt')[0]?.body).toBe('Noch offen: 1 Termin ohne Antwort · 1 ungelesene Erwähnung');
  });

  it('keine Zusammenfassung, wenn nichts offen ist', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await t.db.insert(absences).values({ userId: s.sdt.id, fromDay: TODAY, toDay: TODAY });
    await t.app.notifier.tick();
    expect(t.pushes).toHaveLength(0);
    expect(t.mails).toHaveLength(0);
  });

  it('Termin: Einladung, Änderung und Absage an die Betroffenen', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await subscribe(s.kader.cookie, 'kader');
    const id = await create({ inviteKader: false });
    await change(id, { inviteKader: false, location: 'Magazin' }); // correction right afterwards
    await later(MINUTE);
    expect(t.pushes).toHaveLength(1);
    expect(to('sdt')[0]).toMatchObject({ title: 'Neuer Termin: Übung', url: `/termine/${id}` });
    expect(to('sdt')[0]?.body).toMatch(/, 19:30 · Magazin$/);
    expect(t.mails.map((m) => m.to).sort()).toEqual(['gfr@example.ch', 'sdt@example.ch']);

    await change(id, { inviteKader: false, location: 'Magazin', subtitle: 'egal' });
    await later(MINUTE);
    expect(t.pushes).toHaveLength(1);
    await change(id, { inviteKader: false, location: 'Magazin', startTime: '20:00' });
    await later(MINUTE);
    expect(to('sdt')[1]?.title).toBe('Termin geändert: Übung');

    await t.send('DELETE', `/api/events/${id}`, {}, s.kader.cookie);
    await later(MINUTE);
    expect(to('sdt')[2]?.title).toBe('Abgesagt: Übung');
  });

  it('Kadertermin: die Mannschaft erfährt nichts, später Eingeladene schon', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await subscribe(s.gfr.cookie, 'gfr');
    const id = await create({ inviteMannschaft: false });
    await later(MINUTE);
    expect(t.pushes).toHaveLength(0);
    await change(id, { inviteMannschaft: false, include: [s.gfr.id] });
    await later(MINUTE);
    expect(to('gfr')).toMatchObject([{ title: 'Neuer Termin: Übung' }]);
    expect(to('sdt')).toHaveLength(0);
  });

  it('Erinnerungen: am Vortag und Stunden vorher, je einmal', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await subscribe(s.gfr.cookie, 'gfr');
    await settings(s.sdt.cookie, { reminders: { dayBefore: '18:00', hoursBefore: 2 } });
    const id = await create();
    await t.send('PUT', `/api/events/${id}/status`, { status: 'abgemeldet' }, s.gfr.cookie);
    await later(MINUTE);
    t.pushes.length = 0;
    clock(4, '17:59');
    await t.app.notifier.tick();
    expect(t.pushes).toHaveLength(0);
    clock(4, '18:00');
    await t.app.notifier.tick();
    await later(MINUTE);
    expect(to('sdt')).toMatchObject([{ title: 'Übung', body: 'Morgen, 19:30' }]);
    clock(5, '17:30');
    await t.app.notifier.tick();
    await later(MINUTE);
    expect(to('sdt')[1]?.body).toBe('Heute, 19:30');
    expect(to('sdt')).toHaveLength(2);
    expect(to('gfr')).toHaveLength(0);
  });

  it('inoffizielle Termine: Erinnerung nur, wer zugesagt hat', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    await subscribe(s.gfr.cookie, 'gfr');
    const id = await create({}, false);
    await t.send('PUT', `/api/events/${id}/status`, { status: 'dabei' }, s.sdt.cookie);
    await later(MINUTE);
    t.pushes.length = 0;
    clock(4, '19:00');
    await t.app.notifier.tick();
    expect(t.pushes.map((p) => p.endpoint)).toEqual([endpoint('sdt')]);
  });

  it('Monitoring: zugestellt, fehlgeschlagen, abgelaufene Abos verschwinden', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    const test = () => t.post(`/api/admin/push/test/${s.sdt.id}`, {}, s.admin.cookie);
    expect((await test()).json()).toEqual({ devices: 1 });
    const id = to('sdt')[0]!.id;
    expect((await t.post('/api/push/delivered', { id })).statusCode).toBe(200);
    const [row] = await t.db.select().from(notificationDeliveries);
    expect(row?.status).toBe('delivered');

    t.pushResult.error = new PushError('abgelaufen', true, false);
    await test();
    expect(await t.db.select().from(pushSubscriptions)).toHaveLength(0);
    const seen = (await t.get('/api/admin/push', s.admin.cookie)).json<{
      people: { id: string; devices: unknown[] }[];
      log: { status: string; error: string | null }[];
    }>();
    expect(seen.log.map((l) => [l.status, l.error])).toEqual([
      ['failed', 'abgelaufen'],
      ['delivered', null],
    ]);
    expect(JSON.stringify(seen.log)).not.toContain(id);
    expect((await t.get('/api/admin/push', s.kader.cookie)).statusCode).toBe(403);
    expect((await t.post(`/api/admin/push/test/${s.sdt.id}`, {}, s.kader.cookie)).statusCode).toBe(
      403,
    );
  });

  it('Abo gehört zum Gerät: abgemeldet heisst kein Push', async () => {
    await subscribe(s.sdt.cookie, 'sdt');
    const bad = await t.send(
      'PUT',
      '/api/push/subscription',
      {
        endpoint: 'https://intern.example.ch/x',
        keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) },
      },
      s.sdt.cookie,
    );
    expect(bad.statusCode).toBe(400);
    // Another person logs in with the same browser
    await subscribe(s.gfr.cookie, 'sdt');
    const me = async (cookie: string) =>
      (await t.get('/api/me', cookie)).json<{ hasPush: boolean; pushHint: boolean }>();
    expect(await me(s.sdt.cookie)).toMatchObject({ hasPush: false, pushHint: true });
    expect(await me(s.gfr.cookie)).toMatchObject({ hasPush: true, pushHint: false });
    await t.post('/api/me/push-hint', {}, s.sdt.cookie);
    expect((await me(s.sdt.cookie)).pushHint).toBe(false);

    await t.post('/api/auth/logout', {}, s.gfr.cookie);
    await say(await chatId('zug'), s.kader.cookie, 'Hoi');
    await later(5000);
    expect(t.pushes).toHaveLength(0);
  });

  it('Onboarding wird gemerkt', async () => {
    const me = async () => (await t.get('/api/me', s.sdt.cookie)).json<{ onboarded: boolean }>();
    expect((await me()).onboarded).toBe(false);
    await t.post('/api/me/onboarded', {}, s.sdt.cookie);
    expect((await me()).onboarded).toBe(true);
  });
});
