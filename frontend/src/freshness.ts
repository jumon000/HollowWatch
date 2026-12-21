import { bug } from './config';
import { serverNow } from './session';
import { EXPECTED_INTERVAL_MS, LABEL, classify, type Freshness } from './shared/freshness';
import { socketClient } from './socket/socket-client';
import type { DeviceData } from './store/telemetry.store';

export type { Freshness };
export { STALE_MS } from './shared/freshness';

export function ageOf(data: DeviceData | undefined, attr: string): number | null {
  const payload = (data as any)?.[attr];
  if (!payload) return null;
  // B3: age counted from arrival, so an old sample replayed after a reconnect looks brand new.
  if (bug('B3')) return Date.now() - (data?.receivedAt?.[attr] ?? Date.now());
  const made = payload._trace?.simTs ?? payload.timestamp;
  if (typeof made === 'number') return Math.max(0, serverNow() - made);
  return Date.now() - (data?.receivedAt?.[attr] ?? Date.now());
}

/** The viewer's own connection counts: with no socket nothing is "live". */
export function freshnessOf(age: number | null, attr = 'default'): Freshness {
  return classify(age, { interval: EXPECTED_INTERVAL_MS[attr], viewerOnline: socketClient.status === 'connected' });
}

export const freshnessText = (age: number | null, attr = 'default'): string => {
  const f = freshnessOf(age, attr);
  return f === 'live' || f === 'unavailable' || f === 'disconnected' ? LABEL[f] : `${LABEL[f]} · last seen ${Math.round(age! / 1000)}s`;
};
