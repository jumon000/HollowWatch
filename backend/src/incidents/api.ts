/** REST and socket surface for sessions and incidents. Identity and role always come from the token. */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Router, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { canSee } from '@cockpit/protocol';
import type { IncidentEvent } from '@cockpit/protocol';
import { createSession, readToken, type Session } from './auth.js';
import { bug, uiFlags } from './bugs.js';
import { GENESIS, append, hashOf, read } from './ledger.js';
import { IncidentStore, type Command } from './store.js';

interface DroneHost {
  addDrone(b: { latitude: number; longitude: number; hover: boolean }): Promise<{ drone: { id: string } }>;
  removeDrone(id: string): Promise<unknown>;
}

export const bearer = (req: Request): Session | null => readToken((req.get('authorization') ?? '').replace(/^Bearer /, ''));

export function incidentApi(io: Server, dataDir: string, delayMs: () => number = () => 0, sim?: DroneHost) {
  const siteDrone = new Map<string, string>(); // incident id -> hovering drone id
  const store = new IncidentStore(dataDir);
  const sessionsFile = join(dataDir, 'sessions.jsonl');
  const online = new Map<string, number>(); // participant id -> open sockets
  const ns = io.of('/');

  const logSession = (s: Session) => {
    const prior = read<{ hash: string }>(sessionsFile);
    const entry = { seq: prior.length + 1, type: 'session.created', actor: s.sid, actorName: s.name, serverTs: Date.now(), prevHash: prior.at(-1)?.hash ?? GENESIS, hash: '' };
    entry.hash = hashOf(entry);
    append(sessionsFile, entry);
  };

  const presence = () => ns.to('signed-in').emit('incident:presence', [...online.keys()]);

  store.onEvent = (ev: IncidentEvent) => {
    const state = store.state(ev.incidentId)!;
    // Only participants receive an incident's events; a private message only its recipients (B8 sends it to everyone).
    for (const p of Object.values(state.participants)) {
      if (!p.present && !(ev.type === 'participant.left' && p.id === ev.actor)) continue;
      if (bug('B8') || canSee(ev, p.id)) ns.to(`p:${p.id}`).emit('incident:event', ev);
    }
    if (ev.type === 'incident.started' && sim) {
      const at = (ev.payload as { location?: { lat: number; lon: number } }).location;
      if (at) void sim.addDrone({ latitude: at.lat, longitude: at.lon, hover: true }).then((r) => siteDrone.set(ev.incidentId, r.drone.id)).catch(() => undefined);
    }
    if (ev.type === 'incident.ended' && sim) {
      const d = siteDrone.get(ev.incidentId);
      if (d) void sim.removeDrone(d).catch(() => undefined);
      siteDrone.delete(ev.incidentId);
    }
    if (ev.type.startsWith('participant.') || ev.type.startsWith('incident.')) ns.to('signed-in').emit('incidents:changed', {});
  };

  ns.on('connection', (socket) => {
    const who = readToken(socket.handshake.auth?.token);
    if (!who) return; // telemetry-only client: no incident access
    void socket.join(['signed-in', `p:${who.sid}`]);
    online.set(who.sid, (online.get(who.sid) ?? 0) + 1);
    presence();
    socket.on('disconnect', () => {
      const left = (online.get(who.sid) ?? 1) - 1;
      if (left <= 0) online.delete(who.sid);
      else online.set(who.sid, left);
      presence();
    });
    socket.on('incident:command', (msg: Command & { incidentId: string; actor?: string; actorName?: string }, ack?: (a: unknown) => void) => {
      const handle = () => {
        let result: unknown;
        try {
          // B10: the actor is taken from the message instead of the signed token.
          const actor = bug('B10') && typeof msg?.actor === 'string' ? { sid: msg.actor, name: String(msg.actorName ?? msg.actor) } : who;
          result = store.command(String(msg?.incidentId), actor, msg);
        } catch (e) {
          result = { ok: false, error: (e as Error).message };
        }
        ack?.(result);
      };
      const delay = delayMs();
      if (delay > 0) setTimeout(handle, delay);
      else handle();
    });
    socket.on('incident:sync', (msg: { incidentId: string; sinceSeq?: number }, ack?: (a: unknown) => void) => {
      const s = store.state(String(msg?.incidentId));
      if (!s?.participants[who.sid]) return ack?.({ ok: false, error: 'not a participant' });
      ack?.({ ok: true, events: store.events(s.id, who, Number(msg.sinceSeq) || 0), online: [...online.keys()] });
    });
  });

  const router = Router();
  router.post('/session', (req, res) => {
    const out = createSession(req.body?.name);
    if ('error' in out) return res.status(401).json({ error: out.error });
    logSession(out.session);
    res.json({ sessionId: out.session.sid, token: out.token, name: out.session.name, serverNow: Date.now(), ui: uiFlags() });
  });

  const authed = (fn: (req: Request, res: Response, who: Session) => unknown) => (req: Request, res: Response) => {
    const who = bearer(req);
    if (!who) return void res.status(401).json({ error: 'sign in first' });
    fn(req, res, who);
  };
  router.get('/incidents', authed((_req, res, who) => res.json({ incidents: store.list(who) })));
  router.post('/incidents', authed((req, res, who) => {
    const out = store.create(who, req.body?.title, req.body?.location, req.body?.eventId ?? randomUUID());
    res.status('error' in out ? 400 : 200).json(out);
  }));
  router.get('/incidents/:id/events', authed((req, res, who) => {
    if (!store.mayRead(req.params.id, who)) return res.status(403).json({ error: 'not allowed' });
    res.json({ events: store.events(req.params.id, who) });
  }));
  router.get('/incidents/:id/verify', authed((req, res, who) => {
    if (!store.mayRead(req.params.id, who)) return res.status(403).json({ error: 'not allowed' });
    res.json(store.verify(req.params.id));
  }));

  return { router, store, online };
}
