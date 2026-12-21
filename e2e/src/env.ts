/** The system under test: a local stack started by the harness, or an already running one (E2E_BASE_URL). */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface Env {
  url: string;
  /** CONTROL_TOKEN for a protected public product (faults, tamper aid, Hollow stub) */
  controlToken: string;
  remote: boolean;
  dataDir: string | null;
  hasVideo: boolean;
  stop: () => Promise<void>;
}

function dotenv(): Record<string, string> {
  const file = join(root, '.env');
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, 'utf8').split(/\r?\n/).flatMap((l) => {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l);
      return m ? [[m[1], m[2]]] : [];
    }),
  );
}

async function healthy(url: string): Promise<any> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export async function startEnv(): Promise<Env> {
  const remote = (process.env.E2E_BASE_URL || process.env.PRODUCT_URL)?.replace(/\/$/, '');
  const settings = { ...dotenv(), ...process.env } as Record<string, string>;
  if (remote) {
    // A free Render service may be asleep: give it up to two minutes to wake.
    let health = await healthy(remote);
    for (let i = 0; !health && i < 24; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      health = await healthy(remote);
    }
    if (!health) throw new Error(`not reachable: ${remote}`);
    return { url: remote, controlToken: settings.CONTROL_TOKEN ?? '', remote: true, dataDir: null, hasVideo: health.video === 'up', stop: async () => {} };
  }
  const port = settings.E2E_PORT || '4310';
  const url = `http://127.0.0.1:${port}`;
  if (await healthy(url)) throw new Error(`something is already listening on ${url}`);
  const dataDir = mkdtempSync(join(tmpdir(), 'hw-e2e-'));
  mkdirSync(join(root, 'e2e', 'reports'), { recursive: true });
  const log = createWriteStream(join(root, 'e2e', 'reports', 'stack.log'));
  const child: ChildProcess = spawn(process.execPath, [join(root, 'scripts', 'serve.mjs')], {
    cwd: root,
    env: {
      ...process.env,
      PORT: port,
      SIM_CONTROL_PORT: '4311',
      DATA_DIR: dataDir,
      TEST_PROBE: '1',
      ASSISTANT_MODE: process.env.ASSISTANT_MODE || 'stub',
      SIM_DRONES: '2',
      PROTECT_CONTROL: 'false',
      VIDEO_TRANSPORT: process.env.VIDEO_TRANSPORT || 'whep',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.stdout!.pipe(log, { end: false });
  child.stderr!.pipe(log, { end: false });
  const stop = async () => {
    // the supervisor's children go with it
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else if (child.pid) process.kill(-child.pid, 'SIGTERM');
    log.end();
  };
  const deadline = Date.now() + 60_000;
  for (;;) {
    const h = await healthy(url);
    if (h?.simulator === 'connected' && (h.video === 'up' || !settings.MEDIAMTX_BIN))
      return { url, controlToken: '', remote: false, dataDir, hasVideo: h.video === 'up', stop };
    if (Date.now() > deadline) {
      await stop();
      throw new Error('stack did not become healthy; see e2e/reports/stack.log');
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}
