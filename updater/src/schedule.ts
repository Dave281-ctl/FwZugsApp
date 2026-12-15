/** Once a day from `time` (HH:MM) on. At start, today's turn counts as taken if it is past. */
export class Daily {
  readonly #time: string;
  #last: string | null = null;

  constructor(time: string, now: Date) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new Error(`UPDATE_TIME muss wie 03:00 aussehen, nicht «${time}».`);
    }
    this.#time = time;
    this.due(now);
  }

  due(now: Date): boolean {
    const two = (n: number) => String(n).padStart(2, '0');
    const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
    if (day === this.#last || `${two(now.getHours())}:${two(now.getMinutes())}` < this.#time) {
      return false;
    }
    this.#last = day;
    return true;
  }
}

/** Changes or adds APP_VERSION and leaves every other line of the .env as it is. */
export function withVersion(env: string, version: string): string {
  const line = /^([ \t]*(?:export[ \t]+)?APP_VERSION[ \t]*=)[^\r\n]*/m;
  if (line.test(env)) return env.replace(line, (_all, name: string) => name + version);
  return `${env}${env === '' || env.endsWith('\n') ? '' : '\n'}APP_VERSION=${version}\n`;
}
