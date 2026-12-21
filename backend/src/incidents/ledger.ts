/** Append-only JSONL with a hash chain: edits, reorders and deletions are detectable (not non-repudiation). */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { bug } from './bugs.js';

export const GENESIS = '0'.repeat(64);

export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function hashOf(entry: object): string {
  const { hash: _hash, ...rest } = entry as Record<string, unknown>;
  return createHash('sha256').update(canonical(rest) + String(rest.prevHash)).digest('hex');
}

export function append(file: string, entry: object): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(entry) + '\n');
}

export function read<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
}

export function verify(entries: Array<Record<string, any>>): { ok: boolean; length: number; brokenAt?: number } {
  // B11: only the last entry is checked, so an edit in the middle of the record goes unnoticed.
  const from = bug('B11') ? Math.max(0, entries.length - 1) : 0;
  let prev: string = from > 0 ? entries[from - 1].hash : GENESIS;
  for (let i = from; i < entries.length; i++) {
    const e = entries[i];
    if (e.prevHash !== prev || hashOf(e) !== e.hash || e.seq !== i + 1) return { ok: false, length: entries.length, brokenAt: i + 1 };
    prev = e.hash;
  }
  return { ok: true, length: entries.length };
}
