import { beforeEach, describe, expect, it } from 'vitest';
import type { Container, CreateBody, Endpoint, Image } from './docker.ts';
import { listVersions, parseImage } from './registry.ts';
import { Daily, withVersion } from './schedule.ts';
import { createBody, recover, update, type Deps } from './update.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const REPO = 'ghcr.io/dave281-ctl/fwzugsapp';
const ID = 'abcdef1234567890';

const image = (version: string): Image => ({
  Id: `sha256:${version}`,
  Config: {
    Env: ['PATH=/bin', `NODE_VERSION=${version}`],
    Cmd: ['node', 'dist/server.js'],
    WorkingDir: '/app',
    Labels: { 'org.opencontainers.image.version': version },
  },
});

const running = (version: string): Container => ({
  Id: ID,
  Image: `sha256:${version}`,
  State: { Status: 'running', Running: true, ExitCode: 0 },
  Config: {
    Image: `${REPO}:${version}`,
    Hostname: ID.slice(0, 12),
    Env: [...image(version).Config!.Env!, `APP_VERSION=${version}`, 'TZ=Europe/Zurich'],
    Cmd: ['node', 'dist/server.js'],
    WorkingDir: '/app',
    User: '1026:100',
    Labels: {
      ...image(version).Config!.Labels,
      'com.docker.compose.service': 'app',
      'com.docker.compose.image': `sha256:${version}`,
    },
  },
  HostConfig: { NetworkMode: 'web', ReadonlyRootfs: true, PortBindings: { '3000/tcp': [] } },
  NetworkSettings: {
    Networks: {
      backend: { Aliases: ['fwzugsapp-app', 'app'], IPAddress: '172.20.0.3' },
      web: { Aliases: ['app', ID.slice(0, 12)] },
    },
  },
});

/** Behaves like an engine with one project on it. */
class Engine {
  containers = new Map<string, Container>();
  images = new Set([`${REPO}:0.0.7`, `${REPO}:0.0.6`]);
  /** Versions that do not start */
  broken = new Set<string>();
  restoreFails = false;
  calls: string[] = [];
  pullError: string | null = null;
  /** Like a power cut: every call after this one fails. */
  diesAfter: string | null = null;
  private dead = false;
  private step(call: string) {
    if (this.dead) throw new Error('weg');
    this.calls.push(call);
    if (call === this.diesAfter) this.dead = true;
  }
  revive() {
    this.dead = false;
    this.diesAfter = null;
  }
  private get(name: string) {
    const c = this.containers.get(name);
    if (!c) throw new Error(`no such container ${name}`);
    return c;
  }
  async container(name: string) {
    return this.containers.get(name) ?? null;
  }
  async image(ref: string) {
    return image(ref.split(':').at(-1)!);
  }
  async imageTags() {
    return [...this.images];
  }
  async pull(repo: string, tag: string) {
    if (this.pullError) throw new Error(this.pullError);
    this.images.add(`${repo}:${tag}`);
  }
  async create(name: string, body: CreateBody) {
    this.step(`create ${name}`);
    if (this.containers.has(name)) throw new Error('name in use');
    expect(Object.keys(body.NetworkingConfig.EndpointsConfig)).toEqual(['web']);
    const { HostConfig, NetworkingConfig, ...Config } = body;
    this.containers.set(name, {
      Id: 'fedcba0987654321',
      Image: 'x',
      State: { Status: 'created', Running: false, ExitCode: 0 },
      Config,
      HostConfig,
      NetworkSettings: { Networks: { ...NetworkingConfig.EndpointsConfig } },
    });
  }
  async connect(network: string, name: string, endpoint: Endpoint) {
    this.get(name).NetworkSettings.Networks[network] = endpoint;
  }
  async start(name: string) {
    this.step(`start ${name}`);
    const c = this.get(name);
    const version = c.Config.Image.split(':').at(-1)!;
    const restores = name.endsWith('-restore');
    const ok = restores ? !this.restoreFails : !this.broken.has(version);
    c.State = restores
      ? { Status: 'exited', Running: false, ExitCode: ok ? 0 : 1 }
      : { Status: ok ? 'running' : 'restarting', Running: ok, ExitCode: 0 };
    if (!ok) c.RestartCount = 5;
  }
  async stop(name: string) {
    this.step(`stop ${name}`);
    this.get(name).State = { Status: 'exited', Running: false, ExitCode: 0 };
  }
  async rename(name: string, to: string) {
    this.step(`rename ${name} ${to}`);
    if (this.containers.has(to)) throw new Error('name in use');
    this.containers.set(to, this.get(name));
    this.containers.delete(name);
  }
  async remove(name: string) {
    this.step(`remove ${name}`);
    this.get(name);
    this.containers.delete(name);
  }
  async removeImage(ref: string) {
    this.images.delete(ref);
  }
  async logs() {
    return 'Letzte Zeile';
  }
}

let engine: Engine;
let deps: Deps;
let written: string[];

beforeEach(() => {
  engine = new Engine();
  engine.containers.set('app', running('0.0.7'));
  written = [];
  deps = {
    docker: engine as unknown as Deps['docker'],
    container: 'app',
    app: {
      health: async () => {
        const c = engine.containers.get('app');
        return c?.State.Running ? c.Config.Image.split(':').at(-1)! : null;
      },
      backup: async () => 'b.dump',
      state: () => Promise.reject(new Error()),
      available: () => Promise.reject(new Error()),
      result: () => Promise.reject(new Error()),
    },
    setVersion: async (v) => void written.push(v),
    log: () => {},
    sleep: async () => {},
    startTimeoutMs: 10_000,
  };
});

/** What must be true whatever happened: exactly one app, running. */
function expectOnly(version: string) {
  expect([...engine.containers.keys()]).toEqual(['app']);
  const app = engine.containers.get('app')!;
  expect(app.State.Running).toBe(true);
  expect(app.Config.Image).toBe(`${REPO}:${version}`);
}

describe('Update', () => {
  it('tauscht den Container und behält nur die vorherige Version', async () => {
    expect(await update(deps, '0.0.8')).toEqual({
      from: '0.0.7',
      to: '0.0.8',
      ok: true,
      error: null,
    });
    expectOnly('0.0.8');
    expect(written).toEqual(['0.0.8']);
    expect([...engine.images].sort()).toEqual([`${REPO}:0.0.7`, `${REPO}:0.0.8`]);
    const { Config, NetworkSettings, HostConfig } = engine.containers.get('app')!;
    expect(Config.Env).toEqual(['APP_VERSION=0.0.8', 'TZ=Europe/Zurich']);
    expect(Config.Cmd).toBeUndefined();
    expect(Config.Hostname).toBeUndefined();
    expect(Config.User).toBe('1026:100');
    expect(Config.Labels).toMatchObject({
      'com.docker.compose.service': 'app',
      'com.docker.compose.image': 'sha256:0.0.8',
    });
    expect(Config.Labels).not.toHaveProperty('org.opencontainers.image.version');
    expect(NetworkSettings.Networks).toEqual({
      web: { Aliases: ['app'] },
      backend: { Aliases: ['fwzugsapp-app', 'app'] },
    });
    expect(HostConfig).toEqual(running('0.0.7').HostConfig);
  });

  it('geht zurück, wenn die neue Version nicht startet', async () => {
    engine.broken.add('0.0.8');
    const result = await update(deps, '0.0.8');
    expect(result).toMatchObject({ ok: false, error: 'Version 0.0.8 startet nicht.' });
    expectOnly('0.0.7');
    expect(written).toEqual([]);
    expect(engine.calls).toContain('start app-restore');
  });

  it('meldet, wenn die Datenbank nicht zurückgesetzt werden konnte', async () => {
    engine.broken.add('0.0.8');
    engine.restoreFails = true;
    expect((await update(deps, '0.0.8')).error).toContain('b.dump von Hand');
    expectOnly('0.0.7');
  });

  it('lässt die App laufen, wenn Download oder Backup misslingt', async () => {
    engine.pullError = 'kein Internet';
    expect(await update(deps, '0.0.8')).toMatchObject({ ok: false, error: 'kein Internet' });
    engine.pullError = null;
    deps.app.backup = () => Promise.reject(new Error('Platte voll'));
    expect(await update(deps, '0.0.8')).toMatchObject({ ok: false, error: 'Platte voll' });
    expectOnly('0.0.7');
    expect(engine.calls).toEqual([]);
  });

  it('übersteht eine Unterbrechung an jeder Stelle', async () => {
    for (const broken of [false, true]) {
      // Every step of an undisturbed run, then again with a power cut right after it
      const fresh = () => {
        engine = new Engine();
        engine.containers.set('app', running('0.0.7'));
        if (broken) engine.broken.add('0.0.8');
        deps.docker = engine as unknown as Deps['docker'];
      };
      fresh();
      await update(deps, '0.0.8');
      const steps = [...engine.calls];
      expect(steps.length).toBeGreaterThan(4);
      for (const step of steps) {
        fresh();
        engine.diesAfter = step;
        await update(deps, '0.0.8').catch(() => {});
        engine.revive();
        await recover(deps);
        const app = engine.containers.get('app');
        const version = app?.Config.Image.split(':').at(-1);
        expect([...engine.containers.keys()]).toEqual(['app']);
        expect(app?.State.Running, `${step}, ${broken}`).toBe(true);
        if (broken) expect(version).toBe('0.0.7');
      }
    }
  });

  it('räumt auf, wenn die App von Hand neu erstellt wurde', async () => {
    engine.containers.set('app-old', running('0.0.6'));
    expect(await recover(deps)).toBeNull();
    expectOnly('0.0.7');
    expect(await recover(deps)).toBeNull();
  });
});

it('behält, was sich vom Image unterscheidet', () => {
  const old = running('0.0.7');
  old.Config.Cmd = ['node', 'anders.js'];
  old.Config.Hostname = 'eigener-name';
  const body = createBody(old, image('0.0.7'), 'x:1', null);
  expect(body).toMatchObject({ Cmd: ['node', 'anders.js'], Hostname: 'eigener-name' });
});

it('liest Image-Namen', () => {
  expect(parseImage(`${REPO}:0.0.7`)).toEqual({
    registry: 'ghcr.io',
    repository: 'dave281-ctl/fwzugsapp',
    name: REPO,
    tag: '0.0.7',
  });
  expect(() => parseImage('sha256:abc')).toThrow();
  expect(() => parseImage('postgres:16-alpine')).toThrow();
});

it('holt alle Seiten der Versionen, mit anonymem Token', async () => {
  const server = createServer((req, res) => {
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    const url = new URL(req.url!, base);
    if (url.pathname === '/token') {
      expect(url.searchParams.get('scope')).toBe('repository:a/b:pull');
      return res.end('{"token":"t"}');
    }
    if (req.headers.authorization !== 'Bearer t') {
      res.setHeader('www-authenticate', `Bearer realm="${base}/token",service="x"`);
      return res.writeHead(401).end();
    }
    if (url.searchParams.has('last')) return res.end('{"tags":["0.0.10"]}');
    res.setHeader('link', '</v2/a/b/tags/list?last=0.0.2&n=2>; rel="next"');
    res.end('{"tags":["0.0.1","0.0","latest","0.0.2"]}');
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const ref = parseImage(`localhost:${port}/a/b:0.0.1`);
    expect(await listVersions(ref)).toEqual(['0.0.1', '0.0.2', '0.0.10']);
  } finally {
    server.close();
  }
});

it('einmal pro Nacht, nicht gleich beim Start', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5);
  const daily = new Daily('03:00', at(15, 10));
  expect(daily.due(at(15, 11))).toBe(false);
  expect(daily.due(at(16, 2))).toBe(false);
  expect(daily.due(at(16, 3))).toBe(true);
  expect(daily.due(at(16, 4))).toBe(false);
  expect(new Daily('03:00', at(15, 1)).due(at(15, 3))).toBe(true);
  expect(() => new Daily('0 3 * * *', at(15, 1))).toThrow('UPDATE_TIME');
});

it('ändert in der .env nur APP_VERSION', () => {
  const env = '# APP_VERSION=x\r\nAPP_VERSION=0.0.10\r\nGEHEIM=a$&b\r\n';
  expect(withVersion(env, '0.1.0')).toBe('# APP_VERSION=x\r\nAPP_VERSION=0.1.0\r\nGEHEIM=a$&b\r\n');
  expect(withVersion('A=1', '0.1.0')).toBe('A=1\nAPP_VERSION=0.1.0\n');
});
