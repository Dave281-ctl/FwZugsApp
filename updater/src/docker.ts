/** The few calls of the Docker Engine API the updater needs. No Docker CLI, no dependencies. */

export interface ContainerConfig {
  Image: string;
  Hostname?: string;
  Env?: string[] | null;
  Labels?: Record<string, string> | null;
  Cmd?: string[] | null;
  Entrypoint?: string[] | string | null;
  WorkingDir?: string;
  [key: string]: unknown;
}

export interface Endpoint {
  Aliases?: string[] | null;
  IPAMConfig?: unknown;
  DriverOpts?: unknown;
  Links?: string[] | null;
  [key: string]: unknown;
}

export interface Container {
  Id: string;
  Image: string;
  RestartCount?: number;
  State: { Status: string; Running: boolean; ExitCode: number };
  Config: ContainerConfig;
  HostConfig: { NetworkMode?: string; [key: string]: unknown };
  NetworkSettings: { Networks: Record<string, Endpoint> };
}

export interface Image {
  Id: string;
  Config?: Partial<ContainerConfig> | null;
}

export interface CreateBody extends ContainerConfig {
  HostConfig: Container['HostConfig'];
  NetworkingConfig: { EndpointsConfig: Record<string, Endpoint> };
}

export class DockerError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Docker {
  readonly #base: string;
  #prefix: string | null = null;

  /** `host` as in DOCKER_HOST, e.g. tcp://socket-proxy:2375 */
  constructor(host: string) {
    this.#base = host.replace(/^tcp:/, 'http:').replace(/\/$/, '');
  }

  async #send(method: string, path: string, body?: unknown): Promise<Response> {
    // Speak the version the engine knows (DSM ships an old one)
    if (this.#prefix === null) {
      const res = await fetch(`${this.#base}/version`);
      if (!res.ok) throw new DockerError(res.status, `Docker antwortet mit ${res.status}`);
      const { ApiVersion } = (await res.json()) as { ApiVersion: string };
      this.#prefix = `/v${ApiVersion}`;
    }
    const res = await fetch(this.#base + this.#prefix + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // 304: was already started or stopped
    if (!res.ok && res.status !== 304) {
      const text = await res.text();
      let message = text;
      try {
        message = (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {
        // Not JSON, e.g. from the socket proxy
      }
      throw new DockerError(res.status, `Docker: ${message.trim().slice(0, 300)}`);
    }
    return res;
  }

  async #orNull<T>(path: string): Promise<T | null> {
    try {
      return (await (await this.#send('GET', path)).json()) as T;
    } catch (err) {
      if (err instanceof DockerError && err.status === 404) return null;
      throw err;
    }
  }

  container(name: string): Promise<Container | null> {
    return this.#orNull<Container>(`/containers/${encodeURIComponent(name)}/json`);
  }

  image(ref: string): Promise<Image | null> {
    return this.#orNull<Image>(`/images/${ref}/json`);
  }

  async imageTags(repo: string): Promise<string[]> {
    const filters = encodeURIComponent(JSON.stringify({ reference: [repo] }));
    const res = await this.#send('GET', `/images/json?filters=${filters}`);
    const images = (await res.json()) as { RepoTags?: string[] | null }[];
    return images.flatMap((i) => i.RepoTags ?? []);
  }

  async pull(repo: string, tag: string): Promise<void> {
    const query = `fromImage=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`;
    const res = await this.#send('POST', `/images/create?${query}`);
    // The answer is always 200; whether it worked is in the stream
    for (const line of (await res.text()).split('\n')) {
      if (!line.trim()) continue;
      const { error } = JSON.parse(line) as { error?: string };
      if (error) throw new DockerError(500, `Docker: ${error.slice(0, 300)}`);
    }
  }

  async create(name: string, body: CreateBody): Promise<void> {
    await this.#send('POST', `/containers/create?name=${encodeURIComponent(name)}`, body);
  }

  async connect(network: string, container: string, endpoint: Endpoint): Promise<void> {
    await this.#send('POST', `/networks/${encodeURIComponent(network)}/connect`, {
      Container: container,
      EndpointConfig: endpoint,
    });
  }

  async start(name: string): Promise<void> {
    await this.#send('POST', `/containers/${encodeURIComponent(name)}/start`);
  }

  async stop(name: string): Promise<void> {
    await this.#send('POST', `/containers/${encodeURIComponent(name)}/stop?t=30`);
  }

  async rename(name: string, to: string): Promise<void> {
    const query = `name=${encodeURIComponent(to)}`;
    await this.#send('POST', `/containers/${encodeURIComponent(name)}/rename?${query}`);
  }

  async remove(name: string): Promise<void> {
    await this.#send('DELETE', `/containers/${encodeURIComponent(name)}?force=true`);
  }

  async removeImage(ref: string): Promise<void> {
    await this.#send('DELETE', `/images/${ref}`);
  }

  /** The last lines a container wrote. */
  async logs(name: string, lines: number): Promise<string> {
    const path = `/containers/${encodeURIComponent(name)}/logs?stdout=1&stderr=1&tail=${lines}`;
    const data = Buffer.from(await (await this.#send('GET', path)).arrayBuffer());
    // Frames: 1 byte stream, 3 bytes empty, 4 bytes length, then the text
    let text = '';
    for (let at = 0; at + 8 <= data.length;) {
      const end = at + 8 + data.readUInt32BE(at + 4);
      text += data.toString('utf8', at + 8, end);
      at = end;
    }
    return text.trim();
  }
}
