/** Drizzle wraps driver errors («Failed query: …»); the real reason is in `cause`. */
export function rootCause(err: unknown): unknown {
  let current = err;
  while (current instanceof Error && current.cause !== undefined) current = current.cause;
  return current;
}

export function errorCode(err: unknown): string | undefined {
  const code = (rootCause(err) as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** The database is still starting or the network is not up yet: worth another try. */
const NOT_READY = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  '57P03',
]);

export const isNotReady = (err: unknown) => NOT_READY.has(errorCode(err) ?? '');

/** What the person installing the app can do about it. */
function hint(code: string | undefined): string | undefined {
  if (code === '28P01' || code === '28000') {
    return (
      'Die Datenbank lehnt die Anmeldung ab. Postgres übernimmt POSTGRES_USER und POSTGRES_PASSWORD ' +
      'nur beim allerersten Start. Wurden sie danach in der .env geändert, gelten weiterhin die alten Werte. ' +
      'Siehe README, «Wenn die App nicht startet».'
    );
  }
  if (code === '3D000') {
    return (
      'Die Datenbank aus POSTGRES_DB gibt es nicht. Postgres legt sie nur beim allerersten Start an. ' +
      'Siehe README, «Wenn die App nicht startet».'
    );
  }
  if (code === '42501') return 'Dem Datenbankbenutzer fehlen Rechte in der Datenbank.';
  if (code === 'ERR_INVALID_URL') {
    return 'DATABASE_URL ist ungültig. Sonderzeichen im Passwort müssen darin kodiert sein.';
  }
  if (code !== undefined && NOT_READY.has(code)) {
    return 'Die Datenbank ist nicht erreichbar. Läuft der Container «fwzugsapp-db»?';
  }
  return undefined;
}

/** Text for the log when the start fails, including the real reason. */
export function describeStartError(err: unknown): string {
  const cause = rootCause(err);
  const reason = cause instanceof Error ? cause.message : String(cause);
  const code = errorCode(err);
  return [`Start abgebrochen: ${reason}${code ? ` (${code})` : ''}`, hint(code)]
    .filter(Boolean)
    .join('\n');
}
