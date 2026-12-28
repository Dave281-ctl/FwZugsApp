import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, isRealDate, nextBirthday, todayIn, zonedToUtc } from './dates.js';
import {
  sortForList,
  urgencyOf,
  type CategoryRow,
  type EventRow,
  type LoadedEvent,
} from './events.js';
import { buildCalendar } from './ical.js';

const TZ = 'Europe/Zurich';

const event = (e: Partial<EventRow>): EventRow => ({
  id: '00000000-0000-4000-8000-000000000001',
  categoryId: 'c',
  title: 'Übung',
  subtitle: null,
  location: null,
  date: null,
  endDate: null,
  startTime: null,
  endTime: null,
  relevantFrom: null,
  relevantUntil: null,
  inviteKader: true,
  inviteMannschaft: true,
  personal: false,
  kaderNotes: null,
  planningStatusId: null,
  planningChangedBy: null,
  planningChangedAt: null,
  createdBy: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...e,
});
const category = { name: 'Zugsübung', official: true } as CategoryRow;
const loaded = (e: Partial<EventRow>): LoadedEvent => ({
  event: event(e),
  category,
  overrides: new Map(),
  participants: [],
  planning: null,
});

describe('Datum', () => {
  it('rechnet Ortszeit mit Sommer- und Winterzeit um', () => {
    expect(zonedToUtc('2027-01-15', '19:30', TZ).toISOString()).toBe('2027-01-15T18:30:00.000Z');
    expect(zonedToUtc('2027-07-15', '19:30', TZ).toISOString()).toBe('2027-07-15T17:30:00.000Z');
    // Day of the change to summer time (28.3.2027, 02:00 -> 03:00)
    expect(zonedToUtc('2027-03-28', '01:30', TZ).toISOString()).toBe('2027-03-28T00:30:00.000Z');
    expect(zonedToUtc('2027-03-28', '03:30', TZ).toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });

  it('kennt «heute» in der Schweiz, auch kurz nach Mitternacht', () => {
    expect(todayIn(TZ, new Date('2027-07-14T22:30:00Z'))).toBe('2027-07-15');
  });

  it('rechnet mit Tagen und erkennt ungültige Daten', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2);
    expect(isRealDate('2027-02-29')).toBe(false);
  });
});

describe('Terminliste', () => {
  it('markiert Termine ohne Datum ab 7 Tagen als wichtig, ab 3 Tagen als dringend', () => {
    const until = (relevantUntil: string) => urgencyOf(event({ relevantUntil }), '2027-03-01');
    expect(until('2027-03-09')).toBeNull();
    expect(until('2027-03-08')).toBe('wichtig');
    expect(until('2027-03-05')).toBe('wichtig');
    expect(until('2027-03-04')).toBe('dringend');
    expect(urgencyOf(event({ date: '2027-03-01' }), '2027-03-01')).toBeNull();
  });

  it('sortiert: heute, ohne Datum (dringendste zuerst), kommende', () => {
    const list = [
      loaded({ title: 'in einer Woche', date: '2027-03-08' }),
      loaded({ title: 'offen spät', relevantFrom: '2027-02-01', relevantUntil: '2027-04-01' }),
      loaded({ title: 'heute Abend', date: '2027-03-01', startTime: '19:30:00' }),
      loaded({ title: 'offen bald', relevantFrom: '2027-02-01', relevantUntil: '2027-03-03' }),
      loaded({ title: 'Kurs seit gestern', date: '2027-02-28', endDate: '2027-03-02' }),
      loaded({ title: 'morgen', date: '2027-03-02' }),
    ];
    expect(sortForList(list, '2027-03-01').map((e) => e.event.title)).toEqual([
      'Kurs seit gestern',
      'heute Abend',
      'offen bald',
      'offen spät',
      'morgen',
      'in einer Woche',
    ]);
  });
});

describe('Kalender-Abo', () => {
  const build = (e: Partial<EventRow>) =>
    buildCalendar('Zug 1', [{ event: event(e), category }], {
      timeZone: TZ,
      baseUrl: 'https://zug.example.ch',
    });

  it('schreibt Zeiten in UTC und maskiert Sonderzeichen', () => {
    const ics = build({
      title: 'Übung; Brand, gross',
      date: '2027-07-15',
      startTime: '19:30:00',
      endTime: '21:30:00',
    });
    expect(ics).toContain('DTSTART:20270715T173000Z\r\nDTEND:20270715T193000Z');
    expect(ics).toContain(String.raw`SUMMARY:Übung\; Brand\, gross`);
  });

  it('behandelt ganztägige Termine und ein Ende nach Mitternacht', () => {
    expect(build({ date: '2027-03-05', endDate: '2027-03-06' })).toContain(
      'DTSTART;VALUE=DATE:20270305\r\nDTEND;VALUE=DATE:20270307',
    );
    expect(build({ date: '2027-01-05', startTime: '20:00:00', endTime: '01:00:00' })).toContain(
      'DTEND:20270106T000000Z',
    );
  });

  it('bricht lange Zeilen nach höchstens 75 Bytes um', () => {
    const ics = build({ title: 'Ü'.repeat(100), date: '2027-03-05' });
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(ics.replaceAll('\r\n ', '')).toContain('Ü'.repeat(100));
  });

  it('nächster Geburtstag, auch am 29. Februar', () => {
    expect(nextBirthday('1990-05-10', '2026-05-10')).toBe('2026-05-10');
    expect(nextBirthday('1990-05-10', '2026-05-11')).toBe('2027-05-10');
    expect(nextBirthday('1990-12-31', '2026-12-23')).toBe('2026-12-31');
    expect(nextBirthday('2000-02-29', '2026-01-01')).toBe('2026-02-28');
    expect(nextBirthday('2000-02-29', '2027-03-01')).toBe('2028-02-29');
  });
});
