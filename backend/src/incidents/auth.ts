/** Name sessions as an HMAC-signed token. No passwords, no roles: everyone is equal (recorded simplification). */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export interface Session {
  sid: string;
  name: string;
}

const fallback = randomBytes(32).toString('hex');
const sign = (body: string) => createHmac('sha256', process.env.SESSION_SECRET || fallback).update(body).digest('base64url');
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createSession(name: unknown): { session: Session; token: string } | { error: string } {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > 40) return { error: 'Enter a name (1-40 characters).' };
  const session: Session = { sid: randomUUID().slice(0, 12), name: clean };
  const body = Buffer.from(JSON.stringify(session)).toString('base64url');
  return { session, token: `${body}.${sign(body)}` };
}

export function readToken(token: unknown): Session | null {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac || !same(mac, sign(body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session & { role?: unknown };
    if ('role' in s || typeof s.sid !== 'string' || typeof s.name !== 'string') return null; // old tokens: sign in again
    return { sid: s.sid, name: s.name };
  } catch {
    return null;
  }
}
