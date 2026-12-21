/** Event-sourced incidents: the server assigns order, drops duplicates, checks permission and writes the record. */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { canSee, emptyIncident, reduce } from '@cockpit/protocol';
import type { IncidentEvent, IncidentEventType, IncidentState, IncidentSummary, LatLng } from '@cockpit/protocol';
import type { Session } from './auth.js';
import { bug } from './bugs.js';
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
      .map(({ state: s }) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        creatorName: s.creatorName,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        participantCount: Object.values(s.participants).filter((p) => p.present).length,
        joined: !!s.participants[who.sid],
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

  create(who: Session, title: unknown, location: unknown, eventId: unknown): { id: string } | { error: string } {
    const t = typeof title === 'string' ? title.trim() : '';
    if (!t || t.length > 80) return { error: 'Title is required (up to 80 characters).' };
    if (!isPoint(location)) return { error: 'Choose a location.' };
    const startId = typeof eventId === 'string' && eventId ? eventId : randomUUID();
    for (const [id, e] of this.entries) if (e.acks.has(startId)) return { id }; // retried create
    const id = `inc-${randomUUID().slice(0, 8)}`;
    this.entries.set(id, { state: emptyIncident(id), lastHash: GENESIS, acks: new Map() });
    this.commit(id, who, { eventId: startId, type: 'incident.started' }, { title: t, location: { lat: location.lat, lon: location.lon } });
    this.commit(id, who, { eventId: randomUUID(), type: 'participant.joined' }, {});
    return { id };
  }

  command(id: string, who: Session, cmd: Command): Ack {
    const e = this.entries.get(id);
    if (!e) return { ok: false, error: 'unknown incident' };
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
        return done(this.commit(id, who, cmd, { markerId: (p as any).markerId, lat: p.lat, lon: p.lon }));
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
        return done(this.commit(id, who, cmd, { text, to }));
      }
      case 'incident.ended': {
        // PRD-TODO(§7.1): who may end an incident.
        if (!s.participants[who.sid]?.present) return { ok: false, error: 'Join the incident to end it.' };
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

  /** PRD-TODO(§7.5): any signed-in person may review an incident. */
  mayRead(id: string, who: Session): boolean {
    const s = this.state(id);
    return !!s;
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
