import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import { requireUser, resolveSession, SESSION_COOKIE } from './auth/session.js';
import type { Ctx } from './context.js';
import { HttpError, registerErrorHandler } from './lib/http.js';
import { Live } from './lib/live.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAttachmentRoutes } from './routes/attachments.js';
import { registerAttendanceRoutes } from './routes/attendance.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerCategoryRoutes } from './routes/categories.js';
import { registerChatRoutes } from './routes/chats.js';
import { registerDocumentRoutes } from './routes/documents.js';
import { registerPlanningRoutes } from './routes/planning.js';
import { Notifier } from './lib/notifier.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerEventRoutes } from './routes/events.js';
import { registerIcalRoutes } from './routes/ical.js';
import { registerPersonExtraRoutes } from './routes/personExtras.js';
import { registerBrandingRoutes } from './routes/branding.js';
import { registerInvitationRoutes } from './routes/invitations.js';
import { registerMeRoutes } from './routes/me.js';
import { registerMessageRoutes } from './routes/messages.js';
import { registerPeopleRoutes } from './routes/people.js';
import { registerSearchRoutes } from './routes/search.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerTodoRoutes } from './routes/todos.js';

export interface AppOptions {
  logger: FastifyBaseLogger;
  version: string;
  ctx: Ctx;
  /** Throws if the database is not reachable. */
  checkDb: () => Promise<void>;
  /** Only for tests: switch off the per-IP limits. */
  disableRateLimit?: boolean;
  /** Folder with the built web app; served if it exists. */
  staticDir?: string;
}

const HEALTH_DB_TIMEOUT_MS = 3000;

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: opts.logger,
    trustProxy: opts.ctx.config.TRUST_PROXY,
    // Log requests, but not the healthcheck that runs every 30 s, and no addresses
    // that contain a secret (calendar subscription, invitation)
    logController: new LogController({
      disableRequestLogging: (req) =>
        req.url === '/api/health' || /^\/(ical|einladung|api\/invite)\//.test(req.url),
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

  registerErrorHandler(app);
  await app.register(cookie);
  await app.register(rateLimit, {
    global: false,
    ...(opts.disableRateLimit ? { allowList: () => true } : {}),
  });
  await app.register(multipart, {
    limits: { fileSize: opts.ctx.config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  });

  await app.register(websocket, { options: { maxPayload: 1024 } });

  // CSRF (plan 13): changing API calls need our own header, which a foreign site
  // cannot send without a CORS preflight (we allow none), and a matching Origin.
  const allowedHosts = new Set<string>();
  if (opts.ctx.config.PUBLIC_URL) allowedHosts.add(new URL(opts.ctx.config.PUBLIC_URL).host);
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    if (req.headers['x-fwzug'] !== '1') throw new HttpError(403, 'Ungültige Anfrage (CSRF)');
    if (req.headers.origin && !sameOrigin(req)) {
      throw new HttpError(403, 'Ungültige Anfrage (Herkunft)');
    }
  });

  function sameOrigin(req: FastifyRequest): boolean {
    try {
      const { host } = new URL(req.headers.origin ?? '');
      return host === req.host || allowedHosts.has(host);
    } catch {
      return false;
    }
  }

  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    const token = req.cookies[SESSION_COOKIE];
    if (token) req.user = await resolveSession(opts.ctx.db, opts.ctx.config.APP_SECRET, token);
  });

  registerAuthRoutes(app, opts.ctx);
  registerMeRoutes(app, opts.ctx);
  registerPeopleRoutes(app, opts.ctx);
  registerInvitationRoutes(app, opts.ctx);
  registerAdminRoutes(app, opts.ctx);
  registerBrandingRoutes(app, opts.ctx, opts.version);
  registerCategoryRoutes(app, opts.ctx);
  const notifier = new Notifier(opts.ctx, app.log);
  app.decorate('notifier', notifier);
  app.addHook('preClose', async () => notifier.close());
  registerNotificationRoutes(app, opts.ctx, notifier);
  registerEventRoutes(app, opts.ctx, notifier);
  registerPersonExtraRoutes(app, opts.ctx);
  registerIcalRoutes(app, opts.ctx);

  const live = new Live(opts.ctx);
  app.addHook('preClose', async () => live.close());
  registerChatRoutes(app, opts.ctx, live);
  registerMessageRoutes(app, opts.ctx, live, notifier);
  registerAttendanceRoutes(app, opts.ctx, live);
  registerTodoRoutes(app, opts.ctx, notifier);
  registerAttachmentRoutes(app, opts.ctx);
  registerDocumentRoutes(app, opts.ctx);
  registerPlanningRoutes(app, opts.ctx);
  registerSearchRoutes(app, opts.ctx);
  registerSystemRoutes(app, opts.ctx, opts.version);
  app.get(
    '/api/live',
    {
      websocket: true,
      // Browsers send cookies with WebSockets from any site, so the origin must match
      preValidation: async (req) => {
        requireUser(req);
        if (!sameOrigin(req)) throw new HttpError(403, 'Ungültige Anfrage (Herkunft)');
      },
    },
    (socket, req) => {
      const user = requireUser(req);
      live.add(socket, user.id, user.sessionId);
    },
  );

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
    const isPage = req.method === 'GET' && !/^\/(api|ical)\//.test(req.url);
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
