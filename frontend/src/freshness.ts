import { bug } from './config';
import { serverNow } from './session';
import type { DeviceData } from './store/telemetry.store';

export type Freshness = 'live' | 'delayed' | 'stale' | 'none';
export const DELAYED_MS = 3000; // PRD-TODO: thresholds
export const STALE_MS = 10000;

export function ageOf(data: DeviceData | undefined, attr: string): number | null {
  const payload = (data as any)?.[attr];
  if (!payload) return null;
  // B3: age counted from arrival, so an old sample replayed after a reconnect looks brand new.
  if (bug('B3')) return Date.now() - (data?.receivedAt?.[attr] ?? Date.now());
  const made = payload._trace?.simTs ?? payload.timestamp;
  if (typeof made === 'number') return Math.max(0, serverNow() - made);
  return Date.now() - (data?.receivedAt?.[attr] ?? Date.now());
}

export function freshnessOf(age: number | null): Freshness {
  if (age === null) return 'none';
  return age < DELAYED_MS ? 'live' : age < STALE_MS ? 'delayed' : 'stale';
}

export const freshnessText = (age: number | null): string => {
  const f = freshnessOf(age);
  return f === 'none' ? 'no data' : f === 'live' ? 'live' : `${f} ${Math.round(age! / 1000)}s`;
};
