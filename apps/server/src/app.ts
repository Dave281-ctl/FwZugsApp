import { existsSync } from 'node:fs';
import { join } from 'node:path';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';

export interface AppOptions {
  logger: FastifyBaseLogger;
  version: string;
  trustProxy: string;
  /** Throws if the database is not reachable. */
  checkDb: () => Promise<void>;
  /** Folder with the built web app; served if it exists. */
  staticDir?: string;
}

const HEALTH_DB_TIMEOUT_MS = 3000;

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: opts.logger,
    trustProxy: opts.trustProxy,
    // Log requests, but not the healthcheck that runs every 30 s
    logController: new LogController({
      disableRequestLogging: (req) => req.url === '/api/health',
    }),
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        // HSTS takes care of https; this would break plain-http local tests
        'upgrade-insecure-requests': null,
      },
    },
    strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
    referrerPolicy: { policy: 'same-origin' },
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  });

  app.get('/api/health', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      await withTimeout(opts.checkDb(), HEALTH_DB_TIMEOUT_MS);
      return { status: 'ok', version: opts.version, db: 'ok' };
    } catch (err) {
      app.log.warn({ err }, 'Healthcheck: Datenbank nicht erreichbar');
      return reply.code(503).send({ status: 'error', version: opts.version, db: 'error' });
    }
  });

  const staticDir = opts.staticDir;
  const hasWeb = staticDir !== undefined && existsSync(join(staticDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: staticDir,
      wildcard: false,
      setHeaders(reply, path) {
        // Vite puts a content hash into every file name under /assets
        reply.header(
          'Cache-Control',
          path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  } else {
    app.log.warn({ staticDir }, 'Keine Web-App gefunden, es wird nur die API ausgeliefert');
  }

  app.setNotFoundHandler((req, reply) => {
    const isPage = req.method === 'GET' && !req.url.startsWith('/api/');
    if (hasWeb && isPage) {
      // SPA: client-side routes all load index.html
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).send({ error: 'Nicht gefunden' });
  });

  return app;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout nach ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
