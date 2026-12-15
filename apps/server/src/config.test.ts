import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const base = { DATABASE_URL: 'postgres://u:p@db:5432/x', APP_SECRET: 'x'.repeat(32) };

describe('loadConfig', () => {
  it('setzt Standardwerte', () => {
    const c = loadConfig(base);
    expect(c.PORT).toBe(3000);
    expect(c.HOST).toBe('0.0.0.0');
    expect(c.NODE_ENV).toBe('production');
    expect(c.INITIAL_ADMIN_EMAIL).toBeUndefined();
  });

  it('normalisiert die Erst-Admin-Adresse', () => {
    const c = loadConfig({ ...base, INITIAL_ADMIN_EMAIL: 'Chef@Example.CH' });
    expect(c.INITIAL_ADMIN_EMAIL).toBe('chef@example.ch');
  });

  it('behandelt leere Werte als nicht gesetzt', () => {
    const c = loadConfig({ ...base, INITIAL_ADMIN_EMAIL: '  ', PUBLIC_URL: '' });
    expect(c.INITIAL_ADMIN_EMAIL).toBeUndefined();
    expect(c.PUBLIC_URL).toBeUndefined();
  });

  it('meldet fehlende und ungültige Werte verständlich', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, INITIAL_ADMIN_EMAIL: 'keine-mail' })).toThrow(
      /INITIAL_ADMIN_EMAIL/,
    );
    expect(() => loadConfig({ ...base, PORT: '99999' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...base, APP_SECRET: 'kurz' })).toThrow(/APP_SECRET/);
  });

  it('setzt Cookies nur in der Entwicklung ohne Secure', () => {
    expect(loadConfig(base).COOKIE_SECURE).toBe(true);
    expect(loadConfig({ ...base, NODE_ENV: 'development' }).COOKIE_SECURE).toBe(false);
    expect(
      loadConfig({ ...base, NODE_ENV: 'development', COOKIE_SECURE: 'true' }).COOKIE_SECURE,
    ).toBe(true);
  });
});
