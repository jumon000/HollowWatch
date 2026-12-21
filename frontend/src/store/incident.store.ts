import { create as createStore } from 'zustand';
import { emptyIncident, reduce } from '@cockpit/protocol';
import type { IncidentEvent, IncidentEventType, IncidentState, IncidentSummary, LatLng } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { bug } from '../config';
import { socketClient } from '../socket/socket-client';
import { useSession } from '../session';

type Ack = { ok: boolean; seq?: number; error?: string };
export interface Outgoing {
  eventId: string;
  text: string;
  to: 'all' | string[];
  status: 'sending' | 'failed';
  error?: string;
}

interface State {
  list: IncidentSummary[];
  currentId: string | null;
  events: Record<number, IncidentEvent>;
  incident: IncidentState | null;
  online: string[];
  outbox: Outgoing[];
  geo: 'idle' | 'asking' | 'shared' | 'denied';
  error: string;
  busy: boolean;
}

const initial: State = { list: [], currentId: null, events: {}, incident: null, online: [], outbox: [], geo: 'idle', error: '', busy: false };
export const useIncident = createStore<State>(() => ({ ...initial }));
const set = useIncident.setState;
const get = useIncident.getState;

export function uuid(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}-${uuid.n++}`;
}
uuid.n = 0;

export const stateFrom = (id: string, events: IncidentEvent[]): IncidentState =>
  [...events].sort((a, b) => a.seq - b.seq).reduce(reduce, emptyIncident(id));

/** Events are kept by sequence number and replayed, so late or missed ones slot into place. */
function merge(incoming: IncidentEvent[]): void {
  const { currentId, events } = get();
  if (!currentId) return;
  const next = { ...events };
  for (const e of incoming) if (e.incidentId === currentId) next[e.seq] = e;
  const incident = stateFrom(currentId, Object.values(next));
  const seen = new Set(incident.messages.map((m) => m.id));
  set({ events: next, incident, outbox: get().outbox.filter((o) => !seen.has(o.eventId)) });
}

export async function refreshList(): Promise<void> {
  try {
    const res = await apiFetch<{ incidents: IncidentSummary[] }>('/api/incidents');
    set({ list: res.incidents });
  } catch {
    /* offline: keep what we have */
  }
}

export async function sync(): Promise<void> {
  const id = get().currentId;
  if (!id) return;
  try {
    const res = await socketClient.request<{ ok: boolean; events?: IncidentEvent[]; online?: string[] }>('incident:sync', { incidentId: id, sinceSeq: 0 });
    if (res.ok && get().currentId === id) {
      set({ online: res.online ?? [] });
      merge(res.events ?? []);
    } else if (!res.ok) forget();
  } catch {
    /* retried on the next connect */
  }
}

function forget(): void {
  sessionStorage.removeItem('hw.incident');
  set({ currentId: null, events: {}, incident: null, outbox: [], geo: 'idle' });
}

export function open(id: string): void {
  sessionStorage.setItem('hw.incident', id);
  set({ currentId: id, events: {}, incident: null, outbox: [], error: '' });
}

function command(incidentId: string, type: IncidentEventType, payload: Record<string, unknown>, eventId = uuid()): Promise<Ack> {
  const claimed = useSession.getState().me?.role; // the server ignores this and uses the token
  return socketClient.request<Ack>('incident:command', { eventId, incidentId, type, payload, clientTs: Date.now(), role: claimed });
}

async function run(type: IncidentEventType, payload: Record<string, unknown>, eventId?: string): Promise<Ack> {
  const id = get().currentId;
  if (!id) return { ok: false, error: 'no incident' };
  try {
    const ack = await command(id, type, payload, eventId);
    set({ error: ack.ok ? '' : (ack.error ?? 'failed') });
    return ack;
  } catch (e) {
    const error = `Not confirmed (${(e as Error).message}).`;
    set({ error });
    return { ok: false, error };
  }
}

export function askLocation(): void {
  const id = get().currentId;
  const share = (payload: Record<string, unknown>, geo: State['geo']) => {
    set({ geo });
    if (get().currentId === id) void run('participant.located', payload);
  };
  if (!navigator.geolocation) return share({ denied: true }, 'denied');
  set({ geo: 'asking' });
  navigator.geolocation.getCurrentPosition(
    (p) => share({ lat: p.coords.latitude, lon: p.coords.longitude }, 'shared'),
    () => share({ denied: true }, 'denied'),
    { timeout: 10000 },
  );
}

export async function join(id: string): Promise<void> {
  // B1: nothing stops a second click while the first is still on its way.
  if (get().busy && !bug('B1')) return;
  set({ busy: true });
  open(id);
  const ack = await run('participant.joined', {});
  set({ busy: false });
  if (!ack.ok) return forget();
  await sync();
  askLocation();
  void refreshList();
}

export async function create(title: string, location: LatLng): Promise<boolean> {
  if (get().busy) return false;
  set({ busy: true, error: '' });
  try {
    const res = await apiFetch<{ id: string }>('/api/incidents', { method: 'POST', body: { title, location, eventId: uuid() } });
    open(res.id);
    await sync();
    askLocation();
    void refreshList();
    return true;
  } catch (e) {
    set({ error: (e as Error).message });
    return false;
  } finally {
    set({ busy: false });
  }
}

export async function leave(): Promise<void> {
  if ((await run('participant.left', {})).ok) forget();
}
export const end = () => run('incident.ended', {});

let lastMarker: { lat: number; lon: number } | null = null;
export async function placeMarker(at: LatLng): Promise<void> {
  lastMarker = { lat: at.lat, lon: at.lon };
  await run('marker.placed', { markerId: uuid(), ...lastMarker });
}
export const removeMarker = (markerId: string) => run('marker.removed', { markerId });

export async function send(text: string, to: 'all' | string[], eventId = uuid()): Promise<void> {
  const mine: Outgoing = { eventId, text, to, status: 'sending' };
  const others = () => get().outbox.filter((o) => o.eventId !== eventId);
  set({ outbox: [...others(), mine] });
  // B2: the message is shown as delivered before the server has said anything.
  if (bug('B2')) {
    const me = useSession.getState().me!;
    const incident = get().incident;
    if (incident)
      set({ outbox: others(), incident: { ...incident, messages: [...incident.messages, { id: eventId, seq: incident.seq, from: me.sessionId, fromName: me.name, to, text, ts: Date.now() }] } });
  }
  const ack = await run('message.sent', { text, to }, eventId);
  if (bug('B2')) return;
  if (ack.ok) {
    await sync();
    set({ outbox: others() });
  } else set({ outbox: [...others(), { ...mine, status: 'failed', error: ack.error }] });
}

/** Called once by the signed-in shell. */
export function watchIncidents(): () => void {
  set({ ...initial, currentId: sessionStorage.getItem('hw.incident') });
  let wasConnected = false;
  const offs = [
    socketClient.on('incident:event', (e) => merge([e as IncidentEvent])),
    socketClient.on('incidents:changed', () => void refreshList()),
    socketClient.on('incident:presence', (ids) => set({ online: ids as string[] })),
    socketClient.onStatus((s) => {
      if (s !== 'connected') return;
      // B7: after a reconnect the last marker is sent again under a new id, creating a second one.
      if (bug('B7') && wasConnected && lastMarker) void placeMarker(lastMarker);
      wasConnected = true;
      void sync();
      void refreshList();
    }),
  ];
  void refreshList();
  return () => offs.forEach((off) => off());
}
