import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { HttpError, parse } from '../lib/http.js';
import {
  DEFAULT_LOGO_SVG,
  ICON_NAMES,
  renderDefaultLogo,
  renderIcon,
  type IconName,
} from '../lib/images.js';
import { getSetting } from '../lib/settings.js';

/** Public: the login page needs name, colours and logo before anyone is logged in. */
export function registerBrandingRoutes(app: FastifyInstance, ctx: Ctx, version: string) {
  const { db, config } = ctx;
  const brandingDir = join(config.UPLOAD_DIR, 'branding');

  app.get('/api/config', async (_req, reply) => {
    const [branding, modules, contact] = await Promise.all([
      getSetting(db, 'branding'),
      getSetting(db, 'modules'),
      getSetting(db, 'contact'),
    ]);
    reply.header('Cache-Control', 'no-cache');
    return {
      version,
      branding: {
        appName: branding.appName,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
        logoUrl: `/icons/logo.png?v=${branding.version}`,
      },
      modules,
      contact,
      maxUploadMb: ctx.config.MAX_UPLOAD_MB,
    };
  });

  app.get('/manifest.webmanifest', async (_req, reply) => {
    const b = await getSetting(db, 'branding');
    const icon = (name: IconName, size: number, purpose = 'any') => ({
      src: `/icons/${name}?v=${b.version}`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose,
    });
    return reply
      .type('application/manifest+json')
      .header('Cache-Control', 'no-cache')
      .send({
        name: b.appName,
        short_name: b.appName,
        lang: 'de-CH',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: b.secondaryColor,
        theme_color: b.secondaryColor,
        icons: [
          icon('icon-192.png', 192),
          icon('icon-512.png', 512),
          icon('maskable-512.png', 512, 'maskable'),
        ],
      });
  });

  app.get('/icons/:name', async (req, reply) => {
    const { name: requested } = parse(z.object({ name: z.string() }), req.params);
    // Only names from the fixed list are used, never the value of the request
    const name = ICON_NAMES.find((n) => n === requested);
    if (!name && requested !== 'logo.png') throw new HttpError(404, 'Symbol nicht gefunden');
    const b = await getSetting(db, 'branding');
    const logo = b.logo
      ? await readFile(join(brandingDir, b.logo))
      : DEFAULT_LOGO_SVG(b.primaryColor);

    let png: Buffer;
    if (!name) {
      png = b.logo ? logo : await renderDefaultLogo(b.primaryColor);
    } else {
      // Icons are generated once per branding version and kept on disk
      const cacheDir = join(brandingDir, `icons-v${b.version}`);
      const file = join(cacheDir, name);
      if (existsSync(file)) {
        png = await readFile(file);
      } else {
        png = await renderIcon(name, logo, b.secondaryColor);
        await mkdir(cacheDir, { recursive: true });
        await writeFile(file, png);
      }
    }
    return reply.type('image/png').header('Cache-Control', 'public, max-age=3600').send(png);
  });
}
