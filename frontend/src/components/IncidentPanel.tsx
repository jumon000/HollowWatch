import { useState } from 'react';
import { mapRef } from '../probe';
import type { LatLng } from '@cockpit/protocol';
import { bug } from '../config';
import { useSession } from '../session';
import { create, end, join, leave, open, removeMarker, sync, useIncident } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS, incidentJoinTestId, incidentRowTestId, participantRowTestId } from '../testids';

interface Props {
  picking: 'none' | 'form' | 'mark';
  setPicking: (p: 'none' | 'form' | 'mark') => void;
  picked: LatLng | null;
  setPicked: (p: LatLng | null) => void;
}

const fmt = (p: LatLng) => `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;

export function IncidentPanel({ picking, setPicking, picked, setPicked }: Props) {
  const me = useSession((s) => s.me)!;
  const { list, currentId, incident, online, busy, error, geo } = useIncident();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const dronePos = useTelemetryStore((s) => (s.selectedDeviceId ? s.data[s.selectedDeviceId]?.global_position?.position : undefined));
  const joined = !!incident?.participants[me.sessionId]?.present;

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
    const canEnd = me.role === 'admin' || incident.createdBy === me.sessionId; // PRD-TODO(§7.1)
    const markers = Object.values(incident.markers);
    return (
      <section className="block">
        <h2>{incident.title}</h2>
        <p className={`status ${active ? 'ok' : 'off'}`}>{active ? 'Active' : 'Ended'}</p>
        <p className="dim" data-testid={TESTIDS.geoStatus}>
          {geo === 'denied' ? 'Location off — you are not shown on the map' : geo === 'shared' ? 'Sharing your location' : geo === 'asking' ? 'Asking for location' : ''}
        </p>
        <ul className="rows" aria-label="Participants">
          {Object.values(incident.participants)
            .filter((p) => p.present)
            .map((p) => (
              <li key={p.id} data-testid={participantRowTestId(p.id)}>
                <span className={`status ${online.includes(p.id) ? 'ok' : 'off'}`}>{p.name}</span>
                <span className="dim">{p.role}{p.location ? '' : ' · no location'}</span>
              </li>
            ))}
        </ul>
        {active && (
          <button type="button" aria-pressed={picking === 'mark'} data-testid={TESTIDS.markToggle} onClick={() => setPicking(picking === 'mark' ? 'none' : 'mark')}>
            {picking === 'mark' ? 'Click the map' : 'Mark on map'}
          </button>
        )}
        {markers.length > 0 && (
          <ul className="rows" aria-label="Markers">
            {markers.map((m) => (
              <li key={m.id}>
                <span>▲ {m.authorName}</span>
                {active && (m.author === me.sessionId || me.role === 'admin') && (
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
        <button type="button" className="primary" data-testid={TESTIDS.incidentNew} onClick={() => {
            setCreating(true);
            locate();
          }}>
          New incident
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (picked) void create(title, picked).then((ok) => ok && close());
          }}
        >
          <label>
            Title
            <input data-testid={TESTIDS.incidentFormTitle} value={title} maxLength={80} required onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button type="button" data-testid={TESTIDS.incidentFormLocMap} aria-pressed={picking === 'form'} onClick={() => setPicking('form')}>
            Pick on map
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
              <button type="button" data-testid={incidentJoinTestId(i.id)} disabled={!bug('B1') && (busy || currentId === i.id)} onClick={() => void join(i.id)}>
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
