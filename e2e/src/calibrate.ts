/** Measures this machine's normal behaviour, so a slow run can be told apart from a broken one. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, startEnv } from './env.js';
import { launch } from './runner-launch.js';
import { steps } from './steps.js';
import { World, sleep } from './world.js';

const env = await startEnv();
const browser = await launch();
const w = new World(env, browser);
try {
  await w.ghost.connect(env);
  await steps.login(w, { as: 'ana' });
  await steps.create(w, { as: 'ana' });
  const lags: number[] = [];
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    for (const d of (await w.probe('ana')).drones) lags.push((w.ghost.latest.get(d.id) ?? 0) - d.traceSeq);
  }
  lags.sort((a, b) => a - b);
  const at = (q: number) => lags[Math.min(lags.length - 1, Math.floor(q * lags.length))];
  const out = { measuredAt: new Date().toISOString(), samples: lags.length, lagSamples: { p50: at(0.5), p95: at(0.95), max: lags.at(-1) } };
  writeFileSync(join(root, 'e2e', 'calibration.json'), JSON.stringify(out, null, 2));
  console.log(out);
} finally {
  await w.cleanup();
  await browser.close();
  await env.stop();
}
