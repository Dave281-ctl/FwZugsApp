import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { buildApp, type AppOptions } from './app.js';
import { loadConfig } from './config.js';
import type { Db } from './db/client.js';

const logger = pino({ level: 'silent' });

function make(overrides: Partial<AppOptions> = {}) {
  return buildApp({
    logger,
    version: '1.2.3',
    ctx: {
      // These tests do not touch the database
      db: {} as Db,
      config: loadConfig({ DATABASE_URL: 'postgres://x', APP_SECRET: 's'.repeat(32) }),
      mailer: { send: async () => {} },
      push: { send: async () => {} },
    },
    checkDb: async () => {},
    ...overrides,
  });
}

function makeWebDir() {
  const dir = mkdtempSync(join(tmpdir(), 'fwzug-web-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>FwZugsApp</title>');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  return dir;
}

describe('GET /api/health', () => {
  it('meldet ok mit Version, wenn die DB erreichbar ist', async () => {
    const app = await make();
    const res = await app.inject('/api/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', version: '1.2.3', db: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('meldet 503, wenn die DB nicht erreichbar ist', async () => {
    const app = await make({
      checkDb: async () => {
        throw new Error('down');
      },
    });
    const res = await app.inject('/api/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 'error', db: 'error' });
  });
});

describe('Sicherheits-Header', () => {
  it('setzt CSP, HSTS, nosniff, Referrer- und Permissions-Policy', async () => {
    const app = await make();
    const res = await app.inject('/api/health');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['permissions-policy']).toContain('camera=()');
  });
});

describe('Web-App ausliefern', () => {
  it('liefert index.html für App-Routen (SPA) und 404 für unbekannte API-Pfade', async () => {
    const app = await make({ staticDir: makeWebDir() });

    const page = await app.inject('/termine/123');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('FwZugsApp');
    expect(page.headers['cache-control']).toBe('no-cache');

    const api = await app.inject('/api/gibt-es-nicht');
    expect(api.statusCode).toBe(404);
    expect(api.json()).toEqual({ error: 'Nicht gefunden' });
  });

  it('cached Assets mit Hash im Namen dauerhaft', async () => {
    const app = await make({ staticDir: makeWebDir() });
    const res = await app.inject('/assets/app-abc123.js');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('läuft ohne Web-App nur mit der API', async () => {
    const app = await make({ staticDir: join(tmpdir(), 'gibt-es-nicht') });
    const res = await app.inject('/');
    expect(res.statusCode).toBe(404);
  });
});
