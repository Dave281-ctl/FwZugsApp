export interface Result {
  from: string;
  to: string;
  ok: boolean;
  error: string | null;
}

export type Request = { type: 'check' } | { type: 'install'; version: string };

/** What the updater asks of the app. */
export interface App {
  /** Version of the app if it is healthy, otherwise null. */
  health(): Promise<string | null>;
  state(): Promise<{ version: string; request: Request | null }>;
  available(versions: string[], error: string | null): Promise<string | null>;
  backup(): Promise<string>;
  result(result: Result): Promise<void>;
}

export function createApp(base: string, token: string): App {
  async function call<T>(path: string, body?: unknown, timeout = 30_000): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, 'x-fwzug': '1' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}/api/updater/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 404) {
      throw new Error('Die App kennt den Updater nicht. Ist UPDATER_TOKEN in der .env gesetzt?');
    }
    if (!res.ok) throw new Error(data.error ?? `Die App antwortet mit ${res.status}`);
    return data as T;
  }

  return {
    async health() {
      try {
        const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
        return res.ok ? ((await res.json()) as { version: string }).version : null;
      } catch {
        return null;
      }
    },
    state: () => call('state'),
    available: async (versions, error) =>
      (await call<{ install: string | null }>('available', { versions, error })).install,
    backup: async () => (await call<{ file: string }>('backup', {}, 10 * 60_000)).file,
    result: async (result) => void (await call('result', result)),
  };
}
