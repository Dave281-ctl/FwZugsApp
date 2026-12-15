import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chatMembers, eventCategories, settings, users } from '../db/schema.js';
import { addDays, todayIn } from '../lib/dates.js';
import { createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

const TODAY = todayIn('Europe/Zurich');

interface ChatItem {
  id: string;
  type: string;
  title: string;
  unread: number;
  mentioned: boolean;
  last: { text: string; thread: string | null } | null;
}
interface Msg {
  id: string;
  seq: number;
  text: string;
  kind: string;
  deleted: boolean;
  reactions: { emoji: string; person: { id: string } }[];
  attachments: { id: string; isImage: boolean; lat: number | null; takenAt: string | null }[];
  poll: { closed: boolean; options: { text: string; voters: { id: string }[] }[] } | null;
  event: { id: string; title: string } | null;
  replyTo: { text: string; hidden: boolean } | null;
}

describe.skipIf(!TEST_DB_URL)('Chat und Suche', () => {
  let t: TestContext;
  let s: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => {
    t = await createTestContext();
  });
  beforeEach(async () => {
    await t.reset();
    s = await setup();
  });
  afterAll(async () => {
    await t.app.close();
    await t.pool.end();
  });

  async function setup() {
    const make = async (email: string, opts: Parameters<TestContext['createUser']>[1]) => {
      const user = await t.createUser(email, opts);
      return { id: user.id, cookie: await t.login(email) };
    };
    return {
      admin: await make('chef@example.ch', { isAdmin: true, rank: 'Oblt', firstName: 'Chef' }),
      kader: await make('kpl@example.ch', { rank: 'Kpl', firstName: 'Korporal' }),
      sdt: await make('sdt@example.ch', { rank: 'Sdt', firstName: 'Soldat' }),
      gfr: await make('gfr@example.ch', { rank: 'Gfr', firstName: 'Gefreiter' }),
    };
  }

  async function ok<T>(res: Promise<{ statusCode: number; body: string; json: () => unknown }>) {
    const r = await res;
    if (r.statusCode !== 200) throw new Error(`${r.statusCode} ${r.body}`);
    return r.json() as T;
  }
  const list = (cookie: string) => ok<ChatItem[]>(t.get('/api/chats', cookie));
  const chatId = async (type: string) =>
    (await list(s.admin.cookie)).find((c) => c.type === type)?.id ?? '';
  const say = (chat: string, cookie: string, body: string | Record<string, unknown>) =>
    ok<Msg>(
      t.post(
        `/api/chats/${chat}/messages`,
        typeof body === 'string' ? { text: body } : body,
        cookie,
      ),
    );
  const read = async (chat: string, cookie: string, query = '') =>
    ok<{ messages: Msg[]; hasBefore: boolean; hasAfter: boolean }>(
      t.get(`/api/chats/${chat}/messages${query}`, cookie),
    );
  const group = (cookie: string, userIds: string[]) =>
    ok<{ id: string }>(
      t.post('/api/chats', { type: 'group', name: 'Grillteam', userIds }, cookie),
    ).then((r) => r.id);

  async function event(body: Record<string, unknown> = {}) {
    const [category] = await t.db.select().from(eventCategories).limit(1);
    const res = await ok<{ id: string }>(
      t.post(
        '/api/events',
        {
          categoryId: category?.id,
          title: 'Übung Brand',
          date: addDays(TODAY, 5),
          inviteKader: true,
          inviteMannschaft: true,
          ...body,
        },
        s.kader.cookie,
      ),
    );
    return res.id;
  }
  const thread = (eventId: string, kind: string, cookie: string) =>
    t.post(`/api/events/${eventId}/threads`, { kind }, cookie);

  function upload(chat: string, cookie: string, name: string, data: Buffer) {
    const head = `--grenze\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
    return t.app.inject({
      method: 'POST',
      url: `/api/chats/${chat}/attachments`,
      headers: { 'x-fwzug': '1', cookie, 'content-type': 'multipart/form-data; boundary=grenze' },
      payload: Buffer.concat([Buffer.from(head), data, Buffer.from('\r\n--grenze--\r\n')]),
    });
  }
  const photo = () =>
    sharp({ create: { width: 800, height: 400, channels: 3, background: '#b3261e' } })
      .withExif({
        IFD2: { DateTimeOriginal: '2026:12:01 19:30:00' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '47/1 30/1 0/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '8/1 15/1 0/1',
        },
      })
      .jpeg()
      .toBuffer();

  it('Kader-Chat: für die Mannschaft unsichtbar, auch direkt', async () => {
    const kader = await chatId('kader');
    const m = await say(kader, s.kader.cookie, 'Nur für uns');
    expect((await list(s.sdt.cookie)).map((c) => c.type)).toEqual(['zug']);
    for (const url of [
      `/api/chats/${kader}`,
      `/api/chats/${kader}/messages`,
      `/api/chats/${kader}/media`,
      `/api/messages/${m.id}`,
    ]) {
      expect((await t.get(url, s.sdt.cookie)).statusCode).toBe(404);
    }
    const write = await t.post(`/api/chats/${kader}/messages`, { text: 'x' }, s.sdt.cookie);
    expect(write.statusCode).toBe(404);
    const react = await t.send(
      'PUT',
      `/api/messages/${m.id}/reaction`,
      { emoji: '👍' },
      s.sdt.cookie,
    );
    expect(react.statusCode).toBe(404);
  });

  it('Ungelesen, Erwähnung und gelesen bis', async () => {
    const zug = await chatId('zug');
    const m = await say(zug, s.kader.cookie, { text: '@Soldat Test hoi', mentions: [s.sdt.id] });
    const before = (await list(s.sdt.cookie))[0];
    expect(before).toMatchObject({ unread: 1, mentioned: true });
    expect((await list(s.gfr.cookie))[0]).toMatchObject({ unread: 1, mentioned: false });
    expect((await list(s.kader.cookie)).find((c) => c.type === 'zug')?.unread).toBe(0);

    // Values beyond the newest message are capped
    await t.send('PUT', `/api/chats/${zug}/read`, { seq: m.seq + 1000 }, s.sdt.cookie);
    expect((await list(s.sdt.cookie))[0]).toMatchObject({ unread: 0, mentioned: false });
    await say(zug, s.kader.cookie, 'noch eine');
    expect((await list(s.sdt.cookie))[0]?.unread).toBe(1);
    const detail = await ok<{ members: { id: string; readSeq: number }[] }>(
      t.get(`/api/chats/${zug}`, s.kader.cookie),
    );
    expect(detail.members.find((x) => x.id === s.sdt.id)?.readSeq).toBe(m.seq);
  });

  it('Neue Personen starten nicht mit ungelesenen alten Nachrichten', async () => {
    const zug = await chatId('zug');
    await say(zug, s.kader.cookie, 'alt');
    await t.createUser('neu@example.ch');
    const cookie = await t.login('neu@example.ch');
    expect((await list(cookie))[0]?.unread).toBe(0);
    await say(zug, s.kader.cookie, 'neu');
    expect((await list(cookie))[0]?.unread).toBe(1);
  });

  it('Seiten: älter, neuer und um eine Nachricht herum', async () => {
    const zug = await chatId('zug');
    const sent: Msg[] = [];
    for (let i = 0; i < 90; i++) sent.push(await say(zug, s.kader.cookie, `Nr ${i}`));
    const last = await read(zug, s.sdt.cookie);
    expect(last.messages.map((m) => m.text)).toEqual(sent.slice(50).map((m) => m.text));
    expect(last).toMatchObject({ hasBefore: true, hasAfter: false });
    const older = await read(zug, s.sdt.cookie, `?before=${last.messages[0]?.seq}`);
    expect(older.messages.at(-1)?.text).toBe('Nr 49');
    const around = await read(zug, s.sdt.cookie, `?around=${sent[45]?.seq}`);
    expect(around).toMatchObject({ hasBefore: true, hasAfter: true });
    expect(around.messages.some((m) => m.text === 'Nr 45')).toBe(true);
    const newer = await read(zug, s.sdt.cookie, `?after=${sent[87]?.seq}`);
    expect(newer.messages.map((m) => m.text)).toEqual(['Nr 88', 'Nr 89']);
  });

  it('Reaktion: eine pro Person, nur echte Emojis', async () => {
    const m = await say(await chatId('zug'), s.kader.cookie, 'Bravo');
    const react = (emoji: string | null, cookie: string) =>
      t.send('PUT', `/api/messages/${m.id}/reaction`, { emoji }, cookie);
    expect((await react('👍', s.sdt.cookie)).statusCode).toBe(200);
    expect((await react('❤️', s.sdt.cookie)).statusCode).toBe(200);
    expect((await react('👍🏽', s.gfr.cookie)).statusCode).toBe(200);
    expect((await react('<b>', s.gfr.cookie)).statusCode).toBe(400);
    expect((await react('👍👍', s.gfr.cookie)).statusCode).toBe(400);
    const get = () => ok<Msg>(t.get(`/api/messages/${m.id}`, s.kader.cookie));
    expect((await get()).reactions.map((r) => r.emoji)).toEqual(['❤️', '👍🏽']);
    await react(null, s.sdt.cookie);
    expect((await get()).reactions).toHaveLength(1);
  });

  it('Bearbeiten und Löschen: nur eigene, Admin darf löschen, Inhalt ist weg', async () => {
    const zug = await chatId('zug');
    const m = await say(zug, s.sdt.cookie, 'Tippfehlr');
    const patch = (cookie: string) =>
      t.send('PATCH', `/api/messages/${m.id}`, { text: 'Tippfehler' }, cookie);
    expect((await patch(s.admin.cookie)).statusCode).toBe(403);
    expect((await patch(s.sdt.cookie)).statusCode).toBe(200);
    const del = (cookie: string) => t.send('DELETE', `/api/messages/${m.id}`, {}, cookie);
    expect((await del(s.kader.cookie)).statusCode).toBe(403);
    expect((await del(s.admin.cookie)).statusCode).toBe(200);
    const [row] = (await read(zug, s.sdt.cookie)).messages;
    expect(row).toMatchObject({ deleted: true, text: '' });
    expect((await patch(s.sdt.cookie)).statusCode).toBe(400);
  });

  it('Einzelchat: einmal pro Paar, privat auch vor dem Admin', async () => {
    const open = (from: string, userId: string) =>
      ok<{ id: string }>(t.post('/api/chats', { type: 'direct', userId }, from));
    const a = await open(s.sdt.cookie, s.gfr.id);
    const b = await open(s.gfr.cookie, s.sdt.id);
    expect(a.id).toBe(b.id);
    const m = await say(a.id, s.sdt.cookie, 'unter uns');
    expect((await list(s.gfr.cookie)).find((c) => c.type === 'direct')?.title).toBe('Soldat Test');
    expect((await t.get(`/api/chats/${a.id}`, s.admin.cookie)).statusCode).toBe(404);
    expect((await t.send('DELETE', `/api/messages/${m.id}`, {}, s.admin.cookie)).statusCode).toBe(
      404,
    );
    const stats = await ok<{ direct: number }>(t.get('/api/admin/chat-stats', s.admin.cookie));
    expect(stats.direct).toBe(1);

    await t.db.update(users).set({ isActive: false }).where(eq(users.id, s.gfr.id));
    const gone = await t.post(`/api/chats/${a.id}/messages`, { text: 'hallo?' }, s.sdt.cookie);
    expect(gone.statusCode).toBe(400);
  });

  it('Gruppe: später Dazugekommene sehen auch alles von früher', async () => {
    const id = await group(s.sdt.cookie, [s.gfr.id]);
    const old = await say(id, s.sdt.cookie, 'alte Überraschung');
    expect((await t.get(`/api/chats/${id}`, s.kader.cookie)).statusCode).toBe(404);
    await ok(t.post(`/api/chats/${id}/members`, { userIds: [s.kader.id] }, s.gfr.cookie));
    const unread = async () => (await list(s.kader.cookie)).find((c) => c.id === id)?.unread;
    expect(await unread()).toBe(0);
    await say(id, s.sdt.cookie, { text: 'neu', replyToId: old.id });
    expect(await unread()).toBe(1);

    const seen = (await read(id, s.kader.cookie)).messages;
    expect(seen.map((m) => m.text)).toEqual(['alte Überraschung', 'neu']);
    expect(seen[1]?.replyTo).toMatchObject({ text: 'alte Überraschung' });
    expect((await t.get(`/api/messages/${old.id}`, s.kader.cookie)).statusCode).toBe(200);
    const found = await ok<{ messages: unknown[] }>(
      t.get('/api/search?q=Überraschung', s.kader.cookie),
    );
    expect(found.messages).toHaveLength(1);
  });

  it('Gruppe: entfernen nur durch Besitzer, Verlassen, leere Gruppe verschwindet', async () => {
    const id = await group(s.sdt.cookie, [s.gfr.id, s.kader.id]);
    const remove = (userId: string, cookie: string) =>
      t.send('DELETE', `/api/chats/${id}/members/${userId}`, {}, cookie);
    expect((await remove(s.kader.id, s.gfr.cookie)).statusCode).toBe(403);
    expect((await remove(s.kader.id, s.sdt.cookie)).statusCode).toBe(200);
    expect((await remove(s.sdt.id, s.sdt.cookie)).statusCode).toBe(200);
    const left = await ok<{ isOwner: boolean }>(t.get(`/api/chats/${id}`, s.gfr.cookie));
    expect(left.isOwner).toBe(true);
    await remove(s.gfr.id, s.gfr.cookie);
    expect(await t.db.select().from(chatMembers)).toHaveLength(0);
    expect(
      (
        await t.send(
          'DELETE',
          `/api/chats/${await chatId('zug')}/members/${s.sdt.id}`,
          {},
          s.sdt.cookie,
        )
      ).statusCode,
    ).toBe(400);
  });

  it('Gruppen erstellen braucht das Recht', async () => {
    await t.db.execute("delete from group_permissions where permission = 'chats.create'");
    const res = await t.post(
      '/api/chats',
      { type: 'group', name: 'X', userIds: [s.gfr.id] },
      s.sdt.cookie,
    );
    expect(res.statusCode).toBe(403);
  });

  it('Threads: Kader-Thread nur fürs Kader und Termin-Kader, zählt im Eltern-Chat', async () => {
    const id = await event({ eventKader: [s.gfr.id] });
    expect((await thread(id, 'kader', s.sdt.cookie)).statusCode).toBe(404);
    const kt = await ok<{ id: string }>(thread(id, 'kader', s.kader.cookie));
    expect((await ok<{ id: string }>(thread(id, 'kader', s.admin.cookie))).id).toBe(kt.id);
    await say(kt.id, s.kader.cookie, 'Programm steht');

    const kader = (await list(s.admin.cookie)).find((c) => c.type === 'kader');
    expect(kader).toMatchObject({ unread: 1, last: { thread: 'Übung Brand' } });
    // Termin-Kader: the thread, but not the Kader chat
    const gfr = await list(s.gfr.cookie);
    expect(gfr.map((c) => c.type).sort()).toEqual(['thread', 'zug']);
    const detail = await ok<{ thread: { parentId: string | null } }>(
      t.get(`/api/chats/${kt.id}`, s.gfr.cookie),
    );
    expect(detail.thread.parentId).toBeNull();
    expect((await t.get(`/api/chats/${kt.id}`, s.sdt.cookie)).statusCode).toBe(404);

    const kinds = await ok<{ kind: string }[]>(t.get(`/api/events/${id}/threads`, s.sdt.cookie));
    expect(kinds.map((k) => k.kind)).toEqual(['zug']);
  });

  it('Zug-Thread und Termin-Karte verraten keinen Kadertermin', async () => {
    const id = await event({ title: 'Geheimsitzung', inviteMannschaft: false });
    const zt = await ok<{ id: string }>(thread(id, 'zug', s.kader.cookie));
    await say(zt.id, s.kader.cookie, 'intern');
    const zug = await chatId('zug');
    await say(zug, s.kader.cookie, { eventId: id });

    const raw = await Promise.all([
      t.get('/api/chats', s.sdt.cookie),
      t.get(`/api/chats/${zug}`, s.sdt.cookie),
      t.get(`/api/chats/${zug}/messages`, s.sdt.cookie),
      t.get('/api/search?q=Geheimsitzung', s.sdt.cookie),
    ]);
    for (const r of raw) {
      expect(r.statusCode).toBe(200);
      expect(r.body).not.toContain('Geheimsitzung');
      expect(r.body).not.toContain('intern');
    }
    expect((await t.get(`/api/chats/${zt.id}`, s.sdt.cookie)).statusCode).toBe(404);
    expect((await read(zug, s.kader.cookie)).messages[0]?.event?.title).toBe('Geheimsitzung');
    const foreign = await t.post(`/api/chats/${zug}/messages`, { eventId: id }, s.sdt.cookie);
    expect(foreign.statusCode).toBe(400);
  });

  it('Umfrage: abstimmen, ändern, beenden', async () => {
    const m = await say(await chatId('zug'), s.kader.cookie, {
      text: 'Wann?',
      poll: { options: ['Fr', 'Sa'] },
    });
    const vote = (options: number[], cookie: string) =>
      t.send('PUT', `/api/messages/${m.id}/vote`, { options }, cookie);
    expect((await vote([0, 1], s.sdt.cookie)).statusCode).toBe(400);
    expect((await vote([7], s.sdt.cookie)).statusCode).toBe(400);
    await vote([0], s.sdt.cookie);
    await vote([1], s.sdt.cookie);
    await vote([1], s.gfr.cookie);
    const { poll } = await ok<Msg>(t.get(`/api/messages/${m.id}`, s.admin.cookie));
    expect(poll?.options.map((o) => o.voters.length)).toEqual([0, 2]);
    const close = (cookie: string) => t.post(`/api/messages/${m.id}/close-poll`, {}, cookie);
    expect((await close(s.sdt.cookie)).statusCode).toBe(403);
    expect((await close(s.kader.cookie)).statusCode).toBe(200);
    expect((await vote([0], s.sdt.cookie)).statusCode).toBe(400);
  });

  it('Foto: Original bleibt byte-genau, GPS und Aufnahmezeit werden gelesen', async () => {
    const zug = await chatId('zug');
    const data = await photo();
    const file = await ok<{ id: string }>(upload(zug, s.sdt.cookie, 'bild.jpg', data));
    const url = `/api/attachments/${file.id}`;
    // Not sent yet: only visible to the person who uploaded it
    expect((await t.get(`${url}/preview`, s.gfr.cookie)).statusCode).toBe(404);
    const other = await t.post(
      `/api/chats/${zug}/messages`,
      { attachmentIds: [file.id] },
      s.gfr.cookie,
    );
    expect(other.statusCode).toBe(400);

    const m = await say(zug, s.sdt.cookie, { attachmentIds: [file.id] });
    expect(m.attachments[0]).toMatchObject({
      isImage: true,
      lat: 47.5,
      lon: 8.25,
      takenAt: '2026-12-01T19:30:00',
    });
    const original = await t.get(`${url}/original`, s.gfr.cookie);
    expect(original.rawPayload.equals(data)).toBe(true);
    expect(original.headers['content-disposition']).toContain('attachment');
    const thumb = await t.get(`${url}/thumb`, s.gfr.cookie);
    expect((await sharp(thumb.rawPayload).metadata()).width).toBe(320);
    expect((await sharp(thumb.rawPayload).metadata()).exif).toBeUndefined();
    const media = await ok<unknown[]>(t.get(`/api/chats/${zug}/media`, s.gfr.cookie));
    expect(media).toHaveLength(1);

    await t.send('DELETE', `/api/messages/${m.id}`, {}, s.sdt.cookie);
    expect((await t.get(`${url}/original`, s.gfr.cookie)).statusCode).toBe(404);
    expect(readdirSync(join(t.config.UPLOAD_DIR, 'chat'))).toHaveLength(0);
  });

  it('Dateien: Programme und Webseiten abgelehnt, Name ohne Pfad', async () => {
    const zug = await chatId('zug');
    const status = async (name: string, data: string) =>
      (await upload(zug, s.sdt.cookie, name, Buffer.from(data))).statusCode;
    expect(await status('a.html', '<script>alert(1)</script>')).toBe(415);
    expect(await status('a.svg', '<svg></svg>')).toBe(415);
    expect(await status('harmlos.pdf', 'MZ\x90\x00')).toBe(415);
    expect(await status('leer.txt', '')).toBe(400);
    const res = await upload(zug, s.sdt.cookie, '../../böse.pdf', Buffer.from('%PDF-1.7 x'));
    expect(res.json()).toMatchObject({ name: 'böse.pdf', mime: 'application/pdf', isImage: false });
  });

  it('Termin löschen entfernt Threads samt Dateien', async () => {
    const id = await event();
    const zt = await ok<{ id: string }>(thread(id, 'zug', s.sdt.cookie));
    const file = await ok<{ id: string }>(upload(zt.id, s.sdt.cookie, 'a.jpg', await photo()));
    await say(zt.id, s.sdt.cookie, { attachmentIds: [file.id] });
    expect(await ok<unknown[]>(t.get(`/api/events/${id}/media`, s.gfr.cookie))).toHaveLength(1);
    const before = readdirSync(join(t.config.UPLOAD_DIR, 'chat')).length;
    await ok(t.send('DELETE', `/api/events/${id}`, {}, s.kader.cookie));
    expect(readdirSync(join(t.config.UPLOAD_DIR, 'chat'))).toHaveLength(before - 3);
    expect((await t.get(`/api/chats/${zt.id}`, s.sdt.cookie)).statusCode).toBe(404);
  });

  it('Suche: Umlaute, Tippfehler, mehrere Wörter, Sonderzeichen, Kader-Notizen geschützt', async () => {
    const zug = await chatId('zug');
    await say(zug, s.kader.cookie, 'Die Übung beginnt beim Atemschutz-Magazin');
    await say(await chatId('kader'), s.kader.cookie, 'Übung intern besprechen');
    const id = await event({ title: 'Löschangriff' });
    await ok(
      t.send('PUT', `/api/events/${id}/kader-notes`, { text: 'Posten Drehleiter' }, s.kader.cookie),
    );
    interface Result {
      events: { title: string }[];
      messages: { text: string }[];
      people: { id: string }[];
    }
    const search = (q: string, cookie = s.sdt.cookie) =>
      ok<Result>(t.get(`/api/search?q=${encodeURIComponent(q)}`, cookie));

    for (const q of ['uebung', 'Übung', 'ubung', 'atemshutz', 'übung magazin']) {
      expect((await search(q)).messages, q).toHaveLength(1);
    }
    expect((await search('uebung', s.kader.cookie)).messages).toHaveLength(2);
    expect((await search('übung hydrant')).messages).toHaveLength(0);
    expect((await search('%%')).messages).toHaveLength(0);
    expect((await search('loeschangriff')).events).toHaveLength(1);
    expect((await search('Drehleiter')).events).toHaveLength(0);
    expect((await search('Drehleiter', s.kader.cookie)).events).toHaveLength(1);
    expect((await search('Korporal')).people.map((p) => p.id)).toContain(s.kader.id);
  });

  it('Modul aus: Chat verschwindet, auch aus der Suche', async () => {
    const zug = await chatId('zug');
    await say(zug, s.kader.cookie, 'Hydrant');
    await t.db.insert(settings).values({ key: 'modules', value: { chat: false } });
    expect((await t.get('/api/chats', s.sdt.cookie)).statusCode).toBe(404);
    expect((await t.get(`/api/chats/${zug}/messages`, s.sdt.cookie)).statusCode).toBe(404);
    const found = await ok<{ messages: unknown[] }>(t.get('/api/search?q=Hydrant', s.sdt.cookie));
    expect(found.messages).toHaveLength(0);
  });

  it('Live: nur Berechtigte erfahren von neuen Nachrichten, fremde Herkunft abgewiesen', async () => {
    await t.app.ready();
    const origin = 'http://localhost';
    const open = async (cookie: string) => {
      const events: { type: string; chatId?: string }[] = [];
      const ws = await t.app.injectWS('/api/live', {
        headers: { cookie, origin, host: 'localhost' },
      });
      ws.on('message', (d: Buffer) => events.push(JSON.parse(d.toString()) as { type: string }));
      return { ws, events };
    };
    const sdt = await open(s.sdt.cookie);
    const kader = await open(s.kader.cookie);
    const zug = await chatId('zug');
    const kaderChat = await chatId('kader');
    await say(kaderChat, s.admin.cookie, 'intern');
    await say(zug, s.admin.cookie, 'für alle');
    await expect.poll(() => kader.events.length).toBe(2);
    await expect.poll(() => sdt.events.map((e) => e.chatId)).toEqual([zug]);
    expect(JSON.stringify(sdt.events)).not.toContain('für alle');
    sdt.ws.terminate();
    kader.ws.terminate();

    const header = { cookie: s.sdt.cookie, host: 'localhost' };
    await expect(
      t.app.injectWS('/api/live', { headers: { ...header, origin: 'https://boese.example' } }),
    ).rejects.toThrow();
    await expect(
      t.app.injectWS('/api/live', { headers: { origin, host: 'localhost' } }),
    ).rejects.toThrow();
  });
});
