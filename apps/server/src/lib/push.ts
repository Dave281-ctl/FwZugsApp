import { eq } from 'drizzle-orm';
import * as webpush from 'web-push';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { settings } from '../db/schema.js';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What the service worker gets (apps/web/public/sw.js). Encrypted for the device. */
export interface PushPayload {
  id: string;
  title: string;
  body: string;
  url: string;
  /** Page that «back» leads to. */
  back: string;
  tag: string;
}

export class PushError extends Error {
  constructor(
    message: string,
    /** The subscription no longer exists. */
    readonly gone: boolean,
    /** Worth another try. */
    readonly temporary: boolean,
  ) {
    super(message);
  }
}

export interface PushSender {
  send(target: PushTarget, payload: string, ttlSeconds: number): Promise<void>;
}

/** The addresses come from the devices: only known push services may be contacted (SSRF). */
const PUSH_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', 'web.push.apple.com'];
const PUSH_DOMAINS = ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'];

export function isPushEndpoint(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, port, username } = new URL(value);
  return (
    protocol === 'https:' &&
    port === '' &&
    username === '' &&
    (PUSH_HOSTS.includes(hostname) || PUSH_DOMAINS.some((d) => hostname.endsWith(d)))
  );
}

interface Vapid {
  publicKey: string;
  privateKey: string;
}

/** Created once and kept: with new keys every device would have to subscribe again. */
export async function vapidKeys(db: Db): Promise<Vapid> {
  const read = async () =>
    (await db.select().from(settings).where(eq(settings.key, 'vapid')))[0]?.value as
      Vapid | undefined;
  const stored = await read();
  if (stored) return stored;
  await db
    .insert(settings)
    .values({ key: 'vapid', value: webpush.generateVAPIDKeys() })
    .onConflictDoNothing();
  const created = await read();
  if (!created) throw new Error('VAPID-Schlüssel nicht gespeichert');
  return created;
}

export function createPushSender(db: Db, config: Config): PushSender {
  // The push services want to know whom to contact about problems
  const subject = config.PUBLIC_URL?.startsWith('https://')
    ? config.PUBLIC_URL
    : 'https://github.com/Dave281-ctl/FwZugsApp';
  return {
    async send(target, payload, ttlSeconds) {
      if (!isPushEndpoint(target.endpoint)) {
        throw new PushError('Unbekannter Push-Dienst', true, false);
      }
      const keys = await vapidKeys(db);
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          payload,
          {
            vapidDetails: { subject, ...keys },
            TTL: ttlSeconds,
            urgency: 'high',
            timeout: 10_000,
          },
        );
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          throw new PushError('Das Push-Abo ist abgelaufen und wurde entfernt.', true, false);
        }
        const temporary = status === undefined || status === 429 || status >= 500;
        const reason = status
          ? `Der Push-Dienst antwortet mit Fehler ${status}.`
          : 'Der Push-Dienst ist nicht erreichbar.';
        throw new PushError(reason, false, temporary);
      }
    },
  };
}
