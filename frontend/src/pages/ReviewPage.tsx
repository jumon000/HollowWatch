import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type { IncidentEvent } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { bug } from '../config';
import { stateFrom, useIncident } from '../store/incident.store';
import { TESTIDS, reviewEventTestId, reviewIncidentTestId } from '../testids';
import { verifyChain, type Verdict } from '../verify';

const CesiumMap = lazy(() => import('../components/CesiumMap').then((m) => ({ default: m.CesiumMap })));
const when = (ts: number) => new Date(ts).toLocaleString();

const pt = (v: any) => (typeof v?.lat === 'number' && typeof v?.lon === 'number' ? `${v.lat.toFixed(5)}, ${v.lon.toFixed(5)}` : 'unknown place');

function describe(e: IncidentEvent, name: (id: string) => string): string {
  const p = e.payload ?? {};
  switch (e.type) {
    case 'incident.started': return `Started "${p.title}"`;
    case 'incident.ended': return 'Ended the incident';
    case 'participant.joined': return 'Joined';
    case 'participant.left': return 'Left';
    case 'participant.located': return p.denied ? 'Declined to share location' : `Shared location ${pt(p)}`;
    case 'marker.placed': return `Placed a marker at ${pt(p)}`;
    case 'marker.removed': return 'Removed a marker';
    case 'message.sent': return e.redacted ? 'Sent a private message' : `${p.urgent ? 'URGENT ' : ''}To ${p.to === 'all' ? 'all' : (p.to as string[]).map(name).join(', ')}: ${p.text}`;
    case 'participant.connected': return 'Connected';
    case 'participant.disconnected': return 'Disconnected';
    case 'incident.moved': return `Moved the incident to ${pt(p.location)}`;
    case 'mark.drawn': return `Drew ${p.kind} "${p.label}" (${(p.points ?? []).length} points, first ${pt(p.points?.[0])})${p.supersedes ? ' — replaces an earlier shape' : ''}`;
    case 'photo.shared': return `Shared a photo${p.ref?.place ? ` at ${pt(p.ref.place)}` : ''}${p.caption ? `: ${p.caption}` : ''}`;
    case 'message.delivered': return 'Message delivered to them';
    case 'message.read': return 'Read a message';
    case 'drone.attached': return `Attached drone ${p.droneId}`;
    case 'drone.detached': return `Detached drone ${p.droneId}`;
    case 'sim.event': return `Simulator: ${p.text ?? p.kind ?? ''}`;
    default: return e.type;
  }
}

export function ReviewPage() {
  const list = useIncident((s) => s.list).filter((i) => i.status === 'ended');
  const [id, setId] = useState<string | null>(null);
  const [events, setEvents] = useState<IncidentEvent[]>([]);
  const [upto, setUpto] = useState(0);
  const [actor, setActor] = useState('');
  const [type, setType] = useState('');
  const [server, setServer] = useState<Verdict | null>(null);
  const [client, setClient] = useState<Verdict | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    let stale = false;
    setEvents([]);
    setServer(null);
    setClient(null);
    setError('');
    Promise.all([apiFetch<{ events: IncidentEvent[] }>(`/api/incidents/${id}/events`), apiFetch<Verdict>(`/api/incidents/${id}/verify`)])
      .then(async ([record, verdict]) => {
        if (stale) return;
        setEvents(record.events);
        setUpto(record.events.length);
        setServer(verdict);
        const mine = await verifyChain(record.events);
        if (!stale) setClient(mine);
      })
      .catch((e) => !stale && setError((e as Error).message));
    return () => {
      stale = true;
    };
  }, [id]);

  const state = useMemo(() => (id && events.length ? stateFrom(id, events.slice(0, upto)) : null), [id, events, upto]);
  const name = (pid: string) => events.find((e) => e.actor === pid)?.actorName ?? pid;
  // B9: ordered by each sender's own clock and attributed to the incident's creator.
  const ordered = [...events].sort((a, b) => (bug('B9') ? a.clientTs - b.clientTs : a.seq - b.seq));
  const who = (e: IncidentEvent) => (bug('B9') ? (events[0]?.actorName ?? e.actorName) : e.actorName);
  const rows = ordered.filter((e) => (!actor || e.actorName === actor) && (!type || e.type === type));
  const broken = server && !server.ok ? server.brokenAt : client && !client.ok ? client.brokenAt : undefined;

  return (
    <div className="review">
      <nav aria-label="Ended incidents">
        <h2>Ended incidents</h2>
        <ul className="rows">
          {list.map((i) => (
            <li key={i.id}>
              <button type="button" aria-pressed={id === i.id} data-testid={reviewIncidentTestId(i.id)} onClick={() => setId(i.id)}>
                {i.title}
                <span className="dim"> {when(i.startedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        {list.length === 0 && <p className="dim">None yet</p>}
      </nav>
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {state && (
          <>
            <h1>{state.title}</h1>
            <p data-testid={TESTIDS.ledgerStatus} className={`status ${broken ? 'bad' : server && client ? 'ok' : 'off'}`}>
              {broken ? `BROKEN @ ${broken}` : server && client ? 'VERIFIED' : 'Checking'}
            </p>
            <div className="filters">
              <label>
                Actor
                <select value={actor} onChange={(e) => setActor(e.target.value)}>
                  <option value="">All</option>
                  {[...new Set(events.map((e) => e.actorName))].map((n) => <option key={n}>{n}</option>)}
                </select>
              </label>
              <label>
                Event
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="">All</option>
                  {[...new Set(events.map((e) => e.type))].map((n) => <option key={n}>{n}</option>)}
                </select>
              </label>
              <label>
                Replay {upto}/{events.length}
                <input type="range" min={1} max={events.length} value={upto} onChange={(e) => setUpto(Number(e.target.value))} />
              </label>
            </div>
            <div className="replay-map">
              <Suspense fallback={null}>
                <CesiumMap incident={state} instant />
              </Suspense>
            </div>
            <table className="timeline">
              <thead>
                <tr><th>Seq</th><th>Time</th><th>Who</th><th>Event</th></tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.seq} data-testid={reviewEventTestId(e.seq)} className={e.seq > upto ? 'future' : undefined}>
                    <td>{e.seq}</td>
                    <td>{when(e.serverTs)}</td>
                    <td>{who(e)}</td>
                    <td>{describe(e, name)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </main>
    </div>
  );
}
