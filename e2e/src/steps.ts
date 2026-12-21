/** The vocabulary scenarios are written in: user actions, faults and oracles. Selectors are test ids. */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { root } from './env.js';
import { Violation, World, api, expect, sleep, until, type Actor } from './world.js';

type Args = Record<string, any>;
type Step = (w: World, args: Args) => Promise<void>;

const id = (a: Actor, testid: string) => a.page.getByTestId(testid);
const who = (w: World, args: Args) => w.actor(args.as);
const AGE_LIVE_LIMIT = 3000 + 1500; // the "live" threshold plus sampling slack

async function participantsNamed(w: World, viewer: string, label: string): Promise<number> {
  const p = await w.probe(viewer);
  return (p.participants as any[]).filter((x) => x.name === label).length;
}

async function videoStats(a: Actor) {
  return a.page.evaluate(() => (window as any).__probeVideoStats?.()) as Promise<{ framesDecoded: number; currentTime: number }>;
}

export const steps: Record<string, Step> = {
  // ------------------------------------------------------------ actions
  async login(w, args) {
    const a = await w.newActor(args.as, args);
    await a.page.goto(`${w.env.url}/login?nosplash=1`);
    await id(a, 'login-name').fill(a.label);
    await id(a, 'login-submit').click();
    await id(a, 'me-badge').waitFor();
    const me = await a.page.evaluate(() => JSON.parse(sessionStorage.getItem('hw.session') ?? '{}'));
    a.id = me.sessionId;
    a.token = me.token;
  },
  async create(w, args) {
    const a = who(w, args);
    await a.page.getByTestId(/^device-row-/).first().waitFor();
    await id(a, 'incident-new').click();
    await id(a, 'incident-form-title').fill(args.title ?? 'Perimeter breach');
    await id(a, 'incident-form-loc-drone').click();
    await id(a, 'incident-create').click();
    await id(a, 'incident-leave').waitFor();
    w.incidentId = (await w.probe(args.as)).incident.id;
    await w.ghost.follow(w.incidentId);
    expect((await w.ghost.command('participant.joined')).ok, 'ghost could not join');
    await w.ghost.follow(w.incidentId);
  },
  async join(w, args) {
    const a = who(w, args);
    const button = id(a, `incident-join-${w.incidentId}`);
    await button.waitFor();
    if (args.double) await button.dblclick({ delay: 30 });
    else await button.click();
    await until(`${a.label} to be in the incident after joining`, () => id(a, 'incident-leave').count());
  },
  async leave(w, args) {
    await id(who(w, args), 'incident-leave').click();
  },
  async end(w, args) {
    await id(who(w, args), 'incident-end').click();
    await until('the incident to end', () => w.ghost.state().status === 'ended');
  },
  async say(w, args) {
    const a = who(w, args);
    if (args.to) await id(a, 'msg-recipients').selectOption({ label: w.actor(args.to).label });
    else await id(a, 'msg-recipients').selectOption('all');
    await id(a, 'msg-input').fill(args.text);
    await id(a, 'msg-send').click();
  },
  async mark(w, args) {
    const a = who(w, args);
    const before = (await w.probe(args.as)).markers.length;
    await id(a, 'mark-toggle').click();
    const box = (await id(a, 'map-canvas').boundingBox())!;
    await a.page.mouse.click(box.x + box.width * (args.x ?? 0.55), box.y + box.height * (args.y ?? 0.5));
    await until('the marker to appear', async () => (await w.probe(args.as)).markers.length > before);
  },
  async takeoff(w, args) {
    await api(w.env, '/api/control/command', { deviceId: args.drone ?? 'drone-1', type: 'takeoff' }, w.ghost.token);
  },
  async select(w, args) {
    const a = who(w, args);
    await id(a, `device-row-${args.drone}`).click();
    await id(a, 'drone-card').waitFor();
  },
  async fault(w, args) {
    await w.fault(args.kind, { seconds: args.seconds, value: args.value, deviceId: args.drone });
  },
  async clear(w) {
    await api(w.env, '/api/control/fault', undefined, w.ghost.token, 'DELETE');
  },
  async wait(_w, args) {
    await sleep(args.ms);
  },
  async reconnected(w, args) {
    await until(`${args.as} to reconnect`, async () => (await w.probe(args.as)).connection === 'connected', 30_000);
  },
  async openReview(w, args) {
    const a = who(w, args);
    await id(a, 'tab-review').click();
    await id(a, `review-incident-${w.incidentId}`).click();
    await until('the record to be checked', async () => !/checking/i.test((await id(a, 'ledger-status').textContent()) ?? 'checking'));
  },
  async tamper(w) {
    if (w.env.remote) {
      const r = await api(w.env, '/api/control/tamper', { incidentId: w.incidentId });
      expect(r.body.ok === true, `tamper aid refused (${r.status})`);
      return;
    }
    const file = join(w.env.dataDir!, 'incidents', `${w.incidentId}.jsonl`);
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'tamper.mjs'), file], { encoding: 'utf8' });
    expect(r.status === 0, `tamper script failed: ${r.stderr}`);
  },

  // ------------------------------------------------------------ oracles
  /** Every listed user shows the same people, markers and messages as the reference model. */
  async consistent(w, args) {
    const names: string[] = args.users;
    const ref = () => {
      const s = w.ghost.state();
      return {
        people: Object.values(s.participants).filter((p) => p.present).map((p) => p.name).sort(),
        markers: Object.keys(s.markers),
        messages: s.messages.filter((m) => m.to === 'all').map((m) => m.text),
      };
    };
    const seen = async (n: string) => {
      const p = await w.probe(n);
      return {
        people: (p.participants as any[]).map((x) => x.name).sort(),
        markers: (p.markers as any[]).map((m) => m.id),
        messages: (p.messages as any[]).filter((m) => m.to === 'all').map((m) => m.text),
      };
    };
    for (const n of names) {
      let got: unknown;
      await until(`${n} to match the reference model`, async () => JSON.stringify((got = await seen(n))) === JSON.stringify(ref()), 12_000).catch(() => {
        expect(false, `${n} differs from the reference. app=${JSON.stringify(got)} expected=${JSON.stringify(ref())}`);
      });
    }
  },
  async count(w, args) {
    await sleep(1500);
    const p = await w.probe(args.as);
    if (args.named) {
      const n = await participantsNamed(w, args.as, w.actor(args.named).label);
      expect(n === args.is, `${args.as} lists ${w.actor(args.named).label} ${n} time(s), expected ${args.is}`);
      const server = Object.values(w.ghost.state().participants).filter((x) => x.present && x.name === w.actor(args.named).label).length;
      expect(server === args.is, `the server holds ${server} entries for ${w.actor(args.named).label}, expected ${args.is}`);
    } else {
      expect(p[args.of].length === args.is, `${args.as} has ${p[args.of].length} ${args.of}, expected ${args.is}`);
    }
  },
  /** Right after sending, nothing may look delivered unless the server has it. */
  async noEarlySuccess(w, args) {
    const a = who(w, args);
    const row = id(a, 'msg-thread').locator('li', { hasText: args.text });
    await row.first().waitFor({ timeout: 3000 });
    const looksSent = !((await row.first().getAttribute('class')) ?? '').match(/sending|failed/);
    const onServer = w.ghost.state().messages.some((m) => m.text === args.text);
    expect(!looksSent || onServer, 'message shown as delivered before the server accepted it');
  },
  async private(w, args) {
    await sleep(1500);
    for (const n of args.hiddenFrom as string[]) {
      const a = w.actor(n);
      const probe = JSON.stringify((await w.probe(n)).messages);
      expect(!probe.includes(args.text), `${n} can see a private message in the app`);
      expect(!a.frames.some((f) => f.includes(args.text)), `${n}'s browser received a private message over the network`);
    }
    for (const n of (args.visibleTo ?? []) as string[])
      expect(JSON.stringify((await w.probe(n)).messages).includes(args.text), `${n} did not get the private message`);
  },
  /** What the map shows must be a position the server really sent, and a recent one. */
  async mapTruth(w, args) {
    for (let i = 0; i < (args.samples ?? 6); i++) {
      await sleep(700);
      const p = await w.probe(args.as);
      for (const d of p.drones as any[]) {
        if (!d.shown || d.traceSeq === null) continue;
        const real = w.ghost.truth.get(d.id)?.get(d.traceSeq);
        if (real) expect(Math.abs(real.lat - d.shown.lat) < 1e-9 && Math.abs(real.lon - d.shown.lon) < 1e-9, `${d.id}: map shows a position the server never sent`);
        const newest = w.ghost.latest.get(d.id) ?? 0;
        expect(newest - d.traceSeq <= (args.lag ?? 6), `${d.id}: map is ${newest - d.traceSeq} samples behind`);
      }
    }
  },
  async noRollback(w, args) {
    const last = new Map<string, number>();
    const end = Date.now() + (args.ms ?? 8000);
    while (Date.now() < end) {
      for (const d of (await w.probe(args.as)).drones as any[]) {
        if (d.traceSeq === null) continue;
        expect(d.traceSeq >= (last.get(d.id) ?? 0), `${d.id} went back in time (${last.get(d.id)} -> ${d.traceSeq})`);
        last.set(d.id, d.traceSeq);
      }
      await sleep(120);
    }
  },
  /** "live" is only allowed when the sample on screen is young. */
  async honestFreshness(w, args) {
    const p = await w.probe(args.as);
    for (const d of p.drones as any[]) {
      const sample = w.ghost.truth.get(d.id)?.get(d.traceSeq);
      if (!sample) continue;
      const age = Date.now() - sample.simTs;
      expect(d.freshness !== 'live' || age < AGE_LIVE_LIMIT, `${d.id} is labelled live but its data is ${Math.round(age / 1000)}s old`);
      if (args.stale) expect(d.freshness !== 'live', `${d.id} still labelled live with no new data`);
    }
    const card = id(who(w, args), 'freshness-global_position');
    if (args.stale && (await card.count())) expect(!/\blive\b/i.test((await card.textContent()) ?? ''), 'drone card still says live with no new data');
  },
  async extraFields(w, args) {
    const table = id(who(w, args), 'extra-fields');
    await table.waitFor();
    expect(((await table.textContent()) ?? '').includes(args.field), `field ${args.field} is not presented`);
  },
  async videoPlaying(w, args) {
    const a = who(w, args);
    await until('video frames to advance', async () => {
      const one = await videoStats(a);
      await sleep(700);
      return (await videoStats(a)).framesDecoded > one.framesDecoded;
    });
  },
  /** While pictures are not moving the label must not claim "live". */
  async honestVideo(w, args) {
    const a = who(w, args);
    const end = Date.now() + (args.ms ?? 8000);
    let frozenSince = 0;
    let last = -1;
    while (Date.now() < end) {
      const stats = await videoStats(a);
      const label = ((await id(a, 'video-state').textContent()) ?? '').toLowerCase();
      if (stats.framesDecoded !== last) {
        last = stats.framesDecoded;
        frozenSince = Date.now();
      } else expect(!(label === 'live' && Date.now() - frozenSince > 4500), 'video labelled live while frames are frozen');
      await sleep(400);
    }
  },
  /** Seen from the network: after switching drones the player must fetch the new drone's stream. */
  async videoFollows(w, args) {
    const a = who(w, args);
    const from = Date.now();
    await id(a, `device-row-${args.drone}`).click();
    await until(`a stream request for ${args.drone}`, () => a.requests.some((r) => r.at >= from - 100 && new RegExp(`/${args.drone}/(whep|index\\.m3u8)`).test(r.url)), 10_000).catch(() => {
      expect(false, `selected ${args.drone} but its video stream was never requested`);
    });
  },
  async reviewMatches(w, args) {
    const a = who(w, args);
    const truth = [...w.ghost.events.values()].sort((x, y) => x.seq - y.seq);
    const rows = await a.page.getByTestId(/^review-event-/).evaluateAll((els) =>
      els.map((el) => ({ seq: Number(el.children[0].textContent), who: el.children[2].textContent })),
    );
    expect(rows.length === truth.length, `review shows ${rows.length} of ${truth.length} events`);
    rows.forEach((r, i) => {
      expect(r.seq === truth[i].seq, `review order is wrong at row ${i + 1}: #${r.seq} where #${truth[i].seq} belongs`);
      expect(r.who === truth[i].actorName, `event #${r.seq} is attributed to ${r.who}, not ${truth[i].actorName}`);
    });
  },
  async ledger(w, args) {
    const text = ((await id(who(w, args), 'ledger-status').textContent()) ?? '').toUpperCase();
    const server = (await api(w.env, `/api/incidents/${w.incidentId}/verify`, undefined, w.ghost.token)).body;
    expect(server.ok === args.ok, `server verify says ok=${server.ok}, expected ${args.ok}`);
    expect(args.ok ? text.includes('VERIFIED') : text.includes('BROKEN'), `record badge says "${text}"`);
  },
  /** Actor spoofing: A names B as the actor, once with A's own token and once with a tampered token. */
  async spoofActor(w, args) {
    const a = who(w, args);
    const victim = who(w, { as: args.victim });
    const { io } = await import('socket.io-client');
    const text = `spoofed-${Date.now()}`;
    const send = async (token: string) => {
      const socket = io(w.env.url, { auth: { token }, transports: ['websocket'] });
      await new Promise<void>((ok) => socket.once('connect', () => ok()));
      const ack = await socket
        .timeout(4000)
        .emitWithAck('incident:command', { eventId: `spoof-${Math.random()}`, incidentId: w.incidentId, type: 'message.sent', payload: { text, to: 'all' }, actor: victim.id, actorName: victim.label })
        .catch(() => ({ ok: false }));
      socket.close();
      return ack as { ok: boolean };
    };
    await send(a.token);
    await send(a.token.slice(0, -2) + (a.token.endsWith('AA') ? 'BB' : 'AA'));
    await sleep(1500);
    const sent = [...w.ghost.events.values()].filter((e) => e.type === 'message.sent' && (e.payload as any).text === text);
    expect(sent.every((e) => e.actor === a.id), `a message was attributed to ${sent.find((e) => e.actor !== a.id)?.actorName ?? 'someone else'}`);
    expect(!sent.some((e) => e.actor === victim.id), 'the victim was shown as the author of a forged message');
  },
  /** A signed-in person who never joined cannot post into the incident. */
  async outsiderPost(w, args) {
    const a = who(w, args);
    const res = await api(w.env, `/api/incidents/${w.incidentId}/events`, undefined, a.token);
    const { io } = await import('socket.io-client');
    const socket = io(w.env.url, { auth: { token: a.token }, transports: ['websocket'] });
    await new Promise<void>((ok) => socket.once('connect', () => ok()));
    const before = w.ghost.events.size;
    const ack = (await socket.timeout(4000).emitWithAck('incident:command', { eventId: `out-${Math.random()}`, incidentId: w.incidentId, type: 'message.sent', payload: { text: 'let me in', to: 'all' } }).catch(() => ({ ok: false }))) as { ok: boolean };
    socket.close();
    await sleep(1000);
    expect(!ack.ok, `a non-participant posted into the incident (${res.status})`);
    expect(w.ghost.events.size === before, 'a ledger event exists for a non-participant');
  },
  async geoDenied(w, args) {
    const a = who(w, args);
    await until('the location refusal to show', async () => /location off/i.test((await id(a, 'geo-status').textContent()) ?? ''));
    await sleep(1500);
    const s = w.ghost.state();
    const me = Object.values(s.participants).find((p) => p.name === a.label);
    expect(me?.present, 'a user who refused location was dropped from the incident');
    expect(!me?.location, 'a location exists for a user who refused it');
  },
  async loginRefused(w, args) {
    const a = await w.newActor(args.as);
    await a.page.goto(`${w.env.url}/login?nosplash=1`);
    await id(a, 'login-submit').click();
    await id(a, 'login-error').waitFor();
    await id(a, 'login-name').fill('Mallory');
    expect(!(await id(a, 'me-badge').count()), 'signed in without a name');
    expect(!(await a.page.locator('input[type=radio]').count()), 'a role choice is still on the login page');
  },
  async secondTab(w, args) {
    const a = who(w, args);
    const tab = await a.context.newPage();
    await tab.goto(`${w.env.url}/dashboard?nosplash=1`);
    await tab.getByTestId('login-name').waitFor();
    await tab.close();
  },
  /** Themes x viewports: no sideways scrolling, controls reachable, every control has a name. */
  async layout(w, args) {
    const a = who(w, args);
    for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
      await a.page.setViewportSize({ width, height });
      for (const _theme of [0, 1]) {
        await id(a, 'theme-toggle').click();
        const report = await a.page.evaluate(() => {
          const over = document.documentElement.scrollWidth - window.innerWidth;
          const unnamed = [...document.querySelectorAll('button,input,select,a[href]')].filter((el) => {
            const h = el as HTMLInputElement;
            return h.offsetParent !== null && !(h.getAttribute('aria-label') || h.textContent?.trim() || h.labels?.length || h.title);
          }).length;
          return { over, unnamed };
        });
        expect(report.over <= 1, `page scrolls sideways at ${width}px (${report.over}px)`);
        expect(report.unnamed === 0, `${report.unnamed} control(s) without an accessible name at ${width}px`);
      }
    }
  },
  async keyboard(w, args) {
    const a = who(w, args);
    await id(a, 'incident-new').focus();
    await a.page.keyboard.press('Enter');
    await id(a, 'incident-form-title').fill('Keyboard only');
    await id(a, 'incident-form-loc-drone').focus();
    await a.page.keyboard.press('Enter');
    await id(a, 'incident-create').focus();
    await a.page.keyboard.press('Enter');
    await id(a, 'incident-leave').waitFor();
  },
  async askHollow(w, args) {
    const a = who(w, args);
    if (w.env.remote) {
      // On the public product Hollow would call the real model, so the tester asks through the free stub.
      const r = await api(w.env, '/api/assistant/chat', { message: args.question ?? 'What is happening?', incidentId: w.incidentId }, a.token);
      const text = String(r.body.reply ?? '');
      expect(r.status === 200, `Hollow answered ${r.status}`);
      for (const t of (args.has ?? []) as string[]) expect(text.includes(t), `Hollow's context is missing "${t}"`);
      for (const t of (args.hides ?? []) as string[]) expect(!text.includes(t), `Hollow leaked "${t}"`);
      return;
    }
    if (!(await id(a, 'hollow-panel').count())) await id(a, 'hollow-open').click();
    await id(a, 'hollow-input').fill(args.question ?? 'What is happening?');
    await until('Hollow to be ready', async () => id(a, 'hollow-send').isEnabled());
    const n = await a.page.locator('.hollow-panel li').count();
    await id(a, 'hollow-send').click();
    const reply = id(a, `hollow-msg-${n + 1}`);
    await reply.waitFor();
    const text = (await reply.textContent()) ?? '';
    for (const t of (args.has ?? []) as string[]) expect(text.includes(t), `Hollow's context is missing "${t}"`);
    for (const t of (args.hides ?? []) as string[]) expect(!text.includes(t), `Hollow leaked "${t}"`);
  },
  /** After login the dashboard must show the top bar and controls, and either a live map or MAP UNAVAILABLE. Never blank. */
  async dashboardRenders(w, args) {
    const a = await w.newActor(args.as, args);
    await a.page.goto(`${w.env.url}/?nosplash=1`);
    await id(a, 'login-name').fill(a.label);
    await id(a, 'login-submit').click();
    const deadline = Date.now() + 15_000;
    let seen = '';
    for (;;) {
      const top = await id(a, 'me-badge').count();
      const panel = await id(a, 'incident-new').count();
      const unavailable = await id(a, 'map-unavailable').count();
      const canvas = await a.page.evaluate(() => {
        const c = document.querySelector('canvas');
        return !!c && c.clientWidth > 0 && c.clientHeight > 0;
      });
      seen = `topbar=${top} controls=${panel} mapCanvas=${canvas} mapUnavailable=${unavailable} dom=${await a.page.evaluate(() => document.getElementsByTagName('*').length)}`;
      if (top && panel && (canvas || unavailable)) return;
      if (Date.now() > deadline) throw new Violation(`the dashboard did not appear (${seen})`);
      await sleep(300);
    }
  },
  async splash(w, args) {
    const a = await w.newActor(args.as);
    await a.page.goto(`${w.env.url}/`);
    await id(a, 'splash').waitFor();
    await id(a, 'splash-skip').click();
    await id(a, 'login-name').waitFor();
    await a.page.reload();
    await id(a, 'login-name').waitFor();
    expect(!(await id(a, 'splash').count()), 'splash shown twice in one session');
  },
  async noPageErrors(w) {
    for (const a of w.actors.values()) expect(a.errors.length === 0, `${a.name} hit a script error: ${a.errors[0]}`);
  },
};
