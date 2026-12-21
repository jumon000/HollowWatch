/** Read-only window.__probe() for the e2e harness. Installed only when the test probe is switched on. */
import type { Viewer } from 'cesium';
import { ageOf, freshnessOf } from './freshness';
import { socketClient } from './socket/socket-client';
import { useSession } from './session';
import { useIncident } from './store/incident.store';
import { useTelemetryStore } from './store/telemetry.store';

export const mapRef: { flyTo: (at: { lat: number; lon: number }) => void; viewer: Viewer | null; read: () => Array<{ id: string; kind: string; lat: number; lon: number; alt: number }> } = {
  flyTo: () => {},
  viewer: null,
  read: () => [],
};
export const videoInfo: { droneId: string | null; label: string; element: HTMLVideoElement | null } = { droneId: null, label: 'off', element: null };
export const activePc: { current: RTCPeerConnection | null } = { current: null };

export function installProbe(): void {
  const w = window as any;
  w.__probe = () => {
    const { incident } = useIncident.getState();
    const me = useSession.getState().me;
    const t = useTelemetryStore.getState();
    return {
      incident: incident ? { id: incident.id, status: incident.status, seq: incident.seq } : null,
      me: me ? { participantId: me.sessionId, name: me.name } : null,
      participants: Object.values(incident?.participants ?? {}).filter((p) => p.present).map((p) => ({ id: p.id, name: p.name, location: p.location })),
      markers: Object.values(incident?.markers ?? {}).map((m) => ({ id: m.id, author: m.author, lat: m.lat, lon: m.lon })),
      messages: (incident?.messages ?? []).map((m) => ({ id: m.id, from: m.from, to: m.to, text: m.text, seq: m.seq })),
      selectedDroneId: t.selectedDeviceId,
      drones: t.devices
        .filter((d) => d.type === 'drone')
        .map((d) => {
          const data = t.data[d.id];
          const p = data?.global_position;
          return {
            id: d.id,
            shown: p ? { lat: p.position.latitude, lon: p.position.longitude, height: p.position.height } : null,
            traceSeq: (p as any)?._trace?.seq ?? null,
            freshness: freshnessOf(ageOf(data, 'global_position')),
          };
        }),
      mapEntities: mapRef.read(),
      video: { droneId: videoInfo.droneId, label: videoInfo.label, pcAvailable: !!activePc.current },
      connection: socketClient.status,
    };
  };
  w.__probeVideoStats = async () => {
    const v = videoInfo.element;
    const frames = v?.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
    let decoded = frames;
    if (activePc.current) {
      const stats = await activePc.current.getStats();
      stats.forEach((s: any) => {
        if (s.type === 'inbound-rtp' && s.kind === 'video') decoded = s.framesDecoded ?? decoded;
      });
    }
    return { framesDecoded: decoded, currentTime: v?.currentTime ?? 0, width: v?.videoWidth ?? 0, height: v?.videoHeight ?? 0 };
  };
}
