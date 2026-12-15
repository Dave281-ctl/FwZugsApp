// Updates the app at night or when the admin asks for it (plan 14.3). It replaces only the
// container of the app; the database and the updater itself are never touched.
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp, type Result } from './app.ts';
import { Docker } from './docker.ts';
import { listVersions, parseImage } from './registry.ts';
import { Daily, withVersion } from './schedule.ts';
import { recover, update, type Deps } from './update.ts';

const { env } = process;
const PAUSE_MS = 30_000;
const ENV_FILE = env.ENV_FILE ?? '/stack/.env';

const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);
const message = (err: unknown) => {
  if (!(err instanceof Error)) return String(err);
  // All that «fetch» itself says is «fetch failed»
  const code = (err.cause as { code?: string } | undefined)?.code;
  return code ? `keine Verbindung (${code})` : err.message;
};

function setting(name: string, fallback?: string): string {
  const value = env[name] || fallback;
  if (!value || value.startsWith('CHANGE_ME')) throw new Error(`${name} fehlt in der .env.`);
  return value;
}

async function main() {
  const token = setting('UPDATER_TOKEN');
  if (token.length < 32) throw new Error('UPDATER_TOKEN muss mindestens 32 Zeichen haben.');
  const daily = new Daily(setting('UPDATE_TIME', '03:00'), new Date());
  const app = createApp(setting('APP_INTERNAL_URL', 'http://app:3000'), token);
  const docker = new Docker(setting('DOCKER_HOST', 'tcp://socket-proxy:2375'));
  const deps: Deps = {
    docker,
    app,
    container: setting('APP_CONTAINER', 'fwzugsapp-app'),
    // In place, so that owner and permissions stay
    setVersion: async (v) => writeFile(ENV_FILE, withVersion(await readFile(ENV_FILE, 'utf8'), v)),
    log,
    sleep: async (ms) => void (await sleep(ms)),
    startTimeoutMs: Number(env.START_TIMEOUT_SECONDS || 300) * 1000,
  };

  let recovered = false;
  let unreported: Result | null = null;
  let checked = false;
  let lastError = '';

  async function check(): Promise<string | null> {
    let versions: string[] = [];
    let error: string | null = null;
    try {
      const current = await docker.container(deps.container);
      if (!current) throw new Error(`Container ${deps.container} fehlt`);
      versions = await listVersions(parseImage(current.Config.Image));
    } catch (err) {
      error = message(err).slice(0, 300);
      log(`Versionen konnten nicht abgefragt werden: ${error}`);
    }
    return app.available(versions, error);
  }

  async function step() {
    if (!recovered) {
      unreported = await recover(deps);
      recovered = true;
    }
    if (unreported) {
      await app.result(unreported);
      unreported = null;
    }
    const { request } = await app.state();
    const nightly = daily.due(new Date());
    let install: string | null = null;
    if (request?.type === 'install') {
      install = request.version;
    } else if (request || nightly || !checked) {
      const allowed = await check();
      checked = true;
      // By day only when asked
      if (nightly) install = allowed;
    }
    if (install) {
      // If this fails half way (e.g. Docker does not answer), the next step cleans up
      recovered = false;
      unreported = await update(deps, install);
      recovered = true;
      checked = false;
    }
  }

  log('Updater bereit');
  for (;;) {
    let pause = PAUSE_MS;
    try {
      await step();
      if (unreported) pause = 2000;
      if (lastError) log('Die Verbindung steht wieder');
      lastError = '';
    } catch (err) {
      // Not every 30 s the same line, e.g. while the app is stopped
      const text = message(err);
      if (text !== lastError) log(`App oder Docker nicht erreichbar: ${text}`);
      lastError = text;
    }
    await sleep(pause);
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0));
main().catch((err: unknown) => {
  log(message(err));
  // Docker starts it again and again: not too fast
  setTimeout(() => process.exit(1), 30_000);
});
