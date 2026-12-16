import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const sharedConfig = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: [
    'electron',
    'better-sqlite3',
    'electron-updater',
    'exceljs',
    'xlsx',
    'dotenv',
  ],
  alias: {
    '@shared': path.join(rootDir, 'shared'),
  },
};

export async function buildElectron() {
  await esbuild.build({
    ...sharedConfig,
    entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'main.cjs'),
  });

  await esbuild.build({
    ...sharedConfig,
    entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
    outfile: path.join(rootDir, 'dist-electron', 'preload.cjs'),
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildElectron()
    .then(() => console.log('[build-electron] Compiled main.cjs and preload.cjs'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
