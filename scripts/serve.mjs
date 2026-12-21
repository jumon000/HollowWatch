#!/usr/bin/env node
// One process tree for a single-service deploy (and for local/e2e runs without Docker):
// MediaMTX (video), the simulator and the backend, which also serves the built frontend.
// Children that exit are restarted. Build the frontend first: npm run build -w frontend
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const slash = (p) => p.replaceAll('\\', '/');

// .env is for local runs; real environment variables win.
if (existsSync(join(root, '.env')))
  for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    // except the model key: a stale machine-wide one must not shadow the project's.
    if (m && (process.env[m[1]] === undefined || (m[1] === 'GEMINI_API_KEY' && m[2]))) process.env[m[1]] = m[2];
  }

const port = process.env.PORT || '4000';
const simPort = process.env.SIM_CONTROL_PORT || '4100';
const env = {
  ...process.env,
  PORT: port,
  SIM_CONTROL_PORT: simPort,
  SIM_URL: `http://127.0.0.1:${simPort}`,
  BACKEND_URL: `http://127.0.0.1:${port}`,
  STATIC_DIR: process.env.STATIC_DIR || join(root, 'frontend', 'dist'),
  DATA_DIR: process.env.DATA_DIR || join(root, 'data'),
  VIDEO_SAMPLE_FILES: process.env.VIDEO_SAMPLE_FILES || [1, 2, 3, 4].map((n) => slash(join(root, 'video', 'samples', `sample-${n}.mp4`))).join(','),
};
const mediamtx = process.env.MEDIAMTX_BIN;
if (process.env.FFMPEG_PATH) env.FFMPEG_PATH = slash(process.env.FFMPEG_PATH);

const children = new Set();
let stopping = false;
function run(name, cmd, args, extraEnv = {}) {
  const child = spawn(cmd, args, { cwd: root, env: { ...env, ...extraEnv }, stdio: 'inherit' });
  children.add(child);
  child.on('error', (e) => console.error(`[serve] ${name}: ${e.message}`));
  child.on('exit', (code) => {
    children.delete(child);
    if (stopping) return;
    console.error(`[serve] ${name} exited (${code}), restarting`);
    setTimeout(() => run(name, cmd, args, extraEnv), 2000);
  });
}
const node = (name, file, extraEnv) => run(name, process.execPath, ['--import', 'tsx', file], extraEnv);

if (mediamtx) run('video', mediamtx, [join(root, 'video', 'mediamtx.native.yml')]);
else console.warn('[serve] MEDIAMTX_BIN not set: running without video');
node('backend', join('backend', 'src', 'index.ts'));
// The simulator needs no secrets beyond its handshake with the backend.
node('simulator', join('simulator', 'src', 'index.ts'), { GEMINI_API_KEY: '', ADMIN_CODE: '', SESSION_SECRET: '' });

const stop = () => {
  stopping = true;
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
