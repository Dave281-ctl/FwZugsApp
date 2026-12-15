import { describe, expect, it } from 'vitest';
import { absentUntil, quietUntil, readNotify } from './notifySettings.js';
import { isPushEndpoint } from './push.js';

const TZ = 'Europe/Zurich';
const quiet = (from: string, until: string, enabled = true) => ({ from, until, enabled });

describe('Nachtruhe', () => {
  const at = (iso: string, q = quiet('22:00', '06:30')) =>
    quietUntil(q, new Date(iso), TZ)?.toISOString() ?? null;

  it('über Mitternacht, mit den Grenzen', () => {
    expect(at('2026-12-15T20:59:00Z')).toBeNull(); // 21:59
    expect(at('2026-12-15T21:00:00Z')).toBe('2026-12-16T05:30:00.000Z');
    expect(at('2026-12-16T02:00:00Z')).toBe('2026-12-16T05:30:00.000Z');
    expect(at('2026-12-16T05:30:00Z')).toBeNull();
  });

  it('am gleichen Tag, ausgeschaltet oder leer', () => {
    expect(at('2026-12-15T12:00:00Z', quiet('12:00', '14:00'))).toBe('2026-12-15T13:00:00.000Z');
    expect(at('2026-12-15T22:00:00Z', quiet('22:00', '06:00', false))).toBeNull();
    expect(at('2026-12-15T22:00:00Z', quiet('08:00', '08:00'))).toBeNull();
  });

  it('endet in der Nacht der Zeitumstellung zur richtigen Uhrzeit', () => {
    expect(at('2027-03-27T22:00:00Z')).toBe('2027-03-28T04:30:00.000Z');
  });
});

describe('Ferien', () => {
  const days = (fromDay: string, toDay: string) => ({ fromDay, toDay });
  it('erster und letzter Tag zählen, anschliessende Ferien gehören zusammen', () => {
    const list = [days('2026-12-20', '2026-12-24'), days('2026-12-25', '2026-12-31')];
    expect(absentUntil(list, '2026-12-19')).toBeNull();
    expect(absentUntil(list, '2026-12-20')).toBe('2026-12-31');
    expect(absentUntil(list, '2026-12-31')).toBe('2026-12-31');
    expect(absentUntil(list, '2027-01-01')).toBeNull();
    expect(
      absentUntil(
        [days('2026-12-01', '2026-12-31'), days('2026-12-05', '2026-12-06')],
        '2026-12-10',
      ),
    ).toBe('2026-12-31');
  });
});

it('Vorgaben gelten auch bei ungültigen gespeicherten Werten', () => {
  expect(readNotify({ quiet: { from: 'abends' } }).quiet.from).toBe('22:00');
  expect(readNotify({ reminders: { dayBefore: null } }).types.message.push).toBe('all');
});

it('nur bekannte Push-Dienste', () => {
  expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
  expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
  expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
  for (const bad of [
    'http://fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    'https://fcm.googleapis.com.example.ch/x',
    'https://evilpush.apple.com/x',
    'https://a@web.push.apple.com/x',
    'https://localhost/x',
    'quatsch',
  ]) {
    expect(isPushEndpoint(bad), bad).toBe(false);
  }
});
