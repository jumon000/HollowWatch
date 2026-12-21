/** Name + role sessions as an HMAC-signed token. No passwords or SSO (recorded simplification). */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Role } from '@cockpit/protocol';

export interface Session {
  sid: string;
  name: string;
  role: Role;
}

const fallback = randomBytes(32).toString('hex');
const sign = (body: string) => createHmac('sha256', process.env.SESSION_SECRET || fallback).update(body).digest('base64url');
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createSession(name: unknown, role: unknown, adminCode: unknown): { session: Session; token: string } | { error: string } {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > 40) return { error: 'Enter a name (1-40 characters).' };
  if (role !== 'admin' && role !== 'user') return { error: 'Choose User or Admin.' };
  if (role === 'admin') {
    const expected = process.env.ADMIN_CODE ?? '';
    if (!expected || typeof adminCode !== 'string' || !same(adminCode, expected)) return { error: 'Wrong admin code.' };
  }
  const session: Session = { sid: randomUUID().slice(0, 12), name: clean, role };
  const body = Buffer.from(JSON.stringify(session)).toString('base64url');
  return { session, token: `${body}.${sign(body)}` };
}

export function readToken(token: unknown): Session | null {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac || !same(mac, sign(body))) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
  } catch {
    return null;
  }
}
