// Live incidents: the frozen contract shared by backend, frontend and the test harness's reference model.
export type Role = 'admin' | 'user';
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
  role: Role;
  present: boolean;
  location: LatLng | null;
  geo: 'unknown' | 'shared' | 'denied';
  joinedAt: number;
}
export interface Marker extends LatLng {
  id: string;
  author: string;
  authorName: string;
  ts: number;
}
export interface Message {
  id: string;
  seq: number;
  from: string;
  fromName: string;
  to: 'all' | string[];
  text: string;
  ts: number;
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
  messages: Message[];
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
  messages: [],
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
        [ev.actor]: { id: ev.actor, name: ev.actorName, role: p.role, present: true, location: null, geo: 'unknown', joinedAt: ev.serverTs },
      };
      break;
    case 'participant.left':
      setWho({ present: false });
      break;
    case 'participant.located':
      setWho(p.denied ? { geo: 'denied', location: null } : { geo: 'shared', location: { lat: p.lat, lon: p.lon } });
      break;
    case 'marker.placed':
      next.markers = { ...s.markers, [p.markerId]: { id: p.markerId, lat: p.lat, lon: p.lon, author: ev.actor, authorName: ev.actorName, ts: ev.serverTs } };
      break;
    case 'marker.removed': {
      const markers = { ...s.markers };
      delete markers[p.markerId];
      next.markers = markers;
      break;
    }
    case 'message.sent':
      if (!ev.redacted) next.messages = [...s.messages, { id: ev.id, seq: ev.seq, from: ev.actor, fromName: ev.actorName, to: p.to, text: p.text, ts: ev.serverTs }];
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
