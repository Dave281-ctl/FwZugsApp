import { describe, expect, it } from 'vitest';
import { twoYearsBefore } from './retention.js';
import { allowedUpdate, compareVersions } from './updates.js';

describe('Update-Regel', () => {
  const available = ['0.0.9', '0.0.10', '0.1.0', '0.2.1', '1.0.0'];
  it('wählt die höchste erlaubte Version', () => {
    expect(allowedUpdate('off', '0.0.8', available, [])).toBeNull();
    expect(allowedUpdate('patch', '0.0.8', available, [])).toBe('0.0.10');
    expect(allowedUpdate('minor', '0.0.8', available, [])).toBe('0.2.1');
    expect(allowedUpdate('all', '0.0.8', available, [])).toBe('1.0.0');
  });
  it('lässt misslungene und ältere aus', () => {
    expect(allowedUpdate('patch', '0.0.8', available, ['0.0.10'])).toBe('0.0.9');
    expect(allowedUpdate('patch', '0.0.10', available, [])).toBeNull();
    expect(allowedUpdate('all', '1.0.0', available, [])).toBeNull();
  });
  it('vergleicht Zahlen, nicht Text', () => {
    expect(compareVersions('0.0.10', '0.0.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });
});

it('zwei Jahre zurück, auch an Schalttagen', () => {
  expect(twoYearsBefore('2026-12-15')).toBe('2024-12-15');
  expect(twoYearsBefore('2028-02-29')).toBe('2026-03-01');
});
