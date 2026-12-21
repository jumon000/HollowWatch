/** Event-sourced incidents: the server assigns order, drops duplicates, checks permission and writes the record. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canSee, emptyIncident, reduce } from '@cockpit/protocol';
import type { IncidentEvent, IncidentEventType, IncidentState, IncidentSummary, LatLng } from '@cockpit/protocol';
import type { Session } from './auth.js';
import { bug } from './bugs.js';
import { inviteLooksValid, inviteMatches } from './auth.js';
import { GENESIS, append, hashOf, read, verify } from './ledger.js';

export type Ack = { ok: true; seq: number } | { ok: false; error: string };
export interface Command {
  eventId: string;
  type: IncidentEventType;
  payload?: Record<string, any>;
  clientTs?: number;
}
interface Entry {
  state: IncidentState;
  lastHash: string;
  acks: Map<string, Ack>;
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const cleanRef = (r: any) => (r && typeof r === 'object' ? { place: isPoint(r.place) ? { lat: r.place.lat, lon: r.place.lon } : undefined, markId: typeof r.markId === 'string' ? r.markId.slice(0, 60) : undefined, droneId: typeof r.droneId === 'string' ? r.droneId.slice(0, 60) : undefined } : undefined);
const isPoint = (p: any): p is LatLng => !!p && num(p.lat, -90, 90) && num(p.lon, -180, 180);

export class IncidentStore {
  private entries = new Map<string, Entry>();
  onEvent: (ev: IncidentEvent) => void = () => {};

  constructor(private dir: string) {
    const folder = join(dir, 'incidents');
    if (!existsSync(folder)) return;
    for (const f of readdirSync(folder).filter((x) => x.endsWith('.jsonl'))) {
      const id = f.slice(0, -6);
      const events = read<IncidentEvent>(join(folder, f));
      this.entries.set(id, {
        state: events.reduce(reduce, emptyIncident(id)),
        lastHash: events.at(-1)?.hash ?? GENESIS,
        acks: new Map(events.map((e) => [e.id, { ok: true, seq: e.seq }])),
      });
    }
  }

  private file = (id: string) => join(this.dir, 'incidents', `${id}.jsonl`);
  state = (id: string): IncidentState | undefined => this.entries.get(id)?.state;

  list(who: Session): IncidentSummary[] {
    return [...this.entries.values()]
      .filter(({ state: s }) => !who.inc || (s.id === who.inc && (s.status === 'active' || bug('B14'))))
      .map(({ state: s }) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        creatorName: s.creatorName,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        participantCount: Object.values(s.participants).filter((p) => p.present).length,
        joined: !!s.participants[who.sid],
        owner: s.createdBy === who.sid,
      }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  private commit(id: string, who: Session, cmd: Command, payload: Record<string, any>): IncidentEvent {
    const e = this.entries.get(id)!;
    const ev: IncidentEvent = {
      id: cmd.eventId,
      seq: e.state.seq + 1,
      incidentId: id,
      type: cmd.type,
      actor: who.sid,
      actorName: who.name,
      clientTs: typeof cmd.clientTs === 'number' ? cmd.clientTs : Date.now(),
      serverTs: Date.now(),
      payload,
      prevHash: e.lastHash,
      hash: '',
    };
    ev.hash = hashOf(ev);
    append(this.file(id), ev);
    e.state = reduce(e.state, ev);
    e.lastHash = ev.hash;
    e.acks.set(ev.id, { ok: true, seq: ev.seq });
    this.onEvent(ev);
    return ev;
  }

  create(who: Session, title: unknown, location: unknown, eventId: unknown, drones: unknown = []): { id: string } | { error: string } {
    if (who.inc) return { error: 'not allowed' };
    const t = typeof title === 'string' ? title.trim() : '';
    if (!t || t.length > 80) return { error: 'Title is required (up to 80 characters).' };
    if (!isPoint(location)) return { error: 'Choose a location.' };
    const startId = typeof eventId === 'string' && eventId ? eventId : randomUUID();
    for (const [id, e] of this.entries) if (e.acks.has(startId)) return { id }; // retried create
    const id = `inc-${randomUUID().slice(0, 8)}`;
    this.entries.set(id, { state: emptyIncident(id), lastHash: GENESIS, acks: new Map() });
    this.commit(id, who, { eventId: startId, type: 'incident.started' }, { title: t, location: { lat: location.lat, lon: location.lon } });
    this.commit(id, who, { eventId: randomUUID(), type: 'participant.joined' }, {});
    for (const d of Array.isArray(drones) ? drones.slice(0, 20) : []) if (typeof d === 'string') this.commit(id, who, { eventId: randomUUID(), type: 'drone.attached' }, { droneId: d.slice(0, 60) });
    return { id };
  }

  command(id: string, who: Session, cmd: Command): Ack {
    const e = this.entries.get(id);
    if (!e) return { ok: false, error: 'unknown incident' };
    if (who.inc && who.inc !== id) return { ok: false, error: 'not allowed' }; // an invite reaches one incident only
    if (!cmd || typeof cmd.eventId !== 'string' || !cmd.eventId) return { ok: false, error: 'invalid command' };
    const seen = e.acks.get(cmd.eventId);
    const joining = cmd.type === 'participant.joined';
    if (seen && !(bug('B1') && joining)) return seen; // duplicate delivery: same answer, no new event
    const s = e.state;
    const me = s.participants[who.sid];
    const p = cmd.payload ?? {};
    const done = (ev: IncidentEvent): Ack => ({ ok: true, seq: ev.seq });
    if (s.status !== 'active') return { ok: false, error: 'This incident has ended.' };

    if (joining) {
      if (me?.present) {
        // B1: the server's duplicate check is skipped, so a second click adds the same person again.
        if (bug('B1')) return done(this.commit(id, { ...who, sid: `${who.sid}~${s.seq}` }, { ...cmd, eventId: randomUUID() }, {}));
        return { ok: true, seq: s.seq };
      }
      return done(this.commit(id, who, cmd, {}));
    }
    if (!me?.present) return { ok: false, error: 'Join the incident first.' };

    switch (cmd.type) {
      case 'participant.left':
        return done(this.commit(id, who, cmd, {}));
      case 'participant.located': {
        if (p.denied === true) {
          const ack = done(this.commit(id, who, cmd, { denied: true }));
          // B12: someone who refuses location is silently dropped from the incident.
          if (bug('B12')) this.commit(id, who, { eventId: randomUUID(), type: 'participant.left' }, {});
          return ack;
        }
        if (!isPoint(p)) return { ok: false, error: 'invalid location' };
        return done(this.commit(id, who, cmd, { lat: p.lat, lon: p.lon }));
      }
      case 'marker.placed':
        if (!isPoint(p) || typeof (p as any).markerId !== 'string') return { ok: false, error: 'invalid marker' };
        return done(this.commit(id, who, cmd, { markerId: (p as any).markerId, label: typeof (p as any).label === 'string' ? (p as any).label.slice(0, 40) : undefined, lat: p.lat, lon: p.lon }));
      case 'mark.drawn': {
        const pts = Array.isArray(p.points) ? p.points : [];
        const kind = p.kind === 'area' ? 'area' : p.kind === 'line' ? 'line' : '';
        if (!kind || typeof p.markId !== 'string' || pts.length < (kind === 'area' ? 3 : 2) || pts.length > 200 || !pts.every(isPoint)) return { ok: false, error: 'invalid shape' };
        if (p.supersedes && !s.marks[p.supersedes]) return { ok: false, error: 'unknown mark' };
        return done(this.commit(id, who, cmd, { markId: p.markId, kind, label: String(p.label ?? '').slice(0, 40), points: pts.map((q: LatLng) => ({ lat: q.lat, lon: q.lon })), supersedes: p.supersedes }));
      }
      case 'incident.moved':
        if (s.createdBy !== who.sid) return { ok: false, error: 'Only the person who started the incident can move it.' };
        if (!isPoint(p.location)) return { ok: false, error: 'invalid location' };
        return done(this.commit(id, who, cmd, { location: { lat: p.location.lat, lon: p.location.lon } }));
      case 'drone.attached':
      case 'drone.detached':
        if (s.createdBy !== who.sid) return { ok: false, error: 'Only the person who started the incident can change its drones.' };
        if (typeof p.droneId !== 'string') return { ok: false, error: 'invalid drone' };
        return done(this.commit(id, who, cmd, { droneId: p.droneId }));
      case 'photo.shared':
        if (typeof p.photoId !== 'string' || !this.hasPhoto(id, p.photoId)) return { ok: false, error: 'unknown photo' };
        return done(this.commit(id, who, cmd, { photoId: p.photoId, caption: String(p.caption ?? '').slice(0, 200), ref: cleanRef(p.ref) }));
      case 'message.delivered':
      case 'message.read': {
        const m = s.messages.find((x) => x.id === p.messageId);
        if (!m || m.from === who.sid || (m.to !== 'all' && !m.to.includes(who.sid))) return { ok: false, error: 'not a recipient' };
        const key = cmd.type === 'message.read' ? 'read' : 'delivered';
        if (m[key].includes(who.sid)) return { ok: true, seq: s.seq };
        return done(this.commit(id, who, cmd, { messageId: m.id }));
      }
      case 'marker.removed': {
        const m = s.markers[p.markerId];
        if (!m) return { ok: false, error: 'unknown marker' };
        // PRD-TODO(§7.4): who may remove a marker.
        
        return done(this.commit(id, who, cmd, { markerId: p.markerId }));
      }
      case 'message.sent': {
        const text = typeof p.text === 'string' ? p.text.trim() : '';
        const to: 'all' | string[] = p.to === 'all' ? 'all' : Array.isArray(p.to) ? p.to.filter((x: unknown) => typeof x === 'string' && !!s.participants[x as string]) : [];
        if (!text || text.length > 500 || (to !== 'all' && to.length === 0)) return { ok: false, error: 'invalid message' };
        return done(this.commit(id, who, cmd, { text, to, urgent: p.urgent === true, ref: cleanRef(p.ref) }));
      }
      case 'incident.ended': {
        // FR-1.5: the owner (whoever started it) ends the incident. B14 is in the API layer (access is not revoked).
        if (s.createdBy !== who.sid) return { ok: false, error: 'Only the person who started the incident can end it.' };
        return done(this.commit(id, who, cmd, {}));
      }
      default:
        return { ok: false, error: 'unsupported command' };
    }
  }

  /** The record as this person may read it, read from disk so tampering shows. Others' private messages are blanked. */
  events(id: string, who: Session, sinceSeq = 0): IncidentEvent[] {
    return read<IncidentEvent>(this.file(id))
      .filter((e) => e.seq > sinceSeq)
      .map((e) => (bug('B8') || canSee(e, who.sid) ? e : { ...e, payload: {}, redacted: true }));
  }

  /** Full sessions may review any ended incident; an invite session reaches its own incident only, live only (B14: also after the end). */
  mayRead(id: string, who: Session): boolean {
    const s = this.state(id);
    if (!s) return false;
    if (!who.inc) return true;
    return who.inc === id && (s.status === 'active' || s.createdBy === who.sid || bug('B14'));
  }

  /** Live access: an invite session loses it the moment the incident ends. */
  liveAccess(id: string, who: Session): boolean {
    const s = this.state(id);
    return !!s?.participants[who.sid] && (!who.inc || (who.inc === id && (s.status === 'active' || bug('B14'))));
  }

  /** Find the incident an invite token opens. B15: only the shape of the token is checked. */
  byInvite(token: unknown): { id: string } | { error: string } {
    if (!inviteLooksValid(token)) return { error: 'This link is not valid.' };
    const all = [...this.entries.values()].map((e) => e.state);
    const hit = bug('B15') ? all.filter((s) => s.status === 'active').sort((a, b) => b.startedAt - a.startedAt)[0] : all.find((s) => inviteMatches(s.id, token));
    if (!hit) return { error: 'This link is not valid.' };
    if (hit.status !== 'active') return { error: 'This incident has ended.' };
    return { id: hit.id };
  }

  /** Socket opened or closed: record it for everyone present in an active incident (FR-1.4). */
  presence(sid: string, connected: boolean): void {
    for (const [id, e] of this.entries) {
      const me = e.state.participants[sid];
      if (e.state.status !== 'active' || !me?.present || me.connected === connected) continue;
      this.commit(id, { sid, name: me.name }, { eventId: randomUUID(), type: connected ? 'participant.connected' : 'participant.disconnected' }, {});
    }
  }

  private photoPath = (id: string, photo: string) => join(this.dir, 'photos', id, `${photo}.jpg`);
  hasPhoto = (id: string, photo: string) => /^[a-f0-9-]{8,40}$/.test(photo) && existsSync(this.photoPath(id, photo));
  savePhoto(id: string, photo: string, jpeg: Buffer): void {
    mkdirSync(join(this.dir, 'photos', id), { recursive: true });
    writeFileSync(this.photoPath(id, photo), jpeg);
  }
  readPhoto = (id: string, photo: string): Buffer | null => (this.hasPhoto(id, photo) ? readFileSync(this.photoPath(id, photo)) : null);

  /** Lab reset: delete incidents started at or after `since` and everything stored for them. */
  purge(since: number): string[] {
    const gone: string[] = [];
    for (const [id, e] of [...this.entries]) {
      if (e.state.startedAt < since) continue;
      this.entries.delete(id);
      rmSync(this.file(id), { force: true });
      rmSync(join(this.dir, 'photos', id), { recursive: true, force: true });
      gone.push(id);
    }
    return gone;
  }

  /** Test aid (control-token only): edits one entry in the middle of a record so verification must notice. */
  tamper(id: string): boolean {
    const file = this.file(id);
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    if (lines.length < 3) return false;
    const i = Math.floor((lines.length - 1) / 2);
    const entry = JSON.parse(lines[i]);
    entry.actorName = `${entry.actorName} (edited)`;
    lines[i] = JSON.stringify(entry);
    writeFileSync(file, lines.join('\n') + '\n');
    return true;
  }

  verify(id: string) {
    return verify(read<Record<string, any>>(this.file(id)));
  }
}
