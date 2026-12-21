// Live incidents: the frozen contract shared by backend, frontend and the test harness's reference model.
export interface LatLng {
  lat: number;
  lon: number;
}
export type IncidentEventType =
  | 'incident.started'
  | 'incident.ended'
  | 'participant.joined'
  | 'participant.left'
  | 'participant.located'
  | 'marker.placed'
  | 'marker.removed'
  | 'message.sent'
  | 'message.delivered'
  | 'message.read'
  | 'mark.drawn'
  | 'photo.shared'
  | 'incident.moved'
  | 'participant.connected'
  | 'participant.disconnected'
  | 'sim.event'
  | 'drone.attached'
  | 'drone.detached';

export interface IncidentEvent {
  id: string; // client-generated: idempotency key
  seq: number; // server-assigned, strictly increasing per incident
  incidentId: string;
  type: IncidentEventType;
  actor: string; // participant id
  actorName: string;
  clientTs: number;
  serverTs: number; // authoritative
  payload: Record<string, any>;
  prevHash: string;
  hash: string;
  redacted?: boolean; // set on the way out for a message the reader is not a recipient of
}

export interface Participant {
  id: string;
  name: string;
  present: boolean;
  location: LatLng | null;
  geo: 'unknown' | 'shared' | 'denied';
  joinedAt: number;
  leftAt: number | null;
  /** socket currently open (FR-1.4) */
  connected: boolean;
  lastSeenAt: number;
  locatedAt: number | null;
}
export interface Marker extends LatLng {
  id: string;
  label?: string;
  author: string;
  authorName: string;
  ts: number;
}
/** What a message, photo or mark is about, so it can be understood later (FR-4.4). */
export interface Ref {
  place?: LatLng;
  markId?: string;
  droneId?: string;
}
export interface Message {
  id: string;
  seq: number;
  from: string;
  fromName: string;
  to: 'all' | string[];
  text: string;
  ts: number;
  urgent?: boolean;
  ref?: Ref;
  delivered: string[];
  read: string[];
}
/** A line or an area drawn on the map (FR-4.3). An edit is a new version; the old one is superseded. */
export interface Mark {
  id: string;
  kind: 'line' | 'area';
  label: string;
  points: LatLng[];
  author: string;
  authorName: string;
  ts: number;
  supersedes?: string;
  superseded: boolean;
}
export interface Photo {
  id: string;
  seq: number;
  from: string;
  fromName: string;
  caption: string;
  ts: number;
  ref?: Ref;
}
export interface IncidentState {
  id: string;
  title: string;
  status: 'active' | 'ended';
  createdBy: string;
  creatorName: string;
  location: LatLng | null;
  startedAt: number;
  endedAt: number | null;
  participants: Record<string, Participant>;
  markers: Record<string, Marker>;
  marks: Record<string, Mark>;
  photos: Photo[];
  messages: Message[];
  drones: string[];
  seq: number;
}

export interface IncidentSummary {
  id: string;
  title: string;
  status: 'active' | 'ended';
  creatorName: string;
  startedAt: number;
  endedAt: number | null;
  participantCount: number;
  joined: boolean;
  /** the person asking started this incident */
  owner?: boolean;
}

export const emptyIncident = (id: string): IncidentState => ({
  id,
  title: '',
  status: 'active',
  createdBy: '',
  creatorName: '',
  location: null,
  startedAt: 0,
  endedAt: null,
  participants: {},
  markers: {},
  marks: {},
  photos: [],
  messages: [],
  drones: [],
  seq: 0,
});

/** PURE. Ignores anything at or below the last applied sequence number. */
export function reduce(s: IncidentState, ev: IncidentEvent): IncidentState {
  if (ev.incidentId !== s.id || ev.seq <= s.seq) return s;
  const next: IncidentState = { ...s, seq: ev.seq };
  const p = ev.payload;
  const who = s.participants[ev.actor];
  const setWho = (patch: Partial<Participant>) => {
    if (who) next.participants = { ...s.participants, [ev.actor]: { ...who, ...patch } };
  };
  switch (ev.type) {
    case 'incident.started':
      next.title = p.title;
      next.location = p.location ?? null;
      next.createdBy = ev.actor;
      next.creatorName = ev.actorName;
      next.startedAt = ev.serverTs;
      break;
    case 'incident.ended':
      next.status = 'ended';
      next.endedAt = ev.serverTs;
      break;
    case 'participant.joined':
      next.participants = {
        ...s.participants,
        [ev.actor]: { id: ev.actor, name: ev.actorName, present: true, location: null, geo: 'unknown', joinedAt: ev.serverTs, leftAt: null, connected: true, lastSeenAt: ev.serverTs, locatedAt: null },
      };
      break;
    case 'participant.left':
      setWho({ present: false, leftAt: ev.serverTs, connected: false });
      break;
    case 'participant.connected':
      setWho({ connected: true, lastSeenAt: ev.serverTs });
      break;
    case 'participant.disconnected':
      setWho({ connected: false, lastSeenAt: ev.serverTs });
      break;
    case 'participant.located':
      setWho(p.denied ? { geo: 'denied', location: null } : { geo: 'shared', location: { lat: p.lat, lon: p.lon }, locatedAt: ev.serverTs });
      break;
    case 'incident.moved':
      next.location = p.location ?? s.location;
      break;
    case 'drone.attached':
      if (typeof p.droneId === 'string' && !s.drones.includes(p.droneId)) next.drones = [...s.drones, p.droneId];
      break;
    case 'drone.detached':
      next.drones = s.drones.filter((d) => d !== p.droneId);
      break;
    case 'mark.drawn': {
      const marks = { ...s.marks };
      if (p.supersedes && marks[p.supersedes]) marks[p.supersedes] = { ...marks[p.supersedes], superseded: true };
      marks[p.markId] = { id: p.markId, kind: p.kind, label: p.label ?? '', points: p.points, author: ev.actor, authorName: ev.actorName, ts: ev.serverTs, supersedes: p.supersedes, superseded: false };
      next.marks = marks;
      break;
    }
    case 'photo.shared':
      next.photos = [...s.photos, { id: p.photoId, seq: ev.seq, from: ev.actor, fromName: ev.actorName, caption: p.caption ?? '', ts: ev.serverTs, ref: p.ref }];
      break;
    case 'message.delivered':
    case 'message.read': {
      const key = ev.type === 'message.read' ? 'read' : 'delivered';
      next.messages = s.messages.map((m) => (m.id === p.messageId && !m[key].includes(ev.actor) ? { ...m, [key]: [...m[key], ev.actor] } : m));
      break;
    }
    case 'marker.placed':
      next.markers = { ...s.markers, [p.markerId]: { id: p.markerId, label: p.label, lat: p.lat, lon: p.lon, author: ev.actor, authorName: ev.actorName, ts: ev.serverTs } };
      break;
    case 'marker.removed': {
      const markers = { ...s.markers };
      delete markers[p.markerId];
      next.markers = markers;
      break;
    }
    case 'message.sent':
      if (!ev.redacted) next.messages = [...s.messages, { id: ev.id, seq: ev.seq, from: ev.actor, fromName: ev.actorName, to: p.to, text: p.text, ts: ev.serverTs, urgent: p.urgent === true, ref: p.ref, delivered: [], read: [] }];
      break;
  }
  return next;
}

/** A message to particular people is for the sender and those people only. */
export function canSee(ev: IncidentEvent, participantId: string): boolean {
  if (ev.type !== 'message.sent' || ev.redacted) return true;
  const to = ev.payload.to as 'all' | string[];
  return to === 'all' || ev.actor === participantId || to.includes(participantId);
}
