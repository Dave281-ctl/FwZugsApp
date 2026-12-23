import { describe, expect, it } from 'vitest';
import { parseReleases } from './releases.js';

describe('Releases von GitHub', () => {
  it('nur veröffentlichte Versionen vX.Y.Z, aufsteigend', () => {
    const list = parseReleases([
      { tag_name: 'v0.0.10', html_url: 'https://x/10', published_at: '2026-12-24T08:00:00Z' },
      { tag_name: 'v0.0.9', html_url: 'https://x/9', published_at: null },
      { tag_name: 'v0.1.0', draft: true },
      { tag_name: 'v0.2.0-beta.1', prerelease: true },
      { tag_name: 'v0.3.0', prerelease: true },
      { tag_name: 'irgendwas' },
      {},
    ]);
    expect(list).toEqual([
      { version: '0.0.9', url: 'https://x/9', publishedAt: null },
      { version: '0.0.10', url: 'https://x/10', publishedAt: '2026-12-24T08:00:00Z' },
    ]);
  });

  it('eine unerwartete Antwort ist ein Fehler', () => {
    expect(() => parseReleases({ message: 'API rate limit exceeded' })).toThrow();
  });
});
