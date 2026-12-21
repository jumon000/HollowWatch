/** Name sessions as an HMAC-signed token. No passwords, no global roles: everyone is equal (recorded simplification).
 *  A session made from an invite link is scoped to that one incident (`inc`). */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export interface Session {
  sid: string;
  name: string;
  /** set for sessions created from an invite link: the only incident this session may touch */
  inc?: string;
}

const fallback = randomBytes(32).toString('hex');
const secret = () => process.env.SESSION_SECRET || fallback;
const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url');
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const cleanName = (name: unknown) => (typeof name === 'string' ? name.trim() : '');
const pack = (session: Session) => {
  const body = Buffer.from(JSON.stringify(session)).toString('base64url');
  return { session, token: `${body}.${sign(body)}` };
};

export function createSession(name: unknown): { session: Session; token: string } | { error: string } {
  const clean = cleanName(name);
  if (!clean || clean.length > 40) return { error: 'Enter a name (1-40 characters).' };
  return pack({ sid: randomUUID().slice(0, 12), name: clean });
}

/** A session that can reach one incident only. */
export function createScopedSession(name: unknown, incidentId: string): { session: Session; token: string } | { error: string } {
  const clean = cleanName(name);
  if (!clean || clean.length > 40) return { error: 'Enter a name (1-40 characters).' };
  return pack({ sid: randomUUID().slice(0, 12), name: clean, inc: incidentId });
}

export function readToken(token: unknown): Session | null {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac || !same(mac, sign(body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session & { role?: unknown };
    if ('role' in s || typeof s.sid !== 'string' || typeof s.name !== 'string') return null; // old tokens: sign in again
    return s.inc ? { sid: s.sid, name: s.name, inc: String(s.inc) } : { sid: s.sid, name: s.name };
  } catch {
    return null;
  }
}

/** The invite token of an incident: 32 bytes derived from the server secret, never stored. It reaches only the owner. */
export const inviteToken = (incidentId: string): string => createHmac('sha256', secret()).update(`invite:${incidentId}`).digest('base64url');
export const inviteMatches = (incidentId: string, token: string): boolean => token.length === 43 && same(inviteToken(incidentId), token);
/** B15 checks only this: that it looks like an invite token. */
export const inviteLooksValid = (token: unknown): token is string => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
