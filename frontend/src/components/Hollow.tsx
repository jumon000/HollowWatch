import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api/client';
import { useIncident } from '../store/incident.store';
import { TESTIDS, hollowMsgTestId } from '../testids';

/** Original mascot: a small round drone with one eye. */
export function Mascot({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="2.5" fill="none" strokeLinecap="round">
        <path d="M8 12h10M30 12h10M13 12v6M35 12v6M13 18l5 5M35 18l-5 5" />
        <rect x="15" y="21" width="18" height="17" rx="8" />
      </g>
      <circle cx="24" cy="29" r="4" fill="var(--accent)" />
    </svg>
  );
}

export function Hollow() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [log, setLog] = useState<Array<{ who: 'you' | 'hollow'; text: string }>>([]);
  const [status, setStatus] = useState<'ready' | 'thinking' | 'offline'>('ready');
  const incidentId = useIncident((s) => s.currentId);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    apiFetch<{ mode: string }>('/api/assistant/status')
      .then((r) => setStatus(r.mode === 'off' ? 'offline' : 'ready'))
      .catch(() => setStatus('offline'));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  const ask = async () => {
    const message = input.trim();
    if (!message || status !== 'ready') return;
    setInput('');
    setStatus('thinking');
    setLog((l) => [...l, { who: 'you', text: message }]);
    try {
      const res = await apiFetch<{ reply: string }>('/api/assistant/chat', { method: 'POST', body: { message, incidentId: incidentId ?? undefined } });
      setLog((l) => [...l, { who: 'hollow', text: res.reply }]);
      setStatus('ready');
    } catch (e) {
      const why = (e as Error).message;
      setLog((l) => [...l, { who: 'hollow', text: why === 'offline' ? 'I am offline right now.' : why }]);
      setStatus(why === 'offline' ? 'offline' : 'ready');
    }
  };

  return (
    <>
      {open && (
        <div className="hollow-panel" role="dialog" aria-label="Hollow assistant" data-testid={TESTIDS.hollowPanel}>
          <div className="card-head">
            <span>HI, I&apos;M HOLLOW</span>
            <button type="button" aria-label="Close Hollow" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <p className="dim" data-testid={TESTIDS.hollowStatus}>
            {status === 'offline' ? 'OFFLINE' : status === 'thinking' ? 'Thinking' : 'Ask me anything.'}
          </p>
          <ol className="thread" aria-live="polite">
            {log.map((m, i) => (
              <li key={i} className={m.who} data-testid={hollowMsgTestId(i)}>
                <span>{m.text}</span>
              </li>
            ))}
          </ol>
          <form
            className="compose"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            <input ref={field} aria-label="Ask Hollow" data-testid={TESTIDS.hollowInput} value={input} maxLength={500} onChange={(e) => setInput(e.target.value)} />
            <button type="submit" className="primary" data-testid={TESTIDS.hollowSend} disabled={status !== 'ready'}>
              Ask
            </button>
          </form>
        </div>
      )}
      <button type="button" className="hollow-open" aria-label="Open Hollow assistant" data-testid={TESTIDS.hollowOpen} onClick={() => setOpen(!open)}>
        <Mascot />
      </button>
    </>
  );
}
