import type { FastifyInstance } from 'fastify';
import { ZodError, z } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  return schema.parse(data);
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const field = first?.path.join('.');
      return reply.code(400).send({
        error: field ? `Ungültige Eingabe bei «${field}»: ${first?.message}` : 'Ungültige Eingabe',
      });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) {
      return reply.code(429).send({ error: 'Zu viele Versuche. Bitte warte ein paar Minuten.' });
    }
    if (status === 413) {
      return reply.code(413).send({ error: 'Die Datei ist zu gross.' });
    }
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'Ungültige Anfrage' });
    }
    req.log.error({ err }, 'Unerwarteter Fehler');
    return reply.code(500).send({ error: 'Interner Fehler. Bitte später nochmals versuchen.' });
  });
}

/** Empty strings become null, other strings are trimmed. */
export function optionalText(max: number) {
  return z
    .string()
    .max(max)
    .transform((v) => v.trim() || null)
    .nullable();
}

export function requiredText(max: number) {
  return z.string().trim().min(1, 'darf nicht leer sein').max(max);
}

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('keine gültige E-Mail-Adresse').max(200));
