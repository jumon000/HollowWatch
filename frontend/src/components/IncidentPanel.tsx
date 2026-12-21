import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { classify, LABEL } from '../shared/freshness';
import type { Picking } from '../pages/LivePage';
import { mapRef } from '../probe';
import type { LatLng } from '@cockpit/protocol';
import { bug } from '../config';
import { useSession } from '../session';
import { create, drawMark, end, inviteUrl, join, leave, moveIncident, open, removeMarker, sync, useIncident } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS, incidentJoinTestId, incidentRowTestId, participantRowTestId } from '../testids';

interface Props {
  picking: Picking;
  setPicking: (p: Picking) => void;
  draft: LatLng[];
  setDraft: (d: LatLng[]) => void;
  picked: LatLng | null;
  setPicked: (p: LatLng | null) => void;
}

const fmt = (p: LatLng) => `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;

const clock = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, '0')).join(':');
};
const at = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function IncidentPanel({ picking, setPicking, picked, setPicked, draft, setDraft }: Props) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const [label, setLabel] = useState('');
  const [editing, setEditing] = useState<string | undefined>();
  const [copied, setCopied] = useState(false);
  const devices = useTelemetryStore((s) => s.devices);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const me = useSession((s) => s.me)!;
  const { list, currentId, incident, online, busy, error, geo } = useIncident();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const dronePos = useTelemetryStore((s) => (s.selectedDeviceId ? s.data[s.selectedDeviceId]?.global_position?.position : undefined));
  const joined = !!incident?.participants[me.sessionId]?.present;
  const isOwner = !!incident && incident.createdBy === me.sessionId;
  const invite = useIncident((s) => s.invite) || sessionStorage.getItem('hw.invite') || '';
  useEffect(() => {
    if (!isOwner || invite || incident?.status !== 'active') return;
    apiFetch<{ invite: string }>(`/api/incidents/${incident!.id}/invite`)
      .then((r) => {
        sessionStorage.setItem('hw.invite', r.invite);
        useIncident.setState({ invite: r.invite });
      })
      .catch(() => undefined);
  }, [isOwner, invite, incident?.id, incident?.status]);
  useEffect(() => {
    const h = (e: Event) => {
      void moveIncident((e as CustomEvent).detail as LatLng);
    };
    window.addEventListener('hw:move', h);
    return () => window.removeEventListener('hw:move', h);
  }, []);
  const finish = (kind: 'line' | 'area') => {
    if (draft.length < (kind === 'area' ? 3 : 2)) return;
    void drawMark(kind, draft, label.trim() || (kind === 'area' ? 'Area' : 'Line'), editing);
    setDraft([]);
    setLabel('');
    setEditing(undefined);
    setPicking('none');
  };
  const drawing = picking === 'line' || picking === 'area';

  const [locMsg, setLocMsg] = useState('');
  const locate = () => {
    if (!navigator.geolocation) return setLocMsg('Location unavailable');
    setLocMsg('Asking for your location…');
    navigator.geolocation.getCurrentPosition(
      (g) => {
        const at = { lat: g.coords.latitude, lon: g.coords.longitude };
        setPicked(at);
        setPicking('none');
        setLocMsg('');
        mapRef.flyTo(at);
      },
      () => setLocMsg('Location denied — pick on the map instead'),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const close = () => {
    setLocMsg('');
    setCreating(false);
    setTitle('');
    setPicked(null);
    setPicking('none');
  };

  if (incident && joined) {
    const active = incident.status === 'active';
    const canEnd = isOwner;
    const markers = Object.values(incident.markers);
    const marks = Object.values(incident.marks);
    const ev = incident.messages.length + incident.photos.length;
    return (
      <section className="block">
        <h2>{incident.title}</h2>
        <p className={`status ${active ? 'ok' : 'off'}`} data-testid="incident-status">
          {active ? 'ACTIVE' : 'ENDED'} · {clock((incident.endedAt ?? now) - incident.startedAt)}
        </p>
        <p className="dim" data-testid="so-far">
          So far: {Object.values(incident.participants).length} people · {incident.drones.length} drones · {marks.length + markers.length} marks · {ev} messages/photos
        </p>
        {isOwner && active && invite && (
          <div className="invite">
            <input readOnly aria-label="Invite link" data-testid="invite-link" value={inviteUrl(invite)} onFocus={(e) => e.currentTarget.select()} />
            <button
              type="button"
              data-testid="invite-copy"
              onClick={() => {
                void navigator.clipboard?.writeText(inviteUrl(invite));
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}
        <p className="dim" data-testid={TESTIDS.geoStatus}>
          {geo === 'denied' ? 'Location off — you are not shown on the map' : geo === 'shared' ? 'Sharing your location' : geo === 'asking' ? 'Asking for location' : ''}
        </p>
        <ul className="rows" aria-label="Participants">
          {Object.values(incident.participants)
            .filter((p) => p.present)
            .map((p) => {
              const f = classify(p.locatedAt ? now - p.locatedAt : null, { interval: 15_000, viewerOnline: p.connected });
              return (
                <li key={p.id} data-testid={participantRowTestId(p.id)}>
                  <span className={`status ${p.connected ? 'ok' : 'off'}`}>
                    {p.name}
                    {p.id === incident.createdBy ? ' (owner)' : ''}
                  </span>
                  <span className="dim">
                    {p.connected ? 'connected' : `disconnected ${at(p.lastSeenAt)}`} · joined {at(p.joinedAt)} · {p.location ? `${LABEL[f]}${f === 'stale' ? ` · last seen ${at(p.locatedAt!)}` : ''}` : 'location not shared'}
                  </span>
                </li>
              );
            })}
          {Object.values(incident.participants)
            .filter((p) => !p.present)
            .map((p) => (
              <li key={p.id} className="dim">
                {p.name} left {p.leftAt ? at(p.leftAt) : ''}
              </li>
            ))}
        </ul>
        {isOwner && active && (
          <div className="actions">
            <button type="button" aria-pressed={picking === 'move'} onClick={() => setPicking(picking === 'move' ? 'none' : 'move')}>
              {picking === 'move' ? 'Click the new location' : 'Move incident'}
            </button>
            {dronePos && (
              <button type="button" onClick={() => void moveIncident({ lat: dronePos.latitude, lon: dronePos.longitude })}>
                Move to drone
              </button>
            )}
          </div>
        )}
        {active && (
          <div className="actions">
            <button type="button" aria-pressed={picking === 'mark'} data-testid={TESTIDS.markToggle} onClick={() => setPicking(picking === 'mark' ? 'none' : 'mark')}>
              {picking === 'mark' ? 'Click the map' : 'Mark on map'}
            </button>
            <button type="button" aria-pressed={picking === 'line'} data-testid="mark-line" onClick={() => { setDraft([]); setPicking(picking === 'line' ? 'none' : 'line'); }}>
              Line
            </button>
            <button type="button" aria-pressed={picking === 'area'} data-testid="mark-area" onClick={() => { setDraft([]); setPicking(picking === 'area' ? 'none' : 'area'); }}>
              Area
            </button>
          </div>
        )}
        {active && drawing && (
          <div className="draw">
            <input aria-label="Label" placeholder="No-go, Staging, Search A" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} />
            <span className="dim">{draft.length} points{editing ? ' (replacing the old shape)' : ''}</span>
            <button type="button" className="primary" data-testid="mark-finish" disabled={draft.length < (picking === 'area' ? 3 : 2)} onClick={() => finish(picking as 'line' | 'area')}>
              Finish
            </button>
            <button type="button" onClick={() => { setDraft([]); setEditing(undefined); setPicking('none'); }}>Cancel</button>
          </div>
        )}
        {marks.length > 0 && (
          <ul className="rows" aria-label="Lines and areas">
            {marks.map((m) => (
              <li key={m.id} className={m.superseded ? 'superseded' : undefined} data-testid={`mark-${m.id}`}>
                <span>
                  {m.kind === 'area' ? '▱' : '╱'} {m.label} · {m.authorName} · {m.points.length} pts ({fmt(m.points[0])}){m.superseded ? ' · superseded' : ''}
                </span>
                {active && !m.superseded && (
                  <button type="button" onClick={() => { setEditing(m.id); setLabel(m.label); setDraft([]); setPicking(m.kind); }}>
                    Edit
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {markers.length > 0 && (
          <ul className="rows" aria-label="Markers">
            {markers.map((m) => (
              <li key={m.id}>
                <span>▲ {m.authorName} ({fmt(m)})</span>
                {active && (
                  <button type="button" aria-label={`Remove marker by ${m.authorName}`} onClick={() => void removeMarker(m.id)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          {active ? (
            <button type="button" data-testid={TESTIDS.incidentLeave} onClick={() => void leave()}>
              Leave
            </button>
          ) : (
            <button type="button" onClick={() => open('')}>
              Back
            </button>
          )}
          {active && canEnd && (
            <button type="button" className="danger" data-testid={TESTIDS.incidentEnd} onClick={() => confirm('End this incident for everyone?') && void end()}>
              End
            </button>
          )}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    );
  }

  return (
    <section className="block">
      <h2>Incidents</h2>
      {!creating ? (
        <button type="button" className="primary" data-testid={TESTIDS.incidentNew} onClick={() => setCreating(true)}>
          New incident
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (picked) void create(title, picked, chosen ?? devices.filter((d) => d.type === 'drone').map((d) => d.id)).then((ok) => ok && close());
          }}
        >
          <label>
            Title
            <input data-testid={TESTIDS.incidentFormTitle} value={title} maxLength={80} required onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button type="button" data-testid={TESTIDS.incidentFormLocMap} aria-pressed={picking === 'form'} onClick={() => setPicking('form')}>
            Pick on map (zoom in first)
          </button>
          <button type="button" onClick={locate}>
            Use my location
          </button>
          <button
            type="button"
            data-testid={TESTIDS.incidentFormLocDrone}
            disabled={!dronePos}
            onClick={() => {
              const at = { lat: dronePos!.latitude, lon: dronePos!.longitude };
              setPicked(at);
              setPicking('none');
              mapRef.flyTo(at);
            }}
          >
            Use drone position
          </button>
          <fieldset>
            <legend>Drones for this incident</legend>
            {devices.filter((d) => d.type === 'drone').map((d) => {
              const all = devices.filter((x) => x.type === 'drone').map((x) => x.id);
              const on = (chosen ?? all).includes(d.id);
              return (
                <label key={d.id}>
                  <input type="checkbox" checked={on} onChange={() => setChosen(on ? (chosen ?? all).filter((x) => x !== d.id) : [...(chosen ?? all), d.id])} /> {d.name}
                </label>
              );
            })}
          </fieldset>
          <p className="dim">{picked ? fmt(picked) : locMsg || 'No location yet'}</p>
          <div className="actions">
            <button type="submit" className="primary" data-testid={TESTIDS.incidentCreate} disabled={busy || !picked || !title.trim()}>
              Create
            </button>
            <button type="button" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <ul className="rows" aria-label="Active incidents">
        {list
          .filter((i) => i.status === 'active')
          .map((i) => (
            <li key={i.id} data-testid={incidentRowTestId(i.id)}>
              <span>
                {i.title}
                <span className="dim"> {i.participantCount}</span>
              </span>
              <button type="button" data-testid={incidentJoinTestId(i.id)} disabled={!bug('B1') && busy} onClick={() => void join(i.id)}>
                Join
              </button>
            </li>
          ))}
      </ul>
      {currentId && !incident && (
        <button type="button" onClick={() => void sync()}>
          Retry loading
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
