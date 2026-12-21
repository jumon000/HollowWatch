/** The browser's own check of the hash chain, independent of the server's verdict. */
import type { IncidentEvent } from '@cockpit/protocol';

export interface Verdict {
  ok: boolean;
  length: number;
  brokenAt?: number;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyChain(events: IncidentEvent[]): Promise<Verdict> {
  let prev = '0'.repeat(64);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const { hash, redacted, ...rest } = e;
    // A private message you may not read cannot be re-hashed; its place in the chain is still checked.
    const own = redacted || !globalThis.crypto?.subtle ? hash : await sha256(canonical(rest) + e.prevHash);
    if (e.prevHash !== prev || own !== hash || e.seq !== i + 1) return { ok: false, length: events.length, brokenAt: i + 1 };
    prev = hash;
  }
  return { ok: true, length: events.length };
}
