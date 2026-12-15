import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const outDir = resolve(rootDir, 'dist-electron');

mkdirSync(outDir, { recursive: true });

const sharedConfig = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['electron', '7zip-bin'],
  sourcemap: true,
  logLevel: 'info',
};

async function run() {
  await Promise.all([
    build({
      ...sharedConfig,
      entryPoints: [resolve(rootDir, 'electron/main.ts')],
      outfile: resolve(outDir, 'main.cjs'),
    }),
    build({
      ...sharedConfig,
      entryPoints: [resolve(rootDir, 'electron/preload.ts')],
      outfile: resolve(outDir, 'preload.cjs'),
    }),
  ]);
  console.log('[build-electron] Bundled main.cjs and preload.cjs');
}

run().catch((err) => {
  console.error('[build-electron] Build failed:', err);
  process.exit(1);
});
