import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  attendanceEntries,
  chatMembers,
  eventCategories,
  eventParticipants,
  events,
  kaderNotes,
  messages,
  users,
} from '../db/schema.js';
import { cookieOf, createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

describe.skipIf(!TEST_DB_URL)('Personen, Einladungen, Rechte', () => {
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
    return {
      admin,
      kader,
      sdt,
      adminCookie: await t.login(admin.email),
      kaderCookie: await t.login(kader.email),
      sdtCookie: await t.login(sdt.email),
    };
  }

  it('Geburtsdatum: nur selbst, Admin und Kader sehen es, das Kader in der Terminliste', async () => {
    const { sdt, adminCookie, kaderCookie, sdtCookie } = await setup();
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(5, 10);
    const birthDate = `1995-${soon}`;
    const own = await t.send('PATCH', `/api/people/${sdt.id}`, { birthDate }, sdtCookie);
    expect(own.statusCode).toBe(200);
    expect(own.json()).toMatchObject({ birthDate });
    const future = await t.send(
      'PATCH',
      `/api/people/${sdt.id}`,
      { birthDate: '2999-01-01' },
      sdtCookie,
    );
    expect(future.statusCode).toBe(400);

    const other = await t.createUser('gfr@example.ch', { rank: 'Gfr' });
    const gfrCookie = await t.login(other.email);
    expect((await t.get(`/api/people/${sdt.id}`, gfrCookie)).json()).toMatchObject({
      birthDate: null,
    });
    expect((await t.get(`/api/people/${sdt.id}`, kaderCookie)).json()).toMatchObject({ birthDate });

    type List = { birthdays: { id: string; age: number }[] };
    const list = async (cookie: string) => (await t.get('/api/events/mine', cookie)).json<List>();
    expect((await list(kaderCookie)).birthdays).toMatchObject([{ id: sdt.id }]);
    expect((await list(gfrCookie)).birthdays).toEqual([]);

    // The admin decides how far ahead (default one year)
    const ahead = (days: number, cookie: string) =>
      t.send('PUT', '/api/admin/settings/birthdays', { days }, cookie);
    expect((await ahead(2, kaderCookie)).statusCode).toBe(403);
    expect((await ahead(2, adminCookie)).statusCode).toBe(200);
    expect((await list(kaderCookie)).birthdays).toEqual([]);
    await ahead(4, adminCookie);
    expect((await list(kaderCookie)).birthdays).toMatchObject([{ id: sdt.id }]);
  });

  it('Einladung an einen bestehenden Kontakt ohne Mail: derselbe Eintrag wird zum Konto', async () => {
    const { kaderCookie } = await setup();
    const gfr = await t.rank('Gfr');
    const contact = await t.post(
      '/api/people',
      { firstName: 'Ohne', lastName: 'Mail', rankId: gfr.id },
      kaderCookie,
    );
    const { id } = contact.json() as { id: string };
    const invite = await t.post(
      '/api/invitations',
      {
        email: 'neu@example.ch',
        firstName: 'Ohne',
        lastName: 'Mail',
        rankId: gfr.id,
        contactId: id,
      },
      kaderCookie,
    );
    expect(invite.statusCode).toBe(200);
    const token = (invite.json() as { link: string }).link.split('/einladung/')[1] ?? '';
    const accept = await t.post(`/api/invite/${token}/accept`, {
      firstName: 'Ohne',
      lastName: 'Mail',
    });
    expect((await t.get('/api/me', cookieOf(accept))).json()).toMatchObject({ id, hasLogin: true });
    const all = await t.db.select().from(users).where(eq(users.lastName, 'Mail'));
    expect(all).toHaveLength(1);
  });

  it('Zusammenführen: der Kontakt geht im Konto auf, Doppeltes bleibt beim Konto', async () => {
    const { admin, sdt, adminCookie, kaderCookie } = await setup();
    const gfr = await t.rank('Gfr');
    const created = await t.post(
      '/api/people',
      {
        firstName: 'Doppel',
        lastName: 'Gänger',
        rankId: gfr.id,
        phone: '079 000 00 00',
        birthDate: '1990-01-02',
      },
      kaderCookie,
    );
    const contactId = (created.json() as { id: string }).id;
    const [category] = await t.db.select().from(eventCategories).limit(1);
    const [e1, e2] = await t.db
      .insert(events)
      .values(
        ['Alt', 'Beide'].map((title) => ({ title, categoryId: category!.id, date: '2026-01-10' })),
      )
      .returning();
    await t.db.insert(eventParticipants).values([
      { eventId: e1!.id, userId: contactId, status: 'dabei' },
      { eventId: e2!.id, userId: contactId, status: 'abgemeldet' },
      { eventId: e2!.id, userId: sdt.id, status: 'dabei' },
    ]);
    await t.db
      .insert(attendanceEntries)
      .values({ eventId: e1!.id, userId: contactId, atStart: true });
    await t.db.insert(kaderNotes).values([
      { userId: contactId, text: 'vom Kontakt' },
      { userId: sdt.id, text: 'vom Konto' },
    ]);
    const group = await t.post(
      '/api/chats',
      { type: 'group', name: 'G', userIds: [contactId] },
      adminCookie,
    );
    const chatId = (group.json() as { id: string }).id;
    const sent = await t.post(
      `/api/chats/${chatId}/messages`,
      { text: '@Doppel Gänger hoi', mentions: [contactId] },
      adminCookie,
    );
    expect(sent.statusCode).toBe(200);

    const merge = (id: string, into: string, cookie = adminCookie) =>
      t.post(`/api/admin/people/${id}/merge`, { into }, cookie);
    expect((await merge(contactId, sdt.id, kaderCookie)).statusCode).toBe(403);
    expect((await merge(sdt.id, admin.id)).statusCode).toBe(400);
    const res = await merge(contactId, sdt.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ phone: '079 000 00 00', birthDate: '1990-01-02' });

    expect(await t.db.select().from(users).where(eq(users.id, contactId))).toEqual([]);
    const parts = await t.db
      .select()
      .from(eventParticipants)
      .where(eq(eventParticipants.userId, sdt.id));
    expect(parts.map((p) => [p.eventId, p.status]).sort()).toEqual(
      [
        [e1!.id, 'dabei'],
        [e2!.id, 'dabei'],
      ].sort(),
    );
    const presence = await t.db.select().from(attendanceEntries);
    expect(presence).toMatchObject([{ eventId: e1!.id, userId: sdt.id, atStart: true }]);
    const members = await t.db.select().from(chatMembers).where(eq(chatMembers.chatId, chatId));
    expect(members.map((m) => m.userId)).toContain(sdt.id);
    const [note] = await t.db.select().from(kaderNotes).where(eq(kaderNotes.userId, sdt.id));
    expect(note?.text).toBe('vom Konto\n\nvom Kontakt');
    const [message] = await t.db.select().from(messages);
    expect(message?.mentions).toEqual([sdt.id]);
  });

  it('Kontakt ohne Login: erfassen, kein Login, kein Direktchat, Mail, Einladung', async () => {
    const { kader, kaderCookie, sdtCookie } = await setup();
    const gfr = await t.rank('Gfr');
    const body = { firstName: 'Kurt', lastName: 'Kontakt', rankId: gfr.id, phone: '079 123 45 67' };
    expect((await t.post('/api/people', body, sdtCookie)).statusCode).toBe(403);

    // Without e-mail
    const plain = await t.post('/api/people', body, kaderCookie);
    expect(plain.statusCode).toBe(200);
    expect(plain.json()).toMatchObject({ hasLogin: false, email: null, group: 'mannschaft' });
    const plainId = (plain.json() as { id: string }).id;
    const mailPlain = await t.post(`/api/people/${plainId}/mail`, { text: 'Hoi' }, kaderCookie);
    expect(mailPlain.statusCode).toBe(400);

    const created = await t.post(
      '/api/people',
      { ...body, firstName: 'Klara', email: 'Klara@Example.ch' },
      kaderCookie,
    );
    const { id } = created.json() as { id: string };
    const people = (await t.get('/api/people', sdtCookie)).json() as { id: string }[];
    expect(people.map((p) => p.id)).toEqual(expect.arrayContaining([id, plainId]));

    // No login code for a contact
    const before = t.mails.length;
    await t.post('/api/auth/request-code', { email: 'klara@example.ch' });
    await new Promise((r) => setTimeout(r, 20));
    expect(t.mails.length).toBe(before);

    const direct = await t.post('/api/chats', { type: 'direct', userId: id }, sdtCookie);
    expect(direct.statusCode).toBe(400);
    const group = await t.post(
      '/api/chats',
      { type: 'group', name: 'Gruppe', userIds: [id] },
      kaderCookie,
    );
    expect(group.statusCode).toBe(200);
    const chatId = (group.json() as { id: string }).id;
    const chat = (await t.get(`/api/chats/${chatId}`, kaderCookie)).json() as {
      members: { id: string; hasLogin: boolean }[];
    };
    expect(chat.members.find((m) => m.id === id)?.hasLogin).toBe(false);

    const mail = await t.post(`/api/people/${id}/mail`, { text: 'Übung morgen' }, kaderCookie);
    expect(mail.statusCode).toBe(200);
    expect(t.mails.at(-1)).toMatchObject({ to: 'klara@example.ch', replyTo: kader.email });
    expect(t.mails.at(-1)?.text).toContain('Übung morgen');

    // The invitation turns the very same entry into an account
    const invite = await t.post(
      '/api/invitations',
      { email: 'klara@example.ch', firstName: 'Klara', lastName: 'Kontakt', rankId: gfr.id },
      kaderCookie,
    );
    expect(invite.statusCode).toBe(200);
    const token = (invite.json() as { link: string }).link.split('/einladung/')[1] ?? '';
    const accept = await t.post(`/api/invite/${token}/accept`, {
      firstName: 'Klara',
      lastName: 'Kontakt',
    });
    expect(accept.statusCode).toBe(200);
    const me = (await t.get('/api/me', cookieOf(accept))).json();
    expect(me).toMatchObject({ id, hasLogin: true, phone: '079 123 45 67' });

    // Only contacts can be deleted
    expect((await t.send('DELETE', `/api/people/${id}`, {}, kaderCookie)).statusCode).toBe(400);
    expect((await t.send('DELETE', `/api/people/${plainId}`, {}, kaderCookie)).statusCode).toBe(
      200,
    );
  });

  it('Einladung: Kader lädt ein, die Person nimmt an und ist sofort angemeldet', async () => {
    const { kaderCookie } = await setup();
    const gfr = await t.rank('Gfr');
    const res = await t.post(
      '/api/invitations',
      { email: 'Neu@Example.ch', firstName: 'Nina', rankId: gfr.id },
      kaderCookie,
    );
    expect(res.statusCode).toBe(200);
    const { link, mailSent } = res.json() as { link: string; mailSent: boolean };
    expect(mailSent).toBe(true);
    expect(t.mails.at(-1)?.text).toContain(link);
    const token = link.split('/einladung/')[1] ?? '';

    const info = await t.get(`/api/invite/${token}`);
    expect(info.json()).toMatchObject({ email: 'neu@example.ch', firstName: 'Nina' });

    const accept = await t.post(`/api/invite/${token}/accept`, {
      firstName: 'Nina',
      lastName: 'Neu',
    });
    expect(accept.statusCode).toBe(200);
    const me = (await t.get('/api/me', cookieOf(accept))).json();
    expect(me).toMatchObject({
      email: 'neu@example.ch',
      group: 'mannschaft',
      profileComplete: true,
    });

    // Single use
    const again = await t.post(`/api/invite/${token}/accept`, { firstName: 'X', lastName: 'Y' });
    expect(again.statusCode).toBe(404);
  });

  it('Einladung: Mannschaft darf standardmässig nicht einladen', async () => {
    const { sdtCookie } = await setup();
    const res = await t.post(
      '/api/invitations',
      { email: 'neu@example.ch', rankId: (await t.rank('Sdt')).id },
      sdtCookie,
    );
    expect(res.statusCode).toBe(403);
  });

  it('Eigene Daten: ändern ja, eigener Dienstgrad nein', async () => {
    const { sdt, sdtCookie } = await setup();
    const ok = await t.send(
      'PATCH',
      `/api/people/${sdt.id}`,
      { specialization: 'Atemschutz' },
      sdtCookie,
    );
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ specialization: 'Atemschutz' });
    const rank = await t.send(
      'PATCH',
      `/api/people/${sdt.id}`,
      { rankId: (await t.rank('Hptm')).id },
      sdtCookie,
    );
    expect(rank.statusCode).toBe(403);
  });

  it('Kader ändert den Dienstgrad der Mannschaft, die Gruppe folgt automatisch', async () => {
    const { sdt, kaderCookie } = await setup();
    const res = await t.send(
      'PATCH',
      `/api/people/${sdt.id}`,
      { rankId: (await t.rank('Kpl')).id },
      kaderCookie,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ group: 'kader', rank: { short: 'Kpl' } });
  });

  it('Kader darf weder Kader-Personen noch E-Mail oder Gruppe ändern', async () => {
    const { admin, sdt, kaderCookie } = await setup();
    const other = await t.createUser('wm@example.ch', { rank: 'Wm' });
    expect(
      (await t.send('PATCH', `/api/people/${other.id}`, { phone: '079' }, kaderCookie)).statusCode,
    ).toBe(403);
    expect(
      (await t.send('PATCH', `/api/people/${admin.id}`, { phone: '079' }, kaderCookie)).statusCode,
    ).toBe(403);
    expect(
      (await t.send('PATCH', `/api/people/${sdt.id}`, { email: 'x@example.ch' }, kaderCookie))
        .statusCode,
    ).toBe(403);
    expect(
      (await t.send('PATCH', `/api/people/${sdt.id}`, { group: 'kader' }, kaderCookie)).statusCode,
    ).toBe(403);
  });

  it('Admin: Gruppe übersteuern, letzter Admin bleibt geschützt', async () => {
    const { admin, sdt, adminCookie } = await setup();
    const res = await t.send('PATCH', `/api/people/${sdt.id}`, { group: 'kader' }, adminCookie);
    expect(res.json()).toMatchObject({ group: 'kader', rank: { short: 'Sdt' } });
    const self = await t.send('PATCH', `/api/people/${admin.id}`, { isAdmin: false }, adminCookie);
    expect(self.statusCode).toBe(400);
  });

  it('Admin gibt einer einzelnen Person das Recht «Termine erstellen»', async () => {
    const { sdt, sdtCookie, adminCookie } = await setup();
    const before = (await t.get('/api/me', sdtCookie)).json() as { permissions: string[] };
    expect(before.permissions).not.toContain('events.create');
    await t.send(
      'PUT',
      `/api/admin/users/${sdt.id}/permissions`,
      { permissions: ['events.create', 'gibt.es.nicht'] },
      adminCookie,
    );
    const after = (await t.get('/api/me', sdtCookie)).json() as { permissions: string[] };
    expect(after.permissions).toContain('events.create');
    expect(after.permissions).not.toContain('gibt.es.nicht');
  });

  it('Admin-Bereich ist für Kader gesperrt', async () => {
    const { kaderCookie } = await setup();
    expect((await t.get('/api/admin/settings', kaderCookie)).statusCode).toBe(403);
    expect((await t.get('/api/admin/devices', kaderCookie)).statusCode).toBe(403);
  });

  it('Admin wählt die Buttons bei den Kontaktinfos für alle', async () => {
    const { adminCookie, kaderCookie } = await setup();
    const buttons = async () =>
      ((await t.get('/api/config', kaderCookie)).json() as { contact: object }).contact;
    const all = { call: true, sms: true, direct: true, mention: true };
    expect(await buttons()).toEqual(all);
    const url = '/api/admin/settings/contact';
    const next = { ...all, sms: false, mention: false };
    expect((await t.send('PUT', url, next, kaderCookie)).statusCode).toBe(403);
    expect((await t.send('PUT', url, next, adminCookie)).statusCode).toBe(200);
    expect(await buttons()).toEqual(next);
    await t.send('PUT', url, all, adminCookie);
  });

  it('Dienstgrad in Gebrauch lässt sich nicht löschen', async () => {
    const { adminCookie } = await setup();
    const sdt = await t.rank('Sdt');
    const res = await t.send('DELETE', `/api/admin/ranks/${sdt.id}`, {}, adminCookie);
    expect(res.statusCode).toBe(409);
  });

  it('Branding: Name und Farben sind öffentlich, Icons werden erzeugt', async () => {
    const { adminCookie } = await setup();
    await t.send(
      'PUT',
      '/api/admin/branding',
      { appName: 'Zug 3', primaryColor: '#1E5BB3', secondaryColor: '#202020' },
      adminCookie,
    );
    const config = (await t.get('/api/config')).json();
    expect(config).toMatchObject({ branding: { appName: 'Zug 3', primaryColor: '#1E5BB3' } });
    const manifest = (await t.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ name: 'Zug 3', display: 'standalone' });
    const icon = await t.get('/icons/apple-touch-icon.png');
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-type']).toBe('image/png');
  });

  it('Personenliste: nur Angemeldete, in Admin-Reihenfolge', async () => {
    const { admin, kader, sdt, sdtCookie, adminCookie } = await setup();
    expect((await t.get('/api/people')).statusCode).toBe(401);
    await t.send(
      'PUT',
      '/api/admin/people/order',
      { ids: [sdt.id, admin.id, kader.id] },
      adminCookie,
    );
    const list = (await t.get('/api/people', sdtCookie)).json() as { id: string }[];
    expect(list.map((p) => p.id)).toEqual([sdt.id, admin.id, kader.id]);
  });

  it('Wer aus der Mannschaft einladen darf, kann trotzdem kein Kader einladen', async () => {
    const { sdt, sdtCookie, adminCookie } = await setup();
    await t.send(
      'PUT',
      `/api/admin/users/${sdt.id}/permissions`,
      { permissions: ['users.invite', 'people.editMannschaft'] },
      adminCookie,
    );
    const invite = async (short: string) =>
      (
        await t.post(
          '/api/invitations',
          { email: 'neu@example.ch', rankId: (await t.rank(short)).id },
          sdtCookie,
        )
      ).statusCode;
    expect(await invite('Lt')).toBe(403);
    expect(await invite('Gfr')).toBe(200);
    const other = await t.createUser('gfr@example.ch', { rank: 'Gfr' });
    const promote = await t.send(
      'PATCH',
      `/api/people/${other.id}`,
      { rankId: (await t.rank('Lt')).id },
      sdtCookie,
    );
    expect(promote.statusCode).toBe(403);
  });

  it('Profilbild: wird als WebP ohne Metadaten gespeichert, andere Dateien werden abgelehnt', async () => {
    const { sdt, sdtCookie } = await setup();
    const upload = (content: Buffer) =>
      t.app.inject({
        method: 'PUT',
        url: `/api/people/${sdt.id}/avatar`,
        headers: {
          'x-fwzug': '1',
          cookie: sdtCookie,
          'content-type': 'multipart/form-data; boundary=grenze',
        },
        payload: Buffer.concat([
          Buffer.from(
            '--grenze\r\nContent-Disposition: form-data; name="file"; filename="bild.jpg"\r\nContent-Type: image/jpeg\r\n\r\n',
          ),
          content,
          Buffer.from('\r\n--grenze--\r\n'),
        ]),
      });
    const jpeg = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#f00' },
    })
      .withExif({ IFD0: { Copyright: 'geheim' } })
      .jpeg()
      .toBuffer();
    const ok = await upload(jpeg);
    expect(ok.statusCode).toBe(200);
    const { avatarUrl } = ok.json() as { avatarUrl: string };
    expect((await t.get(avatarUrl)).statusCode).toBe(401);
    const image = await t.get(avatarUrl, sdtCookie);
    const meta = await sharp(image.rawPayload).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
    expect(meta.exif).toBeUndefined();

    expect((await upload(Buffer.from('<script>kein Bild</script>'))).statusCode).toBe(415);
  });

  it('Profilbild ausrichten: Ausschnitt beim Hochladen und später aus dem Original', async () => {
    const { sdt, sdtCookie, kaderCookie } = await setup();
    // Left half red, right half blue
    const half = (color: string) =>
      sharp({ create: { width: 300, height: 400, channels: 3, background: color } })
        .png()
        .toBuffer();
    const picture = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#000' },
    })
      .composite([
        { input: await half('#ff0000'), left: 0, top: 0 },
        { input: await half('#0000ff'), left: 300, top: 0 },
      ])
      .png()
      .toBuffer();
    const crop = JSON.stringify({ x: 0.5, y: 0.25, size: 0.5 });
    const res = await t.app.inject({
      method: 'PUT',
      url: `/api/people/${sdt.id}/avatar`,
      headers: {
        'x-fwzug': '1',
        cookie: sdtCookie,
        'content-type': 'multipart/form-data; boundary=grenze',
      },
      payload: Buffer.concat([
        Buffer.from(
          `--grenze\r\nContent-Disposition: form-data; name="crop"\r\n\r\n${crop}\r\n` +
            '--grenze\r\nContent-Disposition: form-data; name="file"; filename="b.png"\r\nContent-Type: image/png\r\n\r\n',
        ),
        picture,
        Buffer.from('\r\n--grenze--\r\n'),
      ]),
    });
    expect(res.statusCode).toBe(200);
    const colour = async (url: string) => {
      const raw = await sharp((await t.get(url, sdtCookie)).rawPayload)
        .raw()
        .toBuffer({ resolveWithObject: true });
      const at = (raw.info.width * 128 + 128) * raw.info.channels;
      return raw.data[at]! > 128 ? 'rot' : raw.data[at + 2]! > 128 ? 'blau' : 'anders';
    };
    expect(await colour((res.json() as { avatarUrl: string }).avatarUrl)).toBe('blau');

    const source = await t.get(`/api/people/${sdt.id}/avatar/source`, sdtCookie);
    expect(await sharp(source.rawPayload).metadata()).toMatchObject({ width: 600, height: 400 });
    expect((await t.get(`/api/people/${sdt.id}/avatar/source`, kaderCookie)).statusCode).toBe(200);
    const other = await t.createUser('gfr@example.ch', { rank: 'Gfr' });
    const gfrCookie = await t.login(other.email);
    expect((await t.get(`/api/people/${sdt.id}/avatar/source`, gfrCookie)).statusCode).toBe(403);

    const again = await t.send(
      'PUT',
      `/api/people/${sdt.id}/avatar/crop`,
      { x: 0, y: 0.25, size: 0.5 },
      sdtCookie,
    );
    expect(again.statusCode).toBe(200);
    expect(await colour((again.json() as { avatarUrl: string }).avatarUrl)).toBe('rot');
  });
});
