import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Ctx } from '../context.js';
import {
  absences,
  attachments,
  chatReads,
  chats,
  events,
  messages,
  notificationDeliveries,
  notifications,
  pushSubscriptions,
  sessions,
  users,
  userSettings,
  type NotificationType,
} from '../db/schema.js';
import { accessibleChats, loadPersons, personsIn, type ChatRow } from './chats.js';
import { addDays, daysBetween, timeIn, todayIn, zonedToUtc } from './dates.js';
import { isOver, loadEvents, participantOf, personRef, type LoadedEvent } from './events.js';
import type { MessageRow } from './messages.js';
import { absentUntil, quietUntil, readNotify, type NotifySettings } from './notifySettings.js';
import { PushError, type PushPayload, type PushTarget } from './push.js';
import { getSetting } from './settings.js';
import { openTodosOf, type TodoRow } from './todos.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const TICK_MS = 10 * SECOND;
/** Whoever reads along right now does not need a push. */
const MESSAGE_PUSH_DELAY = 4 * SECOND;
/** Mails about messages only if they stay unread for a while. */
const MESSAGE_MAIL_DELAY = 10 * MINUTE;
/** Quick corrections of an event become one notification. */
const EVENT_DELAY = MINUTE;
/** Reminders that are older (the app was off) are no longer useful. */
const REMINDER_GRACE = 3 * HOUR;
const SUMMARY_TIME = '08:00';
const RETRY_DELAYS = [2 * SECOND, 10 * SECOND];

type Channel = 'push' | 'mail';
type Row = typeof notifications.$inferSelect;
type UserRow = typeof users.$inferSelect;
type PersonRef = ReturnType<typeof personRef>;

interface Device extends PushTarget {
  id: string;
  label: string;
}

interface Recipient {
  user: UserRow;
  settings: NotifySettings;
  absences: { fromDay: string; toDay: string }[];
  devices: Device[];
}

/** Plan 9.5: who gets the notification later. */
export interface Held {
  quiet: { at: Date; people: PersonRef[] }[];
  absent: { until: string; person: PersonRef }[];
}

interface Content {
  title: string;
  body: string;
  url: string;
  back: string;
  /** Mails go through other servers: no contents of chats in them. */
  mail?: { title: string; body: string };
  ttl?: number;
}

const name = (p: { firstName: string | null; lastName: string | null } | null | undefined) =>
  [p?.firstName, p?.lastName].filter(Boolean).join(' ') || 'Jemand';

const cut = (text: string, max: number) => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
};

const dayFormat = new Intl.DateTimeFormat('de-CH', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

const dayText = (day: string) => dayFormat.format(new Date(`${day}T12:00:00Z`)).replace('.,', ',');

/** «Morgen, 19:30 · Magazin» */
function whenAndWhere(e: LoadedEvent['event'], today: string): string {
  let when = 'noch ohne Datum';
  if (e.date) {
    const day =
      e.date === today ? 'Heute' : e.date === addDays(today, 1) ? 'Morgen' : dayText(e.date);
    when = e.startTime ? `${day}, ${e.startTime.slice(0, 5)}` : day;
  }
  return e.location ? `${when} · ${e.location}` : when;
}

/**
 * Push and mail (plan 9). Everything first goes into the table `notifications`; every few
 * seconds `tick` sends what is due. So nothing is lost when the app restarts.
 */
export class Notifier {
  /** Replaced by tests. */
  clock = () => new Date();

  private timer: NodeJS.Timeout | undefined;
  private soon: NodeJS.Timeout | undefined;
  private working: Promise<void> | null = null;

  constructor(
    private readonly ctx: Ctx,
    private readonly log: FastifyBaseLogger,
  ) {}

  start() {
    const run = () =>
      void this.tick().catch((err: unknown) =>
        this.log.error({ err }, 'Mitteilungen konnten nicht verarbeitet werden'),
      );
    this.timer = setInterval(run, TICK_MS);
    run();
  }

  async close() {
    clearInterval(this.timer);
    clearTimeout(this.soon);
    this.timer = undefined;
    await this.working?.catch(() => {});
  }

  // --- What happened ---

  /** Returns who is told later, for the hint to the sender. Never fails: the message is sent. */
  async message(chat: ChatRow, message: MessageRow): Promise<Held> {
    const held: Held = { quiet: [], absent: [] };
    try {
      const persons = (await personsIn(this.ctx, chat.id)).filter((p) => p.id !== message.authorId);
      const recipients = await this.recipients(persons.map((p) => p.id));
      const now = this.clock();
      const today = todayIn(this.ctx.config.TZ, now);
      const rows: (typeof notifications.$inferInsert)[] = [];
      for (const r of recipients) {
        const personal = chat.type === 'direct' || message.mentions.includes(r.user.id);
        const { push, mail } = r.settings.types.message;
        const wants = (s: typeof push) => s === 'all' || (s === 'mentions' && personal);
        const list: [Channel, boolean, number][] = [
          ['push', wants(push) && r.devices.length > 0, MESSAGE_PUSH_DELAY],
          ['mail', wants(mail), MESSAGE_MAIL_DELAY],
        ];
        const person = personRef(
          persons.find((p) => p.id === r.user.id) ?? { user: r.user, rank: null },
        );
        const away = absentUntil(r.absences, today);
        if (away) {
          held.absent.push({ until: away, person });
          continue; // the summary after the holidays mentions what is still unread
        }
        for (const [channel, wanted, delay] of list) {
          if (!wanted) continue;
          rows.push({
            userId: r.user.id,
            type: 'message',
            channel,
            groupKey: `chat:${chat.id}`,
            messageId: message.id,
            dueAt: new Date(now.getTime() + delay),
          });
        }
        const at = quietUntil(r.settings.quiet, now, this.ctx.config.TZ);
        if (at && list.some(([, wanted]) => wanted)) {
          const same = held.quiet.find((q) => q.at.getTime() === at.getTime());
          if (same) same.people.push(person);
          else held.quiet.push({ at, people: [person] });
        }
      }
      await this.enqueue(rows);
      this.kick(MESSAGE_PUSH_DELAY);
      held.quiet.sort((a, b) => a.at.getTime() - b.at.getTime());
    } catch (err) {
      this.log.error({ err }, 'Mitteilung zu einer Nachricht nicht vorbereitet');
    }
    return held;
  }

  /** After creating (before = null) or changing an event. */
  async eventSaved(actorId: string, eventId: string, before: LoadedEvent | null) {
    await this.guard(async () => {
      const { db, config } = this.ctx;
      const [e] = await loadEvents(db, config.TZ, eq(events.id, eventId));
      if (!e || isOver(e.event, todayIn(config.TZ, this.clock()))) return;
      const known = new Set(before?.participants.map((p) => p.user.id));
      const others = e.participants.filter((p) => p.user.id !== actorId);
      const added = others.filter((p) => !known.has(p.user.id));
      await this.eventRows(
        'invite',
        e,
        added.map((p) => p.user.id),
      );
      if (!before) return;

      const a = before.event;
      const b = e.event;
      const time =
        a.date !== b.date ||
        a.endDate !== b.endDate ||
        a.startTime !== b.startTime ||
        a.endTime !== b.endTime;
      if (!time && a.location === b.location) return;
      // Whoever declined may be able to come on the new date, but does not care about the place
      const concerned = others.filter(
        (p) => known.has(p.user.id) && (time || p.status !== 'abgemeldet'),
      );
      await this.eventRows(
        'changed',
        e,
        concerned.map((p) => p.user.id),
      );
    });
  }

  /** Call after deleting, with the event as it was. */
  async eventDeleted(actorId: string, e: LoadedEvent) {
    await this.guard(async () => {
      const today = todayIn(this.ctx.config.TZ, this.clock());
      if (isOver(e.event, today)) return;
      const concerned = e.participants.filter(
        (p) => p.user.id !== actorId && p.status !== 'abgemeldet',
      );
      await this.eventRows(
        'cancelled',
        e,
        concerned.map((p) => p.user.id),
      );
    });
  }

  /** After creating a ToDo or giving it to somebody else. */
  async todoAssigned(actorId: string, todo: TodoRow) {
    if (!todo.assigneeId || todo.assigneeId === actorId || todo.doneAt) return;
    const userId = todo.assigneeId;
    await this.guard(async () => {
      const now = this.clock();
      const [r] = await this.recipients([userId]);
      if (!r || absentUntil(r.absences, todayIn(this.ctx.config.TZ, now))) return;
      await this.enqueue(
        this.channels(r, r.settings.types.todo).map((channel) => ({
          userId,
          type: 'todo' as const,
          channel,
          groupKey: `todo:${todo.eventId}`,
          eventId: todo.eventId,
          data: { todo: todo.id },
          dueAt: new Date(now.getTime() + EVENT_DELAY),
        })),
      );
    });
  }

  /** Right away, regardless of quiet hours. Returns the number of devices. */
  async test(userId: string): Promise<number> {
    const [r] = await this.recipients([userId]);
    if (!r || r.devices.length === 0) return 0;
    const [row] = await this.ctx.db
      .insert(notifications)
      .values({
        userId,
        type: 'test',
        channel: 'push',
        groupKey: 'test',
        state: 'done',
        dueAt: this.clock(),
      })
      .returning();
    if (row) {
      await this.deliver(row, r, {
        title: 'Test-Mitteilung',
        body: 'Es klappt! So siehst du künftig neue Nachrichten und Termine.',
        url: '/ich/mitteilungen',
        back: '/ich',
      });
    }
    return r.devices.length;
  }

  // --- Queue ---

  private async guard(work: () => Promise<void>) {
    try {
      await work();
    } catch (err) {
      this.log.error({ err }, 'Mitteilung nicht vorbereitet');
    }
  }

  private async eventRows(
    type: 'invite' | 'changed' | 'cancelled',
    e: LoadedEvent,
    userIds: string[],
  ) {
    const now = this.clock();
    const today = todayIn(this.ctx.config.TZ, now);
    const setting = type === 'invite' ? 'invite' : 'changed';
    const rows = (await this.recipients(userIds))
      .filter((r) => !absentUntil(r.absences, today))
      .flatMap((r) =>
        this.channels(r, r.settings.types[setting]).map((channel) => ({
          userId: r.user.id,
          type,
          channel,
          groupKey: `event:${e.event.id}`,
          // The event itself is gone when it was cancelled
          eventId: type === 'cancelled' ? null : e.event.id,
          data:
            type === 'cancelled'
              ? { title: e.event.title, when: whenAndWhere(e.event, today), day: e.event.date }
              : null,
          dueAt: new Date(now.getTime() + EVENT_DELAY),
        })),
      );
    await this.enqueue(rows);
  }

  private channels(r: Recipient, wanted: { push: boolean; mail: boolean }): Channel[] {
    return [
      ...(wanted.push && r.devices.length > 0 ? (['push'] as const) : []),
      ...(wanted.mail ? (['mail'] as const) : []),
    ];
  }

  private async enqueue(rows: (typeof notifications.$inferInsert)[]) {
    if (rows.length > 0) await this.ctx.db.insert(notifications).values(rows).onConflictDoNothing();
  }

  private kick(delay: number) {
    if (!this.timer) return;
    clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.tick().catch(() => {}), delay + 200);
  }

  /** Active persons with everything needed to decide how to reach them. */
  private async recipients(ids: string[]): Promise<Recipient[]> {
    if (ids.length === 0) return [];
    const { db } = this.ctx;
    const [people, away, devices] = await Promise.all([
      db
        .select({ user: users, notify: userSettings.notify })
        .from(users)
        .leftJoin(userSettings, eq(userSettings.userId, users.id))
        // Contacts without login are never notified
        .where(and(inArray(users.id, ids), eq(users.isActive, true), eq(users.hasLogin, true))),
      db.select().from(absences).where(inArray(absences.userId, ids)),
      db
        .select({ push: pushSubscriptions, userId: sessions.userId, label: sessions.deviceLabel })
        .from(pushSubscriptions)
        .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
        .where(
          and(
            inArray(sessions.userId, ids),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, sql`now()`),
          ),
        ),
    ]);
    return people.map(({ user, notify }) => ({
      user,
      settings: readNotify(notify),
      absences: away.filter((a) => a.userId === user.id),
      devices: devices
        .filter((d) => d.userId === user.id)
        .map(({ push, label }) => ({
          id: push.id,
          label,
          endpoint: push.endpoint,
          p256dh: push.p256dh,
          auth: push.auth,
        })),
    }));
  }

  // --- Sending ---

  /** Plans reminders and sends everything that is due. Never runs twice at the same time. */
  async tick() {
    if (this.working) return this.working;
    this.working = this.work().finally(() => (this.working = null));
    return this.working;
  }

  private async work() {
    await this.planReminders();
    await this.planSummaries();
    const { db } = this.ctx;
    const due = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.state, 'pending'), lte(notifications.dueAt, this.clock())))
      .orderBy(asc(notifications.dueAt))
      .limit(1000);
    const groups = new Map<string, Row>();
    for (const row of due) {
      const key = `${row.userId} ${row.channel} ${row.groupKey}`;
      if (!groups.has(key)) groups.set(key, row);
    }
    for (const row of groups.values()) {
      try {
        await this.process(row);
      } catch (err) {
        this.log.error({ err }, 'Mitteilung nicht verschickt');
        await db
          .update(notifications)
          .set({ state: 'skipped' })
          .where(eq(notifications.id, row.id));
      }
    }
  }

  private async process(first: Row) {
    const { db, config } = this.ctx;
    const now = this.clock();
    const sameGroup = and(
      eq(notifications.userId, first.userId),
      eq(notifications.channel, first.channel),
      eq(notifications.groupKey, first.groupKey),
      eq(notifications.state, 'pending'),
    );
    const [r] = await this.recipients([first.userId]);
    const until = r ? quietUntil(r.settings.quiet, now, config.TZ) : null;
    if (until) {
      await db.update(notifications).set({ dueAt: until }).where(sameGroup);
      return;
    }
    // Claimed before sending: after a crash rather one missing than the same one again and again
    const rows = await db
      .update(notifications)
      .set({ state: 'skipped' })
      .where(sameGroup)
      .returning();
    const last = rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);
    if (!r || !last) return;
    const away = absentUntil(r.absences, todayIn(config.TZ, now));
    if (away || (first.channel === 'push' && r.devices.length === 0)) return;
    const content = await this.content(r, rows, last);
    if (!content) return;
    await db.update(notifications).set({ state: 'done' }).where(eq(notifications.id, last.id));
    await this.deliver(last, r, content);
  }

  private async content(r: Recipient, rows: Row[], last: Row): Promise<Content | null> {
    const { TZ } = this.ctx.config;
    const today = todayIn(TZ, this.clock());
    switch (last.type as NotificationType) {
      case 'message':
        return this.messageContent(r, rows);
      case 'cancelled': {
        const day = last.data?.day;
        if (typeof day === 'string' && day < today) return null;
        return {
          title: `Abgesagt: ${String(last.data?.title)}`,
          body: String(last.data?.when),
          url: '/termine',
          back: '/termine',
        };
      }
      case 'summary':
        return {
          title: 'Willkommen zurück!',
          body: String(last.data?.text),
          url: '/termine',
          back: '/termine',
        };
      case 'test':
        return null;
      case 'todo':
        return this.todoContent(r, rows);
      default: {
        const [e] = await loadEvents(this.ctx.db, TZ, eq(events.id, last.eventId ?? ''));
        const mine = e && participantOf(e, r.user.id);
        if (!e || !mine || isOver(e.event, today)) return null;
        const body = whenAndWhere(e.event, today);
        const link = { url: `/termine/${e.event.id}`, back: '/termine' };
        if (last.type === 'reminder') {
          const start = startOf(e, TZ);
          const moved = last.data?.date !== e.event.date || last.data?.time !== e.event.startTime;
          const left = start ? start.getTime() - this.clock().getTime() : DAY;
          if (mine.status === 'abgemeldet' || moved || left <= 0) return null;
          return { title: e.event.title, body, ...link, ttl: Math.ceil(left / SECOND) };
        }
        // Changed before the invitation went out: for this person it is simply new
        const isNew = rows.some((x) => x.type === 'invite');
        return {
          title: `${isNew ? 'Neuer Termin' : 'Termin geändert'}: ${e.event.title}`,
          body,
          ...link,
        };
      }
    }
  }

  private async todoContent(r: Recipient, rows: Row[]): Promise<Content | null> {
    const viewer = (await loadPersons(this.ctx.db)).find((p) => p.id === r.user.id);
    if (!viewer) return null;
    // Still open, still assigned to this person and visible
    const ids = new Set(rows.map((x) => x.data?.todo));
    const open = (await openTodosOf(this.ctx, viewer)).filter((x) => ids.has(x.todo.id));
    const first = open[0];
    if (!first) return null;
    const due = first.todo.dueDate;
    const more = open.length > 1;
    return {
      title: more ? `${open.length} neue ToDos` : `Neues ToDo: ${first.todo.text}`,
      body: due && !more ? `bis ${dayText(due)} · ${first.event.title}` : first.event.title,
      url: more ? `/termine/${first.event.id}` : `/termine/${first.event.id}/todo/${first.todo.id}`,
      back: '/termine',
    };
  }

  private async messageContent(r: Recipient, rows: Row[]): Promise<Content | null> {
    const { db, config } = this.ctx;
    if (!(await getSetting(db, 'modules')).chat) return null;
    const ids = rows.flatMap((x) => x.messageId ?? []);
    const open = await db
      .select({
        message: messages,
        author: { firstName: users.firstName, lastName: users.lastName },
        files: sql<number>`(select count(*)::int from ${attachments} where ${attachments.messageId} = ${messages.id})`,
        images: sql<number>`(select count(*)::int from ${attachments} where ${attachments.messageId} = ${messages.id} and ${attachments.isImage})`,
      })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.authorId))
      .leftJoin(
        chatReads,
        and(eq(chatReads.chatId, messages.chatId), eq(chatReads.userId, r.user.id)),
      )
      .where(
        and(
          inArray(messages.id, ids),
          isNull(messages.deletedAt),
          or(isNull(chatReads.lastReadSeq), gt(messages.seq, chatReads.lastReadSeq)),
        ),
      )
      .orderBy(asc(messages.seq));
    const newest = open.at(-1);
    if (!newest) return null; // read or deleted in the meantime
    const { message, author } = newest;
    if (!(await personsIn(this.ctx, message.chatId)).some((p) => p.id === r.user.id)) return null;
    const [chat] = await db.select().from(chats).where(eq(chats.id, message.chatId));
    if (!chat) return null;

    let title: string;
    if (chat.type === 'direct') title = name(author);
    else if (chat.type === 'zug') title = 'Zug-Chat';
    else if (chat.type === 'kader') title = 'Kader-Chat';
    else if (chat.type === 'group') title = chat.name ?? 'Gruppe';
    else {
      const [e] = await loadEvents(db, config.TZ, eq(events.id, chat.eventId ?? ''));
      title = e?.event.title ?? 'Termin';
    }
    const text =
      message.kind === 'poll'
        ? `📊 ${message.text}`
        : message.text ||
          (message.kind === 'event'
            ? '📅 Termin'
            : newest.images > 0
              ? newest.images > 1
                ? `📷 ${newest.images} Fotos`
                : '📷 Foto'
              : newest.files > 1
                ? `📎 ${newest.files} Dateien`
                : '📎 Datei');
    // The parent only if this person may open it (the Termin-Kader may not)
    const parent = chat.parentChatId;
    const parentOpen =
      parent && (await personsIn(this.ctx, parent)).some((p) => p.id === r.user.id);
    return {
      title: open.length > 1 ? `${title} (${open.length} neue)` : title,
      body: cut(chat.type === 'direct' ? text : `${author?.firstName ?? 'Jemand'}: ${text}`, 300),
      url: `/chats/${chat.id}`,
      back: parentOpen ? `/chats/${parent}` : '/chats',
      mail: {
        title:
          open.length > 1
            ? `${open.length} neue Nachrichten in «${chat.type === 'direct' ? `Chat mit ${title}` : title}»`
            : `Neue Nachricht von ${name(author)}`,
        body: chat.type === 'direct' ? 'In eurem Einzelchat.' : `In «${title}».`,
      },
    };
  }

  private async deliver(row: Row, r: Recipient, content: Content) {
    const { db, config, mailer } = this.ctx;
    if (row.channel === 'mail') {
      const to = r.user.email;
      if (!to) return;
      const { appName } = await getSetting(db, 'branding');
      const base = config.PUBLIC_URL?.replace(/\/$/, '');
      const { title, body } = content.mail ?? content;
      const text = [
        title,
        body,
        ...(base
          ? ['', `Öffnen: ${base}${content.url}`, '', `Mails abstellen: ${base}/ich/mitteilungen`]
          : []),
      ].join('\n');
      await this.record(row, 'Mail', () =>
        mailer.send({ to, subject: `${title} – ${appName}`, text }),
      );
      return;
    }
    await Promise.all(
      r.devices.map((device) =>
        this.record(row, device.label, async (id) => {
          const payload: PushPayload = {
            id,
            title: cut(content.title, 120),
            body: content.body,
            url: content.url,
            back: content.back,
            tag: row.groupKey,
          };
          await this.push(device, JSON.stringify(payload), content.ttl ?? 24 * 60 * 60);
        }),
      ),
    );
  }

  /** Every attempt is visible for the admin (plan 9.6). */
  private async record(row: Row, device: string, send: (id: string) => Promise<void>) {
    const { db } = this.ctx;
    const [delivery] = await db
      .insert(notificationDeliveries)
      .values({ notificationId: row.id, device })
      .returning({ id: notificationDeliveries.id });
    if (!delivery) return;
    const mine = and(
      eq(notificationDeliveries.id, delivery.id),
      // The device may have confirmed already
      eq(notificationDeliveries.status, 'sending'),
    );
    try {
      await send(delivery.id);
      await db.update(notificationDeliveries).set({ status: 'sent' }).where(mine);
    } catch (err) {
      const error =
        err instanceof PushError
          ? err.message
          : `Mail nicht verschickt (${(err as { code?: string }).code ?? 'Fehler'}).`;
      await db.update(notificationDeliveries).set({ status: 'failed', error }).where(mine);
    }
  }

  private async push(device: Device, payload: string, ttl: number) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.ctx.push.send(device, payload, ttl);
      } catch (err) {
        if (err instanceof PushError && err.gone) {
          await this.ctx.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
        }
        const delay = RETRY_DELAYS[attempt];
        if (!(err instanceof PushError) || !err.temporary || delay === undefined || !this.timer) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  // --- Reminders (plan 9.2) and the summary after holidays (plan 9.4) ---

  private async planReminders() {
    const { db, config } = this.ctx;
    const now = this.clock();
    const today = todayIn(config.TZ, now);
    const upcoming = await loadEvents(
      db,
      config.TZ,
      and(gte(events.date, today), lte(events.date, addDays(today, 4))),
    );
    if (upcoming.length === 0) return;
    const ids = [...new Set(upcoming.flatMap((e) => e.participants.map((p) => p.user.id)))];
    const recipients = new Map((await this.recipients(ids)).map((r) => [r.user.id, r]));
    const rows: (typeof notifications.$inferInsert)[] = [];
    for (const e of upcoming) {
      const { date, startTime } = e.event;
      if (!date) continue;
      const start = startOf(e, config.TZ);
      for (const p of e.participants) {
        const r = recipients.get(p.user.id);
        // Official events count as «dabei» until someone declines, others need a yes
        const comes = e.category.official ? p.status !== 'abgemeldet' : p.status === 'dabei';
        if (!r || !comes || absentUntil(r.absences, today)) continue;
        const { dayBefore, hoursBefore } = r.settings.reminders;
        const times: [string, Date][] = [];
        if (dayBefore) times.push(['day', zonedToUtc(addDays(date, -1), dayBefore, config.TZ)]);
        if (hoursBefore && start) {
          times.push(['hours', new Date(start.getTime() - hoursBefore * HOUR)]);
        }
        for (const [kind, at] of times) {
          const age = now.getTime() - at.getTime();
          if (age < 0 || age > REMINDER_GRACE) continue;
          // Planned at short notice: the invitation just told the same
          if (e.event.createdAt > at || (start && start <= now)) continue;
          for (const channel of this.channels(r, r.settings.types.reminder)) {
            rows.push({
              userId: r.user.id,
              type: 'reminder',
              channel,
              groupKey: `reminder:${e.event.id}`,
              dedupeKey: [kind, channel, e.event.id, r.user.id, date, startTime ?? ''].join(' '),
              eventId: e.event.id,
              data: { date, time: startTime },
              dueAt: now,
            });
          }
        }
      }
    }
    await this.enqueue(rows);
  }

  private async planSummaries() {
    const { db, config } = this.ctx;
    const now = this.clock();
    const today = todayIn(config.TZ, now);
    if (timeIn(config.TZ, now) < SUMMARY_TIME) return;
    const ended = await db
      .select()
      .from(absences)
      .where(and(lt(absences.toDay, today), isNull(absences.summarizedAt)));
    for (const r of await this.recipients([...new Set(ended.map((a) => a.userId))])) {
      if (absentUntil(r.absences, today)) continue;
      const mine = ended.filter((a) => a.userId === r.user.id);
      await db
        .update(absences)
        .set({ summarizedAt: now })
        .where(
          inArray(
            absences.id,
            mine.map((a) => a.id),
          ),
        );
      if (mine.every((a) => daysBetween(a.toDay, today) > 7)) continue;
      const text = await this.openThings(r.user.id, today);
      if (!text) continue;
      await this.enqueue([
        {
          userId: r.user.id,
          type: 'summary',
          channel: r.devices.length > 0 ? 'push' : 'mail',
          groupKey: 'summary',
          data: { text },
          dueAt: now,
        },
      ]);
    }
  }

  /** What is important and still open; null if nothing is. */
  private async openThings(userId: string, today: string): Promise<string | null> {
    const { db, config } = this.ctx;
    const upcoming = await loadEvents(
      db,
      config.TZ,
      or(
        gte(sql`coalesce(${events.endDate}, ${events.date})`, today),
        and(isNull(events.date), gte(events.relevantUntil, today)),
      ),
    );
    const undecided = upcoming.filter((e) => participantOf(e, userId)?.status === 'offen').length;
    let mentioned = 0;
    const viewer = (await loadPersons(db)).find((p) => p.id === userId);
    const todos = viewer ? (await openTodosOf(this.ctx, viewer)).length : 0;
    if (viewer && (await getSetting(db, 'modules')).chat) {
      const open = [...(await accessibleChats(this.ctx, viewer)).keys()];
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .leftJoin(
          chatReads,
          and(eq(chatReads.chatId, messages.chatId), eq(chatReads.userId, userId)),
        )
        .where(
          and(
            inArray(messages.chatId, open),
            isNull(messages.deletedAt),
            sql`${messages.mentions} @> ${JSON.stringify([userId])}::jsonb`,
            sql`${messages.seq} > coalesce(${chatReads.lastReadSeq}, 0)`,
          ),
        );
      mentioned = row?.count ?? 0;
    }
    const parts = [
      undecided > 0 ? `${undecided} ${undecided === 1 ? 'Termin' : 'Termine'} ohne Antwort` : '',
      todos > 0 ? `${todos} ${todos === 1 ? 'ToDo' : 'ToDos'}` : '',
      mentioned > 0
        ? `${mentioned} ungelesene ${mentioned === 1 ? 'Erwähnung' : 'Erwähnungen'}`
        : '',
    ].filter(Boolean);
    return parts.length > 0 ? `Noch offen: ${parts.join(' · ')}` : null;
  }
}

const DAY = 24 * HOUR;

function startOf(e: LoadedEvent, timeZone: string): Date | null {
  const { date, startTime } = e.event;
  return date && startTime ? zonedToUtc(date, startTime, timeZone) : null;
}

declare module 'fastify' {
  interface FastifyInstance {
    notifier: Notifier;
  }
}
