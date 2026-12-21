import { config } from './config';

let sent = 0;
/** Tell the backend about a browser error (message and stack only; no tokens or personal data). */
export function reportError(err: unknown): void {
  if (sent++ > 10) return;
  const e = err instanceof Error ? err : new Error(String(err));
  try {
    void fetch(`${config.apiUrl}/api/client-errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: e.message, stack: e.stack, route: location.pathname, userAgent: navigator.userAgent, ts: Date.now() }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* reporting must never throw */
  }
}

export function installErrorReporting(): void {
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason));
}
