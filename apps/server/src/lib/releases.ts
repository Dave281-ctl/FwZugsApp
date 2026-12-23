import { compareVersions } from './updates.js';

/** Public releases of the project; no token needed (60 requests per hour and address). */
export const RELEASES_URL =
  'https://api.github.com/repos/Dave281-ctl/FwZugsApp/releases?per_page=30';

export interface Release {
  version: string;
  url: string;
  publishedAt: string | null;
}

interface GithubRelease {
  tag_name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

/** Only published, final releases with a tag vX.Y.Z, oldest first. */
export function parseReleases(data: unknown): Release[] {
  if (!Array.isArray(data)) throw new Error('Unerwartete Antwort von GitHub');
  return (data as GithubRelease[])
    .flatMap((r) => {
      const tag = typeof r.tag_name === 'string' ? /^v(\d+\.\d+\.\d+)$/.exec(r.tag_name) : null;
      if (!tag?.[1] || r.draft === true || r.prerelease === true) return [];
      return [
        {
          version: tag[1],
          url: typeof r.html_url === 'string' ? r.html_url : '',
          publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
        },
      ];
    })
    .sort((a, b) => compareVersions(a.version, b.version));
}

export async function fetchReleases(fetchFn: typeof fetch = fetch): Promise<Release[]> {
  const res = await fetchFn(RELEASES_URL, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'FwZugsApp' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub antwortet mit ${res.status}`);
  return parseReleases(await res.json());
}
