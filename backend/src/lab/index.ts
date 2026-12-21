/** Hidden hooks for the Test Lab: arm a sealed bug, reset, report the boot id. Not linked from the product UI. */
import { createHmac, hkdfSync, timingSafeEqual, createDecipheriv, randomBytes } from 'node:crypto';
import { Router, type Request } from 'express';
import { setBugs } from '../incidents/bugs.js';

const secret = process.env.LAB_SECRET ?? '';
const derive = (info: string) => (secret ? Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'hex'), 'hollowwatch-lab', info, 32)) : null);
const bootId = randomBytes(8).toString('hex');

/** True when the request carries a valid X-Lab-Sig: HMAC(macKey, body + timestamp), within 60 s. */
export function labSigValid(req: Request): boolean {
  const mac = derive('mac');
  const sig = req.get('x-lab-sig');
  const ts = Number(req.get('x-lab-ts'));
  if (!mac || !sig || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > 60_000) return false;
  const body = typeof req.body === 'object' && req.body ? JSON.stringify(req.body) : '';
  const want = createHmac('sha256', mac).update(body + ts).digest('hex');
  return want.length === sig.length && timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

/** The tester (CI) only knows CONTROL_TOKEN; it also gets the free Hollow stub and the tamper aid. */
export function controlTokenValid(req: Request): boolean {
  const want = process.env.CONTROL_TOKEN ?? '';
  return !!want && req.get('x-control-token') === want;
}

/** sealed = base64(iv[12] | tag[16] | ciphertext), AES-256-GCM under the derived enc key. */
function open(sealed: string): { draw: string } | null {
  const key = derive('enc');
  if (!key) return null;
  try {
    const raw = Buffer.from(sealed, 'base64');
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString());
  } catch {
    return null;
  }
}

export function labRouter(reset: (since: number) => Promise<void>) {
  const r = Router();
  r.get('/lab/boot', (_req, res) => res.json({ bootId }));
  r.put('/lab/bug', (req, res) => {
    if (!labSigValid(req)) return res.status(403).end();
    const opened = open(String(req.body?.sealed ?? ''));
    if (!opened) return res.status(400).end();
    setBugs(/^B\d+$/.test(opened.draw) ? [opened.draw] : []);
    res.status(204).end();
  });
  r.delete('/lab/bug', (req, res) => {
    if (!labSigValid(req)) return res.status(403).end();
    setBugs([]);
    res.status(204).end();
  });
  r.post('/lab/reset', async (req, res) => {
    if (!labSigValid(req)) return res.status(403).end();
    await reset(Number(req.body?.since) || 0).catch(() => undefined);
    res.status(204).end();
  });
  return r;
}
