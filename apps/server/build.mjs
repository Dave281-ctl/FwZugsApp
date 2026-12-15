// Bundles the server with esbuild. Dependencies stay external (node_modules).
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const rootPkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
const version = process.env.APP_VERSION || rootPkg.version;

await build({
  entryPoints: ['src/server.ts', 'src/healthcheck.ts', 'src/restore.ts', 'src/extractWorker.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  define: { __APP_VERSION__: JSON.stringify(version) },
  logLevel: 'info',
});
