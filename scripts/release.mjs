import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(rootDir, '.env') });

const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

const owner = process.env.GH_OWNER || pkg.build?.publish?.[0]?.owner;
const repo = process.env.GH_REPO || pkg.build?.publish?.[0]?.repo;

if (!owner || owner === 'YOUR_GITHUB_USERNAME') {
  console.error(
    'ERROR: Set GH_OWNER in .env (or build.publish[0].owner in package.json) to your GitHub username before publishing.'
  );
  process.exit(1);
}

if (!process.env.GH_TOKEN) {
  console.error('ERROR: GH_TOKEN environment variable (or .env entry) is required to publish to GitHub Releases.');
  process.exit(1);
}

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';

console.log(`[release] Building v${pkg.version} for ${owner}/${repo}...`);
const buildRes = spawnSync(npmCmd, ['run', 'build'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (buildRes.status !== 0) process.exit(buildRes.status ?? 1);

const publishArgs = [
  'electron-builder',
  '--win',
  '--publish',
  'always',
  `-c.publish.provider=github`,
  `-c.publish.owner=${owner}`,
  `-c.publish.repo=${repo}`,
];

const pubRes = spawnSync(npxCmd, publishArgs, {
  cwd: rootDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});

process.exit(pubRes.status ?? 0);
