/** Regenerates docs/screenshots from the running app (with real map tiles). */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, startEnv } from './env.js';
import { launch } from './runner-launch.js';
import { steps } from './steps.js';
import { World, sleep } from './world.js';

const out = join(root, 'docs', 'screenshots');
mkdirSync(out, { recursive: true });
const env = await startEnv();
const browser = await launch();
const w = new World(env, browser);
const shot = (name: string, file: string) => w.actor(name).page.screenshot({ path: join(out, file) });
try {
  await w.ghost.connect(env);
  const s = await w.newActor('splash');
  await s.page.goto(env.url);
  await sleep(2300);
  await shot('splash', 'splash.png');
  await steps.login(w, { as: 'ola', role: 'ola', tiles: true });
  await steps.login(w, { as: 'ana', tiles: true });
  const ola = w.actor('ola').page;
  await ola.getByTestId('theme-toggle').click();
  await steps.create(w, { as: 'ola', title: 'North gate breach' });
  await steps.join(w, { as: 'ana' });
  await w.ghost.command('participant.left');
  await steps.takeoff(w, { drone: 'drone-1' });
  await steps.say(w, { as: 'ana', text: 'Fence cut near the north gate' });
  await steps.say(w, { as: 'ola', text: 'Drone 1 is on its way' });
  await sleep(2000);
  await steps.mark(w, { as: 'ana', x: 0.62, y: 0.45 });
  await sleep(6000);
  await shot('ola', 'live.png');
  await steps.select(w, { as: 'ola', drone: 'drone-1' });
  await sleep(5000);
  await shot('ola', 'drone.png');
  await ola.getByTestId('drone-card-close').click();
  await steps.askHollow(w, { as: 'ola', question: 'Summarise this incident and the drone status.' });
  await shot('ola', 'hollow.png');
  await ola.getByTestId('hollow-open').click();
  await ola.getByTestId('incident-end').click();
  await sleep(1500);
  await steps.openReview(w, { as: 'ola' });
  await sleep(4000);
  await shot('ola', 'review.png');
  console.log('saved to docs/screenshots');
} finally {
  await w.cleanup();
  await browser.close();
  await env.stop();
}
