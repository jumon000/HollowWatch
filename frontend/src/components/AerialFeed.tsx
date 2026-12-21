import { useTelemetryStore } from '../store/telemetry.store';

const Z = 18;
const TILE = 256;
const GRID = 3;

/** Satellite picture under the drone: stands in for the drone camera until real video exists. */
export function AerialFeed({ droneId }: { droneId: string }) {
  const pos = useTelemetryStore((s) => s.data[droneId]?.global_position?.position);
  if (!pos) return <div className="video-placeholder">No position</div>;
  const n = 2 ** Z;
  const x = ((pos.longitude + 180) / 360) * n;
  const lat = (pos.latitude * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n;
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  const offX = (x - tx) * TILE;
  const offY = (y - ty) * TILE;
  const half = Math.floor(GRID / 2);
  const tiles = [];
  for (let dy = -half; dy <= half; dy++)
    for (let dx = -half; dx <= half; dx++)
      tiles.push(
        <img
          key={`${tx + dx}/${ty + dy}`}
          alt=""
          draggable={false}
          src={`https://mt${(tx + dx + ty + dy) & 3}.google.com/vt/lyrs=s&x=${tx + dx}&y=${ty + dy}&z=${Z}`}
          style={{ position: 'absolute', left: (dx + half) * TILE, top: (dy + half) * TILE, width: TILE, height: TILE }}
        />,
      );
  return (
    <div className="aerial" data-testid="aerial-feed" style={{ position: 'relative', width: '100%', height: 190, overflow: 'hidden', background: '#111' }}>
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: GRID * TILE,
          height: GRID * TILE,
          transform: `translate(${-(half * TILE + offX)}px, ${-(half * TILE + offY)}px)`,
        }}
      >
        {tiles}
      </div>
      <svg viewBox="-20 -20 40 40" width="40" height="40" style={{ position: 'absolute', left: 'calc(50% - 20px)', top: 'calc(50% - 20px)' }} aria-hidden="true">
        <circle r="10" fill="none" stroke="#E2592A" strokeWidth="1.5" />
        <path d="M-18 0H-6M6 0H18M0-18V-6M0 6V18" stroke="#E2592A" strokeWidth="1.5" />
      </svg>
    </div>
  );
}
