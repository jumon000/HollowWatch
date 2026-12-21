import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { getToken } from '../session';
import { config } from '../config';
import { useSession } from '../session';
import { markRead, send, sharePhoto, useIncident } from '../store/incident.store';
import { TESTIDS } from '../testids';

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Photo({ incidentId, photoId }: { incidentId: string; photoId: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let gone = '';
    fetch(`${config.apiUrl}/api/incidents/${incidentId}/photos/${photoId}`, { headers: { authorization: `Bearer ${getToken()}` } })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => setUrl((gone = URL.createObjectURL(b))))
      .catch(() => undefined);
    return () => {
      if (gone) URL.revokeObjectURL(gone);
    };
  }, [incidentId, photoId]);
  return url ? <img className="photo-thumb" src={url} alt="Shared photo" /> : <span className="dim">loading photo…</span>;
}

export function Messages() {
  const [urgent, setUrgent] = useState(false);
  const [withPlace, setWithPlace] = useState(true);
  const [photoMsg, setPhotoMsg] = useState('');
  const me = useSession((s) => s.me)!;
  const { incident, outbox } = useIncident();
  const [text, setText] = useState('');
  const [to, setTo] = useState<string[]>([]);
  useEffect(() => {
    // reading it on screen = read receipt (an URGENT one waits for its one-tap acknowledgement)
    if (!incident || incident.status !== 'active') return;
    for (const m of incident.messages) if (m.from !== me.sessionId && !m.urgent && (m.to === 'all' || m.to.includes(me.sessionId)) && !m.read.includes(me.sessionId)) void markRead(m.id);
  }, [incident?.messages.length]);
  if (!incident?.participants[me.sessionId]?.present) return null;
  const receipt = (m: (typeof incident.messages)[number]) => {
    const want = m.to === 'all' ? Object.values(incident.participants).filter((p) => p.present && p.id !== m.from) : m.to.map((id) => incident.participants[id]).filter(Boolean);
    return `${m.delivered.length === 0 ? 'not delivered' : `delivered ${m.delivered.length}/${want.length}`} · read ${m.read.length}/${want.length}`;
  };
  const others = Object.values(incident.participants).filter((p) => p.present && p.id !== me.sessionId);
  const names = (ids: 'all' | string[]) => (ids === 'all' ? 'all' : ids.map((id) => incident.participants[id]?.name ?? id).join(', '));
  const active = incident.status === 'active';

  return (
    <section className="block messages">
      <h2>Messages</h2>
      <ol className="thread" data-testid={TESTIDS.msgThread} aria-live="polite">
        {incident.messages.map((m) => (
          <li key={m.id}>
            <span className="dim">
              {time(m.ts)} {m.fromName} → {names(m.to)}
              {m.urgent ? ' · URGENT' : ''}
            </span>
            <span>{m.text}</span>
            {m.from === me.sessionId && <span className="receipts" data-testid="receipt">{receipt(m)}</span>}
          </li>
        ))}
        {incident.photos.map((ph) => (
          <li key={ph.id} data-testid="photo-item">
            <span className="dim">
              {time(ph.ts)} {ph.fromName} shared a photo{ph.ref?.place ? ` at ${ph.ref.place.lat.toFixed(5)}, ${ph.ref.place.lon.toFixed(5)}` : ''}
            </span>
            {ph.caption && <span>{ph.caption}</span>}
            <Photo incidentId={incident.id} photoId={ph.id} />
          </li>
        ))}
        {outbox.map((o) => (
          <li key={o.eventId} className={o.status}>
            <span className="dim">
              {o.status === 'sending' ? 'Sending' : `Not sent: ${o.error}`} → {names(o.to)}
            </span>
            <span>{o.text}</span>
            {o.status === 'failed' && (
              <button type="button" onClick={() => void send(o.text, o.to, o.eventId)}>
                Retry
              </button>
            )}
          </li>
        ))}
      </ol>
      {active && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            void send(text.trim(), to.length ? to : 'all', undefined, { urgent });
            setUrgent(false);
            setText('');
          }}
        >
          <label>
            To
            <select
              multiple
              size={Math.min(3, others.length + 1)}
              data-testid={TESTIDS.msgRecipients}
              value={to.length ? to : ['all']}
              onChange={(e) => {
                const chosen = [...e.target.selectedOptions].map((o) => o.value);
                setTo(chosen.includes('all') ? [] : chosen);
              }}
            >
              <option value="all">Everyone</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="compose">
            <input data-testid={TESTIDS.msgInput} aria-label="Message" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
            <button type="submit" data-testid={TESTIDS.msgSend} className="primary">
              Send
            </button>
          </div>
          <label>
            <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> URGENT
          </label>
          <label>
            Photo
            <input
              type="file"
              accept="image/*"
              capture="environment"
              data-testid="photo-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setPhotoMsg('Sending photo…');
                const share = (place?: { lat: number; lon: number }) => void sharePhoto(f, text.trim(), place ? { place } : undefined).then((err) => setPhotoMsg(err));
                if (!withPlace || !navigator.geolocation) return share();
                navigator.geolocation.getCurrentPosition((g) => share({ lat: g.coords.latitude, lon: g.coords.longitude }), () => share(), { timeout: 5000 });
              }}
            />
          </label>
          <label>
            <input type="checkbox" checked={withPlace} onChange={(e) => setWithPlace(e.target.checked)} /> attach my location
          </label>
          {photoMsg && <p className="dim">{photoMsg}</p>}
        </form>
      )}
    </section>
  );
}
