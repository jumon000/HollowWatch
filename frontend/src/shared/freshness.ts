/** The ONE place freshness is defined (PRD 8.1). Every live item is in exactly one of these five states.
 *  The PRD gives no numbers; these are our choice (docs/decision-log.md):
 *   Live         age <= 2 x the stream's expected interval
 *   Delayed      updating, but age is above that and <= STALE_MS
 *   Stale        no update for more than STALE_MS (last value kept, marked old)
 *   Disconnected the source or the viewer has lost its connection
 *   Unavailable  the source never existed, was removed, or has no such field */
export type Freshness = 'live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable';
export const FRESHNESS_STATES: Freshness[] = ['live', 'delayed', 'stale', 'disconnected', 'unavailable'];
export const STALE_MS = 10_000;
/** expected gap between updates, per stream (ms) */
export const EXPECTED_INTERVAL_MS: Record<string, number> = { default: 1000, global_position: 500, participant: 15_000, video: 1000 };
export const LABEL: Record<Freshness, string> = { live: 'Live', delayed: 'Delayed', stale: 'Stale', disconnected: 'Disconnected', unavailable: 'Unavailable' };

export function classify(age: number | null, opts: { interval?: number; viewerOnline?: boolean; sourceGone?: boolean } = {}): Freshness {
  if (opts.viewerOnline === false || opts.sourceGone) return 'disconnected';
  if (age === null) return 'unavailable';
  const live = 2 * (opts.interval ?? EXPECTED_INTERVAL_MS.default);
  const stale = Math.max(STALE_MS, 4 * (opts.interval ?? EXPECTED_INTERVAL_MS.default)); // slow streams get proportionally longer
  if (age <= live) return 'live';
  return age <= stale ? 'delayed' : 'stale';
}
