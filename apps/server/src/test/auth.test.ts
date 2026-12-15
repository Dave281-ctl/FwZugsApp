import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, loginCodes } from '../db/schema.js';
import { cookieOf, createTestContext, TEST_DB_URL, type TestContext } from './helpers.js';

describe.skipIf(!TEST_DB_URL)('Login per Code', () => {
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

  it('meldet mit dem Mail-Code an und setzt ein sicheres Sitzungs-Cookie', async () => {
    await t.createUser('max@example.ch');
    await t.post('/api/auth/request-code', { email: 'Max@Example.ch' });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.mails).toHaveLength(1);
    const code = t.mails[0]?.subject.slice(0, 6) ?? '';
    expect(code).toMatch(/^\d{6}$/);

    // The code is only stored as hash
    const [stored] = await t.db.select().from(loginCodes);
    expect(stored?.codeHash).not.toContain(code);

    const res = await t.post('/api/auth/verify', { email: 'max@example.ch', code });
    expect(res.statusCode).toBe(200);
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Lax/);

    const me = await t.get('/api/me', cookieOf(res));
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email: 'max@example.ch', group: 'mannschaft' });
  });

  it('antwortet für unbekannte Adressen gleich und sendet keine Mail', async () => {
    const res = await t.post('/api/auth/request-code', { email: 'niemand@example.ch' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.mails).toHaveLength(0);
  });

  it('sperrt den Code nach 5 Fehlversuchen und protokolliert sie', async () => {
    await t.createUser('max@example.ch');
    await t.post('/api/auth/request-code', { email: 'max@example.ch' });
    await new Promise((r) => setTimeout(r, 10));
    const code = t.mails[0]?.subject.slice(0, 6) ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await t.post('/api/auth/verify', { email: 'max@example.ch', code: wrong });
      expect(res.statusCode).toBe(400);
    }
    const res = await t.post('/api/auth/verify', { email: 'max@example.ch', code });
    expect(res.statusCode).toBe(400);
    const failed = await t.db.select().from(auditLog).where(eq(auditLog.action, 'login.failed'));
    expect(failed).toHaveLength(6);
  });

  it('hält die Grenze auch bei gleichzeitigen Versuchen ein', async () => {
    await t.createUser('max@example.ch');
    await t.post('/api/auth/request-code', { email: 'max@example.ch' });
    await new Promise((r) => setTimeout(r, 10));
    const code = t.mails[0]?.subject.slice(0, 6) ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    await Promise.all(
      Array.from({ length: 12 }, () =>
        t.post('/api/auth/verify', { email: 'max@example.ch', code: wrong }),
      ),
    );
    const [entry] = await t.db.select().from(loginCodes);
    expect(entry?.attempts).toBe(5);
  });

  it('verschickt höchstens 3 Codes in 15 Minuten pro Adresse', async () => {
    await t.createUser('max@example.ch');
    for (let i = 0; i < 5; i++) await t.post('/api/auth/request-code', { email: 'max@example.ch' });
    await new Promise((r) => setTimeout(r, 10));
    expect(t.mails).toHaveLength(3);
  });

  it('lässt deaktivierte Personen nicht herein', async () => {
    const user = await t.createUser('max@example.ch');
    const cookie = await t.login('max@example.ch');
    const admin = await t.createUser('chef@example.ch', { isAdmin: true, rank: 'Oblt' });
    const adminCookie = await t.login(admin.email);
    const res = await t.send('PATCH', `/api/people/${user.id}`, { isActive: false }, adminCookie);
    expect(res.statusCode).toBe(200);
    expect((await t.get('/api/me', cookie)).statusCode).toBe(401);
    await expect(t.login('max@example.ch')).rejects.toThrow(/Kein Code/);
  });

  it('meldet ab und beendet die Sitzung', async () => {
    await t.createUser('max@example.ch');
    const cookie = await t.login('max@example.ch');
    await t.post('/api/auth/logout', {}, cookie);
    expect((await t.get('/api/me', cookie)).statusCode).toBe(401);
  });

  it('weist ändernde Anfragen ohne CSRF-Header oder von fremder Herkunft ab', async () => {
    const noHeader = await t.app.inject({
      method: 'POST',
      url: '/api/auth/request-code',
      payload: { email: 'max@example.ch' },
    });
    expect(noHeader.statusCode).toBe(403);
    const foreign = await t.app.inject({
      method: 'POST',
      url: '/api/auth/request-code',
      payload: { email: 'max@example.ch' },
      headers: { 'x-fwzug': '1', origin: 'https://boese.example.com' },
    });
    expect(foreign.statusCode).toBe(403);
  });

  it('zeigt die eigenen Geräte und meldet sie einzeln ab', async () => {
    await t.createUser('max@example.ch');
    const phone = await t.login('max@example.ch');
    const laptop = await t.login('max@example.ch');
    const list = (await t.get('/api/me/devices', laptop)).json() as {
      id: string;
      current: boolean;
    }[];
    expect(list).toHaveLength(2);
    const other = list.find((d) => !d.current);
    await t.post(`/api/me/devices/${other?.id}/logout`, {}, laptop);
    expect((await t.get('/api/me', phone)).statusCode).toBe(401);
    expect((await t.get('/api/me', laptop)).statusCode).toBe(200);
  });
});

describe.skipIf(!TEST_DB_URL)('Rate-Limit pro IP', () => {
  it('blockiert nach 10 Code-Anfragen in 15 Minuten', async () => {
    const t = await createTestContext({ rateLimit: true });
    await t.reset();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push(
        (await t.post('/api/auth/request-code', { email: `x${i}@example.ch` })).statusCode,
      );
    }
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
    await t.app.close();
    await t.pool.end();
  });
});
