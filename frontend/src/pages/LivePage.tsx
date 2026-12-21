import { Suspense, lazy, useState } from 'react';
import type { LatLng } from '@cockpit/protocol';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { AlertToasts } from '../components/AlertToasts';
import { DeviceList } from '../components/DeviceList';
import { DroneCard } from '../components/DroneCard';
import { IncidentPanel } from '../components/IncidentPanel';
import { Messages } from '../components/Messages';
import { placeMarker, useIncident } from '../store/incident.store';

const CesiumMap = lazy(() => import('../components/CesiumMap').then((m) => ({ default: m.CesiumMap })));

export function LivePage() {
  const incident = useIncident((s) => s.incident);
  const [picking, setPicking] = useState<'none' | 'form' | 'mark'>('none');
  const [picked, setPicked] = useState<LatLng | null>(null);
  const [card, setCard] = useState(false);
  const [rail, setRail] = useState(false);

  const pick = (at: LatLng) => {
    if (picking === 'form') setPicked(at);
    else void placeMarker(at);
    setPicking('none');
  };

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
          <IncidentPanel picking={picking} setPicking={setPicking} picked={picked} setPicked={setPicked} />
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
    </div>
  );
}
