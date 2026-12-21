import { useEffect, useState } from 'react';
import { useSession } from '../session';
import { markRead, useIncident } from '../store/incident.store';

/** An URGENT message: a large banner and a beep until it is acknowledged with one tap (PRD 6.4). */
export function UrgentBanner() {
  const me = useSession((s) => s.me)!;
  const incident = useIncident((s) => s.incident);
  const [done, setDone] = useState<Set<string>>(new Set());
  const open = incident?.messages.find((m) => m.urgent && m.from !== me.sessionId && !m.read.includes(me.sessionId) && !done.has(m.id));
  useEffect(() => {
    if (!open) return;
    try {
      const ctx = new AudioContext();
      const o = ctx.createOscillator();
      o.connect(ctx.destination);
      o.frequency.value = 880;
      o.start();
      o.stop(ctx.currentTime + 0.4);
    } catch {
      /* no audio allowed yet */
    }
    navigator.vibrate?.([200, 100, 200]);
  }, [open?.id]);
  if (!open) return null;
  return (
    <div className="urgent-banner" role="alertdialog" data-testid="urgent-banner">
      URGENT · {open.fromName}: {open.text}
      <button
        type="button"
        data-testid="urgent-ack"
        onClick={() => {
          setDone(new Set(done).add(open.id));
          void markRead(open.id);
        }}
      >
        GOT IT
      </button>
    </div>
  );
}
