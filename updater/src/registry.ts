export interface ImageRef {
  registry: string;
  repository: string;
  /** As Docker writes it, without the tag */
  name: string;
  tag: string;
}

/** Only full names with registry and tag, as our compose file has them. */
export function parseImage(ref: string): ImageRef {
  const match = /^([^/]+[.:][^/]*)\/([^:@]+):([\w.-]+)$/.exec(ref);
  if (!match) throw new Error(`Das Image «${ref}» kann nicht aktualisiert werden.`);
  const [, registry, repository, tag] = match as unknown as [string, string, string, string];
  return { registry, repository, name: `${registry}/${repository}`, tag };
}

export const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;

/** All published versions. Works without login, the images are public. */
export async function listVersions({ registry, repository }: ImageRef): Promise<string[]> {
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(registry);
  const origin = `${local ? 'http' : 'https'}://${registry}`;
  const headers: Record<string, string> = {};
  const tags: string[] = [];
  let url: string | null = `${origin}/v2/${repository}/tags/list?n=100`;
  for (let page = 0; url && page < 50; page++) {
    let res = await get(url, headers);
    if (res.status === 401 && !headers.authorization) {
      headers.authorization = `Bearer ${await anonymousToken(res, repository)}`;
      res = await get(url, headers);
    }
    if (!res.ok) throw new Error(`${registry} antwortet mit ${res.status}`);
    const body = (await res.json()) as { tags?: string[] | null };
    tags.push(...(body.tags ?? []));
    const next = /<([^>]+)>\s*;\s*rel="?next"?/.exec(res.headers.get('link') ?? '')?.[1];
    url = next ? new URL(next, origin).href : null;
    // The token is meant for this registry only
    if (url && new URL(url).origin !== origin) url = null;
  }
  return tags.filter((t) => VERSION.test(t));
}

const get = (url: string, headers: Record<string, string> = {}) =>
  fetch(url, { headers, signal: AbortSignal.timeout(30_000) });

async function anonymousToken(res: Response, repository: string): Promise<string> {
  const challenge = res.headers.get('www-authenticate') ?? '';
  const field = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(challenge)?.[1];
  const realm = field('realm');
  if (!realm) throw new Error('Die Registry verlangt eine Anmeldung.');
  const url = new URL(realm);
  const service = field('service');
  if (service) url.searchParams.set('service', service);
  url.searchParams.set('scope', `repository:${repository}:pull`);
  const answer = await get(url.href);
  if (!answer.ok) throw new Error(`Die Registry gibt keinen Zugang (${answer.status}).`);
  const body = (await answer.json()) as { token?: string; access_token?: string };
  return body.token ?? body.access_token ?? '';
}
