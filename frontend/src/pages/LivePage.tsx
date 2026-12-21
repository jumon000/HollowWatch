import { Suspense, lazy, useState } from 'react';
import type { LatLng } from '@cockpit/protocol';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { AlertToasts } from '../components/AlertToasts';
import { DeviceList } from '../components/DeviceList';
import { DroneCard } from '../components/DroneCard';
import { IncidentPanel } from '../components/IncidentPanel';
import { Messages } from '../components/Messages';
import { useSession } from '../session';
import { placeMarker, useIncident } from '../store/incident.store';
import { UrgentBanner } from '../components/UrgentBanner';

const CesiumMap = lazy(() => import('../components/CesiumMap').then((m) => ({ default: m.CesiumMap })));

export type Picking = 'none' | 'form' | 'mark' | 'line' | 'area' | 'move';

export function LivePage() {
  const incident = useIncident((s) => s.incident);
  const me = useSession((s) => s.me)!;
  const ended = useIncident((s) => s.ended);
  const [picking, setPicking] = useState<Picking>('none');
  const [draft, setDraft] = useState<LatLng[]>([]);
  const [picked, setPicked] = useState<LatLng | null>(null);
  const [card, setCard] = useState(false);
  const [rail, setRail] = useState(false);

  const pick = (at: LatLng) => {
    if (picking === 'line' || picking === 'area') return setDraft((d) => [...d, at]); // stays on until FINISH
    if (picking === 'form') setPicked(at);
    else if (picking === 'move') window.dispatchEvent(new CustomEvent('hw:move', { detail: at }));
    else void placeMarker(at);
    setPicking('none');
  };

  if (me.inc && (ended || incident?.status === 'ended'))
    return (
      <div className="ended-screen" role="alert" data-testid="incident-ended">
        <h1>INCIDENT ENDED</h1>
        <p className="dim">Live access has stopped. The invite link no longer works.</p>
      </div>
    );

  return (
    <div className={rail ? 'live rail' : 'live'}>
      <main className="map-area">
        <ErrorBoundary>
          <Suspense fallback={<div className="map-loading">Loading map</div>}>
            <CesiumMap incident={incident} onPick={picking === 'none' ? undefined : pick} onDrone={() => setCard(true)} />
          </Suspense>
        </ErrorBoundary>
        {card && <DroneCard onClose={() => setCard(false)} />}
      </main>
      <aside className="side">
        <button type="button" className="collapse" aria-label={rail ? 'Expand panel' : 'Collapse panel'} aria-expanded={!rail} onClick={() => setRail(!rail)}>
          {rail ? '«' : '»'}
        </button>
        <div className="side-body" hidden={rail}>
          <IncidentPanel picking={picking} setPicking={setPicking} picked={picked} setPicked={setPicked} draft={draft} setDraft={setDraft} />
          <Messages />
          {/* rows are clickable for pointer users; Enter opens the same card from the keyboard */}
          <div
            onClick={(e) => (e.target as HTMLElement).closest('.device-row') && setCard(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLElement).click();
            }}
          >
            <DeviceList />
          </div>
        </div>
      </aside>
      <AlertToasts />
      <UrgentBanner />
    </div>
  );
}
