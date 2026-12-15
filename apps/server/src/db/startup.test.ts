import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { describeStartError, isNotReady } from './errors.js';

const base = { APP_SECRET: 'x'.repeat(32) };
const single = {
  ...base,
  DATABASE_HOST: 'db',
  POSTGRES_USER: 'fwzug',
  POSTGRES_DB: 'fwzug',
};

describe('Datenbank-Konfiguration', () => {
  it('verträgt Sonderzeichen im Passwort', () => {
    for (const password of ['Ab#1/x', 'a@b:c', '100%zz', 'ä ?&+']) {
      const { DATABASE_URL } = loadConfig({ ...single, POSTGRES_PASSWORD: password });
      const client = new pg.Client({ connectionString: DATABASE_URL });
      expect([client.host, client.port, client.user, client.password, client.database]).toEqual([
        'db',
        5432,
        'fwzug',
        password,
        'fwzug',
      ]);
    }
  });

  it('DATABASE_URL hat Vorrang, fehlende Werte werden genannt', () => {
    const DATABASE_URL = 'postgres://a:b@c/d';
    expect(loadConfig({ ...single, DATABASE_URL }).DATABASE_URL).toBe(DATABASE_URL);
    expect(() => loadConfig(single)).toThrow('POSTGRES_PASSWORD: fehlt');
  });
});

describe('Startfehler', () => {
  const wrapped = (code: string, message: string) =>
    new Error('Failed query: CREATE SCHEMA', {
      cause: Object.assign(new Error(message), { code }),
    });

  it('erkennt eine startende Datenbank auch im verpackten Fehler', () => {
    expect(isNotReady(wrapped('ECONNREFUSED', 'connect'))).toBe(true);
    expect(isNotReady(wrapped('28P01', 'password'))).toBe(false);
  });

  it('nennt den wahren Grund', () => {
    const text = describeStartError(wrapped('28P01', 'password authentication failed'));
    expect(text).toContain('password authentication failed (28P01)');
    expect(text).toContain('allerersten Start');
  });
});
