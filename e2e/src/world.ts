/** One scenario's cast: real browser users, a raw-socket "ghost" and what each of them observed. */
import { io, type Socket } from 'socket.io-client';
import type { Browser, BrowserContext, Page } from 'playwright';
import { emptyIncident, reduce, topic, type IncidentEvent, type IncidentState } from '@cockpit/protocol';
import type { Env } from './env.js';

export class Violation extends Error {}
export const expect = (ok: unknown, message: string): void => {
  if (!ok) throw new Violation(message);
};

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(what: string, fn: () => Promise<T> | T, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Violation(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

export interface Actor {
  name: string;
  label: string;
  context: BrowserContext;
  page: Page;
  id: string;
  token: string;
  frames: string[]; // every websocket frame this browser received
  requests: Array<{ at: number; url: string }>;
  errors: string[];
}

export class Ghost {
  socket!: Socket;
  me = '';
  token = '';
  events = new Map<number, IncidentEvent>();
  /** telemetry truth: drone -> traceSeq -> position, straight from the server */
  truth = new Map<string, Map<number, { lat: number; lon: number; simTs: number }>>();
  latest = new Map<string, number>();
  incidentId = '';

  async connect(env: Env): Promise<void> {
    const res = await api(env, '/api/session', { name: 'Ghost' });
    if (!res.body.token) throw new Error('ghost could not sign in');
    this.me = res.body.sessionId;
    this.token = res.body.token;
    this.socket = io(env.url, { auth: { 'org-id': 'flytbase', token: this.token }, transports: ['websocket'] });
    await new Promise<void>((ok, fail) => {
      this.socket.once('connect', () => ok());
      this.socket.once('connect_error', fail);
    });
    this.socket.on('incident:event', (e: IncidentEvent) => e.incidentId === this.incidentId && this.events.set(e.seq, e));
    this.socket.on('connect', () => void this.follow(this.incidentId).catch(() => undefined));
    // The kick fault drops the ghost too; like the app, it has to come back by itself.
    this.socket.on('disconnect', (reason) => reason === 'io server disconnect' && setTimeout(() => this.socket.connect(), 500));
    for (const drone of ['drone-1', 'drone-2']) {
      const t = topic('flytbase', drone, 'global_position');
      const seen = new Map<number, { lat: number; lon: number; simTs: number }>();
      this.truth.set(drone, seen);
      this.socket.on(t, (p: any) => {
        if (!p?._trace) return;
        seen.set(p._trace.seq, { lat: p.position.latitude, lon: p.position.longitude, simTs: p._trace.simTs });
        this.latest.set(drone, Math.max(this.latest.get(drone) ?? 0, p._trace.seq));
      });
      this.socket.on('connect', () => this.socket.emit('Subscribe', { topic: t }));
      this.socket.emit('Subscribe', { topic: t });
    }
  }

  command(type: string, payload: object = {}, extra: object = {}): Promise<{ ok: boolean; error?: string }> {
    return this.socket.timeout(8000).emitWithAck('incident:command', {
      eventId: `ghost-${Math.random().toString(36).slice(2)}`,
      incidentId: this.incidentId,
      type,
      payload,
      ...extra,
    });
  }

  async follow(id: string): Promise<void> {
    if (!id) return;
    this.incidentId = id;
    const res = await this.socket.timeout(8000).emitWithAck('incident:sync', { incidentId: id, sinceSeq: 0 });
    for (const e of res.events ?? []) this.events.set(e.seq, e);
  }

  state(): IncidentState {
    return [...this.events.values()].sort((a, b) => a.seq - b.seq).reduce(reduce, emptyIncident(this.incidentId));
  }

  close(): void {
    this.socket?.removeAllListeners();
    this.socket?.close();
  }
}

export async function api(env: Env, path: string, body?: unknown, token?: string, method = body ? 'POST' : 'GET') {
  const res = await fetch(env.url + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(env.controlToken ? { 'x-control-token': env.controlToken } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
}

export class World {
  actors = new Map<string, Actor>();
  ghost = new Ghost();
  incidentId = '';
  notes: string[] = [];

  constructor(public env: Env, public browser: Browser) {}

  actor(name: string): Actor {
    const a = this.actors.get(name);
    if (!a) throw new Error(`no actor "${name}" in this scenario`);
    return a;
  }

  async newActor(name: string, opts: { geo?: 'allow' | 'deny'; tiles?: boolean } = {}): Promise<Actor> {
    const context = await this.browser.newContext({
      viewport: { width: 1280, height: 760 },
      geolocation: { latitude: 18.5618, longitude: 73.6951 },
      permissions: opts.geo === 'deny' ? [] : ['geolocation'],
    });
    context.setDefaultTimeout(20_000);
    // Map tiles are not under test; keeping them out makes runs lighter and repeatable.
    if (!opts.tiles) await context.route(/mt\d\.google\.com|tile\.openstreetmap|cesium\.com|virtualearth/, (r) => r.abort());
    const page = await context.newPage();
    const a: Actor = { name, label: name[0].toUpperCase() + name.slice(1), context, page, id: '', token: '', frames: [], requests: [], errors: [] };
    page.on('websocket', (ws) => ws.on('framereceived', (f) => a.frames.push(String(f.payload))));
    page.on('request', (r) => a.requests.push({ at: Date.now(), url: r.url() }));
    page.on('pageerror', (e) => a.errors.push(e.message));
    page.on('dialog', (d) => void d.accept());
    this.actors.set(name, a);
    return a;
  }

  probe(name: string): Promise<any> {
    return this.actor(name).page.evaluate(() => (window as any).__probe?.());
  }

  async fault(kind: string, extra: object = {}): Promise<void> {
    const res = await api(this.env, '/api/control/fault', { kind, ...extra }, this.ghost.token);
    if (res.status !== 200) throw new Error(`fault ${kind} refused (${res.status})`);
  }

  async cleanup(): Promise<void> {
    await api(this.env, '/api/control/fault', undefined, this.ghost.token, 'DELETE').catch(() => undefined);
    this.ghost.close();
    for (const a of this.actors.values()) await a.context.close().catch(() => undefined);
  }
}
