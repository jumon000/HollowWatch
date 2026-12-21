import { useEffect, useState } from 'react';
import { ageOf, freshnessOf, freshnessText } from '../freshness';
import { useTelemetryStore, type DeviceData } from '../store/telemetry.store';
import { TESTIDS, freshnessTestId } from '../testids';
import { TelemetryPanel } from './TelemetryPanel';
import { VideoTile } from './VideoTile';

/* Fields the panel above already presents. Anything else a drone sends is listed generically (FR-3.3). */
const SHOWN: Record<string, string[]> = {
  heartbeat: ['connected', 'system_time', 'device_heartbeat_timestamp'],
  global_position: ['position', 'speed', 'home_position', 'timestamp'],
  attitude: ['roll', 'pitch', 'yaw'],
  battery: ['percent', 'voltage', 'temperature', 'remaining_flight_time'],
  flight_status: ['flight_status', 'mode', 'in_air', 'armed'],
};
const ATTRS = Object.keys(SHOWN);

export function extraFields(data: DeviceData | undefined): Array<[string, string]> {
  return ATTRS.flatMap((attr) =>
    Object.entries(((data as any)?.[attr] ?? {}) as Record<string, unknown>)
      .filter(([k]) => k !== '_trace' && !SHOWN[attr].includes(k))
      .map(([k, v]): [string, string] => [`${attr}.${k}`, typeof v === 'object' ? JSON.stringify(v) : String(v)]),
  );
}

export function DroneCard({ onClose }: { onClose: () => void }) {
  const id = useTelemetryStore((s) => s.selectedDeviceId);
  const data = useTelemetryStore((s) => (id ? s.data[id] : undefined));
  const name = useTelemetryStore((s) => s.devices.find((d) => d.id === id)?.name);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const extras = extraFields(data);
  return (
    <div className="drone-card" role="dialog" aria-label={`${name ?? 'Drone'} details`} data-testid={TESTIDS.droneCard}>
      <div className="card-head">
        <span>{name ?? id}</span>
        <button type="button" data-testid={TESTIDS.droneCardClose} aria-label="Close drone details" onClick={onClose}>
          Close
        </button>
      </div>
      <ul className="freshness">
        {ATTRS.map((attr) => {
          const age = ageOf(data, attr);
          return (
            <li key={attr} data-testid={freshnessTestId(attr)} className={`fresh-${freshnessOf(age, attr)}`}>
              <span>{attr.replace('_', ' ')}</span>
              <span>{freshnessText(age, attr)}</span>
            </li>
          );
        })}
      </ul>
      <TelemetryPanel />
      {extras.length > 0 && (
        <table className="extra" data-testid={TESTIDS.extraFields}>
          <caption>Other fields</caption>
          <tbody>
            {extras.map(([k, v]) => (
              <tr key={k}>
                <th scope="row">{k}</th>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <VideoTile />
    </div>
  );
}
