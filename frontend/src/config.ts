export type MapTiles = 'google' | 'osm';
export type MapTerrain = 'world' | 'flat';

declare global {
  interface Window {
    __config?: { apiUrl?: string; whepUrl?: string; orgId?: string; mapTiles?: string; mapTerrain?: string; ionToken?: string; videoTransport?: string; bugs?: string[]; testProbe?: boolean };
  }
}

const w = typeof window !== 'undefined' ? window.__config ?? {} : {};

function asMapTerrain(v: string | undefined): MapTerrain {
  return v === 'flat' ? 'flat' : 'world';
}

function asMapTiles(v: string | undefined): MapTiles {
  return v === 'osm' ? 'osm' : 'google';
}

export const config = {
  apiUrl: w.apiUrl ?? import.meta.env.VITE_API_URL ?? 'http://localhost:4000',
  whepUrl: w.whepUrl ?? import.meta.env.VITE_WHEP_URL ?? 'http://localhost:8889',
  orgId: w.orgId ?? import.meta.env.VITE_ORG_ID ?? 'flytbase',
  mapTiles: asMapTiles(w.mapTiles ?? import.meta.env.VITE_MAP_TILES),
  /** `world` = Cesium World Terrain (falls back to flat if it cannot load), `flat` = ellipsoid. */
  mapTerrain: asMapTerrain(w.mapTerrain ?? import.meta.env.VITE_MAP_TERRAIN),
  /** Optional Cesium ion token; empty uses the token bundled with CesiumJS. */
  ionToken: w.ionToken ?? import.meta.env.VITE_CESIUM_ION_TOKEN ?? '',
  videoTransport: w.videoTransport === 'hls' ? ('hls' as const) : ('whep' as const),
  testProbe: w.testProbe === true || import.meta.env.VITE_TEST_PROBE === '1',
};

/** Injected bugs for the blind test run (docs/bugs.md). Default: none. */
export const bug = (id: string): boolean => (w.bugs ?? []).includes(id) || uiFlags().includes(`k${id.slice(1)}`);

let uiFlags: () => string[] = () => [];
export const setUiFlags = (fn: () => string[]) => {
  uiFlags = fn;
};
