import { and, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { WebSocket } from 'ws';
import type { Ctx } from '../context.js';
import { sessions } from '../db/schema.js';
import { personsIn } from './chats.js';

/**
 * Live updates (plan 2). Only says *what* changed, never the content: the app then
 * loads it through the normal API, where all access rules apply.
 */
export type LiveEvent =
  | { type: 'message'; chatId: string; messageId: string }
  | { type: 'update'; chatId: string; messageId: string }
  | { type: 'read'; chatId: string; userId: string; seq: number }
  | { type: 'chats' }
  | { type: 'attendance'; eventId: string };

interface Client {
  socket: WebSocket;
  userId: string;
  sessionId: string;
  alive: boolean;
}

const HEARTBEAT_MS = 30_000;

export class Live {
  private readonly clients = new Set<Client>();
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly ctx: Ctx) {
    this.timer = setInterval(() => void this.heartbeat().catch(() => {}), HEARTBEAT_MS);
    this.timer.unref();
  }

  add(socket: WebSocket, userId: string, sessionId: string) {
    const client: Client = { socket, userId, sessionId, alive: true };
    this.clients.add(client);
    socket.on('pong', () => (client.alive = true));
    socket.on('close', () => this.clients.delete(client));
    socket.on('error', () => socket.terminate());
    // The app only listens; changes go through the API
    socket.on('message', () => {});
  }

  /** Sends to everyone who can read the chat right now. */
  async toChat(chatId: string, event: LiveEvent) {
    if (this.clients.size === 0) return;
    const ids = (await personsIn(this.ctx, chatId)).map((p) => p.id);
    this.toUsers(ids, event);
  }

  toUsers(userIds: string[], event: LiveEvent) {
    const ids = new Set(userIds);
    const data = JSON.stringify(event);
    for (const c of this.clients) {
      if (ids.has(c.userId) && c.socket.readyState === c.socket.OPEN) c.socket.send(data);
    }
  }

  /** Drops dead connections and devices that were logged out in the meantime. */
  async heartbeat() {
    if (this.clients.size === 0) return;
    const valid = new Set(
      (
        await this.ctx.db
          .select({ id: sessions.id })
          .from(sessions)
          .where(
            and(
              inArray(sessions.id, [...new Set([...this.clients].map((c) => c.sessionId))]),
              isNull(sessions.revokedAt),
              gt(sessions.expiresAt, sql`now()`),
            ),
          )
      ).map((s) => s.id),
    );
    for (const c of this.clients) {
      if (!valid.has(c.sessionId)) c.socket.close(4401, 'abgemeldet');
      else if (!c.alive) c.socket.terminate();
      else {
        c.alive = false;
        c.socket.ping();
      }
    }
  }

  close() {
    clearInterval(this.timer);
    for (const c of this.clients) c.socket.terminate();
    this.clients.clear();
  }
}
