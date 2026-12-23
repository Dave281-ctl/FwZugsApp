import nodemailer from 'nodemailer';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Answers go to this person instead of the app's sender address. */
  replyTo?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export function createMailer(config: Config, log: FastifyBaseLogger): Mailer {
  if (!config.SMTP_HOST) {
    log.warn('SMTP_HOST ist nicht gesetzt: Es werden keine Mails versendet');
    return {
      async send() {
        throw new Error('Mailversand ist nicht konfiguriert (SMTP_HOST)');
      },
    };
  }
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
  });
  return {
    async send(message) {
      await transport.sendMail({ from: config.SMTP_FROM, ...message });
    },
  };
}

export function loginCodeMail(appName: string, code: string): Omit<MailMessage, 'to'> {
  return {
    subject: `${code} ist dein Anmeldecode für ${appName}`,
    text: [
      'Hallo',
      '',
      `Dein Anmeldecode für ${appName}:`,
      '',
      `    ${code}`,
      '',
      'Der Code ist 10 Minuten gültig.',
      'Hast du keinen Code angefordert? Dann kannst du diese Mail ignorieren.',
    ].join('\n'),
  };
}

/** A single message to a contact without login (instead of a chat message or push). */
export function contactMail(
  appName: string,
  sender: string,
  text: string,
  replyTo: string | null,
): Omit<MailMessage, 'to'> {
  return {
    subject: `Nachricht von ${sender} – ${appName}`,
    text: [
      text,
      '',
      '–',
      `${sender} hat dir diese Nachricht über ${appName} geschickt. Du hast dort noch keinen Zugang.`,
      ...(replyTo ? [`Antworten: direkt auf diese Mail (geht an ${sender}).`] : []),
    ].join('\n'),
    ...(replyTo ? { replyTo } : {}),
  };
}

export function invitationMail(
  appName: string,
  inviter: string,
  link: string,
): Omit<MailMessage, 'to'> {
  return {
    subject: `Einladung zu ${appName}`,
    text: [
      'Hallo',
      '',
      `${inviter} lädt dich zu ${appName} ein, der App für Termine, Chat und Dokumente unseres Zuges.`,
      '',
      'Mit diesem Link richtest du dein Konto ein:',
      link,
      '',
      'Der Link ist 7 Tage gültig und kann nur einmal verwendet werden.',
    ].join('\n'),
  };
}
