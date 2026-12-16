import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildElectron } from './build-electron.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const DEV_URL = 'http://localhost:5173';

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      http
        .get(url, (res) => {
          res.resume();
          resolve();
        })
        .on('error', () => {
          if (Date.now() - start > timeoutMs) {
            reject(new Error(`Timed out waiting for Vite dev server at ${url}`));
          } else {
            setTimeout(check, 250);
          }
        });
    };
    check();
  });
}

async function run() {
  await buildElectron();

  const viteCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const vite = spawn(viteCmd, ['vite', '--port', '5173', '--strictPort'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  await waitForServer(DEV_URL);

  const electronBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const electronProc = spawn(electronBin, ['electron', '.'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: DEV_URL,
    },
  });

  const cleanup = () => {
    try {
      vite.kill();
    } catch {}
    try {
      electronProc.kill();
    } catch {}
  };

  electronProc.on('close', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
