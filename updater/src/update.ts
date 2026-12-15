import type { App, Result } from './app.ts';
import type { Container, CreateBody, Docker, Endpoint, Image } from './docker.ts';
import { parseImage } from './registry.ts';

/** On the new container, so that an interrupted update can be finished or taken back. */
const FROM = 'ch.fwzug.updater.from';
const BACKUP = 'ch.fwzug.updater.backup';
/** Docker Compose compares it with the image the name points to. */
const COMPOSE_IMAGE = 'com.docker.compose.image';

export interface Deps {
  docker: Pick<Docker, keyof Docker>;
  app: App;
  container: string;
  /** Writes APP_VERSION to the .env */
  setVersion(version: string): Promise<void>;
  log(message: string): void;
  sleep(ms: number): Promise<void>;
  /** How long a new version may take to start, migrations included. */
  startTimeoutMs: number;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Replaces the container of the app by one with another version (plan 14.3). Whatever happens
 * after the old one is renamed, it ends with one running app under the old name.
 */
export async function update(deps: Deps, to: string): Promise<Result> {
  const { docker, app, container, log } = deps;
  let from = '0.0.0';
  let backup: string;
  let old: Container;
  let oldImage: Image;
  let newImage: Image;
  let ref: string;
  try {
    old = await required(docker.container(container), `Container ${container} fehlt`);
    const image = parseImage(old.Config.Image);
    from = image.tag;
    ref = `${image.name}:${to}`;
    log(`Update von ${from} auf ${to}`);
    oldImage = await required(docker.image(old.Image), 'Das bisherige Image fehlt');
    await docker.pull(image.name, to);
    newImage = await required(docker.image(ref), `Das Image ${ref} fehlt`);
    backup = await app.backup();
    log(`Backup ${backup}`);
    await docker.rename(container, `${container}-old`);
  } catch (err) {
    // Nothing has changed yet
    return { from, to, ok: false, error: message(err) };
  }

  try {
    await docker.stop(`${container}-old`);
    const body = createBody(old, oldImage, ref, to);
    body.Labels = {
      ...body.Labels,
      [FROM]: from,
      [BACKUP]: backup,
      ...(body.Labels?.[COMPOSE_IMAGE] ? { [COMPOSE_IMAGE]: newImage.Id } : {}),
    };
    await createWithNetworks(docker, container, old, body);
    await docker.start(container);
    await waitUntilHealthy(deps, to);
  } catch (err) {
    return rollBack(deps, { from, to, backup }, message(err));
  }
  return complete(deps, from, to);
}

/** At start: an update that was interrupted, e.g. by a power cut. Null if there is none. */
export async function recover(deps: Deps): Promise<Result | null> {
  const { docker, container, log } = deps;
  if (await docker.container(`${container}-restore`)) await docker.remove(`${container}-restore`);
  const old = await docker.container(`${container}-old`);
  if (!old) return null;
  const from = parseImage(old.Config.Image).tag;
  const current = await docker.container(container);
  const backup = current?.Config.Labels?.[BACKUP];
  if (current && !backup) {
    log('Die App wurde inzwischen von Hand neu erstellt');
    await docker.remove(`${container}-old`);
    return null;
  }
  if (!current || !backup) {
    log('Ein Update wurde unterbrochen, bevor die neue Version da war');
    await rollBack(deps, { from, to: from, backup: null }, 'unterbrochen');
    // The new version was never tried: nothing to report, the next night tries again
    return null;
  }
  const to = parseImage(current.Config.Image).tag;
  log(`Das Update auf ${to} wurde unterbrochen und wird fertiggestellt`);
  try {
    await docker.start(container);
    await waitUntilHealthy(deps, to);
  } catch (err) {
    return rollBack(deps, { from, to, backup }, message(err));
  }
  return complete(deps, from, to);
}

async function complete(deps: Deps, from: string, to: string): Promise<Result> {
  const { docker, container, log } = deps;
  let error: string | null = null;
  try {
    await deps.setVersion(to);
  } catch (err) {
    error = `APP_VERSION in der .env konnte nicht angepasst werden, bitte von Hand auf ${to} setzen (${message(err)}).`;
    log(error);
  }
  await docker.remove(`${container}-old`);
  await removeOldImages(deps, [from, to]).catch((err) => log(`Alte Images: ${message(err)}`));
  log(`Version ${to} läuft`);
  return { from, to, ok: true, error };
}

/** The new version may have changed the database already: the backup goes with the old one. */
async function rollBack(
  deps: Deps,
  { from, to, backup }: { from: string; to: string; backup: string | null },
  reason: string,
): Promise<Result> {
  const { docker, container, log } = deps;
  log(`Update misslungen (${reason}), zurück auf ${from}`);
  const errors = [reason];
  const failed = await docker.container(container);
  if (failed) {
    const said = await docker.logs(container, 15).catch(() => '');
    if (said) log(`Letzte Meldungen von ${to}:\n${said}`);
    // Removed only after the restore: if this is interrupted as well, `recover` starts over
    await docker.stop(container);
  }
  if (failed && backup) {
    try {
      await restore(deps, backup);
      log(`Datenbank aus ${backup} wiederhergestellt`);
    } catch (err) {
      const text = `Die Datenbank konnte nicht zurückgesetzt werden, bitte ${backup} von Hand wiederherstellen: ${message(err)}`;
      log(text);
      errors.push(text);
    }
  }
  if (failed) await docker.remove(container);
  // Renamed last: as long as it is called «-old», `recover` knows that something is left to do
  await docker.start(`${container}-old`);
  await docker.rename(`${container}-old`, container);
  log(`Version ${from} läuft wieder`);
  return { from, to, ok: false, error: errors.join(' ').slice(0, 500) };
}

/** Runs the restore of the old version in a container of its own with the same folders. */
async function restore(deps: Deps, backup: string): Promise<void> {
  const { docker, container, sleep } = deps;
  const name = `${container}-restore`;
  const old = await required(docker.container(`${container}-old`), 'Die alte Version fehlt');
  const body: CreateBody = {
    ...createBody(old, null, old.Config.Image, null),
    Cmd: ['node', 'dist/restore.js', '--automatic', backup],
    Healthcheck: { Test: ['NONE'] },
    // Not part of the compose project, and not reachable from outside
    Labels: {},
    ExposedPorts: {},
  };
  body.HostConfig = { ...body.HostConfig, PortBindings: {}, RestartPolicy: { Name: 'no' } };
  for (const e of Object.values(body.NetworkingConfig.EndpointsConfig)) e.Aliases = [];
  if (await docker.container(name)) await docker.remove(name);
  await createWithNetworks(docker, name, old, body);
  try {
    await docker.start(name);
    for (let waited = 0; ; waited += 1000) {
      const { State } = await required(docker.container(name), 'Der Container ist weg');
      if (State.Status === 'exited') {
        if (State.ExitCode === 0) return;
        throw new Error((await docker.logs(name, 5)) || `Fehler ${State.ExitCode}`);
      }
      if (waited > 15 * 60_000) throw new Error('dauert zu lange');
      await sleep(1000);
    }
  } finally {
    await docker.remove(name);
  }
}

async function waitUntilHealthy(deps: Deps, version: string): Promise<void> {
  const { docker, app, container, sleep, startTimeoutMs } = deps;
  for (let waited = 0; waited < startTimeoutMs; waited += 2000) {
    if ((await app.health()) === version) return;
    const now = await required(docker.container(container), 'Der neue Container ist weg');
    if ((now.RestartCount ?? 0) >= 3 || now.State.Status === 'exited') {
      throw new Error(`Version ${version} startet nicht.`);
    }
    await sleep(2000);
  }
  throw new Error(`Version ${version} meldet sich nicht.`);
}

/** Only the previous version stays, to go back by hand without the internet. */
async function removeOldImages({ docker, container, log }: Deps, keep: string[]): Promise<void> {
  const current = await required(docker.container(container), 'Container fehlt');
  const { name } = parseImage(current.Config.Image);
  const tags = keep.map((v) => `${name}:${v}`);
  for (const tag of await docker.imageTags(name)) {
    if (!tag.startsWith(`${name}:`) || tags.includes(tag)) continue;
    await docker.removeImage(tag);
    log(`Image ${tag} gelöscht`);
  }
}

async function required<T>(value: Promise<T | null>, error: string): Promise<T> {
  const found = await value;
  if (found === null) throw new Error(error);
  return found;
}

/** Old engines only accept one network when creating a container. */
async function createWithNetworks(
  docker: Deps['docker'],
  name: string,
  old: Container,
  body: CreateBody,
): Promise<void> {
  const all = Object.entries(body.NetworkingConfig.EndpointsConfig);
  const mode = old.HostConfig.NetworkMode;
  const first = all.find(([network]) => network === mode) ?? all[0];
  await docker.create(name, {
    ...body,
    NetworkingConfig: { EndpointsConfig: first ? { [first[0]]: first[1] } : {} },
  });
  for (const [network, endpoint] of all) {
    if (network !== first?.[0]) await docker.connect(network, name, endpoint);
  }
}

/**
 * The configuration of a container as it was asked for. What it only has from its image is
 * left out, so that the new image brings its own (e.g. another start command).
 */
export function createBody(
  old: Container,
  image: Image | null,
  ref: string,
  version: string | null,
): CreateBody {
  const defaults = image?.Config ?? {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const config: Partial<Container['Config']> = { ...old.Config };
  // Docker names it after the container unless told otherwise
  if (config.Hostname && old.Id.startsWith(config.Hostname)) delete config.Hostname;
  for (const key of ['Cmd', 'Entrypoint', 'WorkingDir', 'User', 'ExposedPorts'] as const) {
    if (same(config[key], defaults[key])) delete config[key];
  }
  const env = (old.Config.Env ?? []).filter((e) => !defaults.Env?.includes(e));
  const labels = Object.entries(old.Config.Labels ?? {}).filter(
    ([key, value]) => defaults.Labels?.[key] !== value && key !== FROM && key !== BACKUP,
  );
  const networks = Object.entries(old.NetworkSettings.Networks).map(([name, e]) => {
    const endpoint: Endpoint = {
      Aliases: (e.Aliases ?? []).filter((a) => !old.Id.startsWith(a)),
    };
    if (e.IPAMConfig) endpoint.IPAMConfig = e.IPAMConfig;
    if (e.DriverOpts) endpoint.DriverOpts = e.DriverOpts;
    if (e.Links) endpoint.Links = e.Links;
    return [name, endpoint] as const;
  });
  return {
    ...config,
    Image: ref,
    Env: env.map((e) => (version && e.startsWith('APP_VERSION=') ? `APP_VERSION=${version}` : e)),
    Labels: Object.fromEntries(labels),
    HostConfig: old.HostConfig,
    NetworkingConfig: { EndpointsConfig: Object.fromEntries(networks) },
  };
}
