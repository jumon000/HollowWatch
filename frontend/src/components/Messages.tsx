import { useState } from 'react';
import { useSession } from '../session';
import { send, useIncident } from '../store/incident.store';
import { TESTIDS } from '../testids';

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function Messages() {
  const me = useSession((s) => s.me)!;
  const { incident, outbox } = useIncident();
  const [text, setText] = useState('');
  const [to, setTo] = useState<string[]>([]);
  if (!incident?.participants[me.sessionId]?.present) return null;
  const others = Object.values(incident.participants).filter((p) => p.present && p.id !== me.sessionId);
  const names = (ids: 'all' | string[]) => (ids === 'all' ? 'all' : ids.map((id) => incident.participants[id]?.name ?? id).join(', '));
  const active = incident.status === 'active';

  return (
    <section className="block messages">
      <h2>Messages</h2>
      <ol className="thread" data-testid={TESTIDS.msgThread} aria-live="polite">
        {incident.messages.map((m) => (
          <li key={m.id}>
            <span className="dim">
              {time(m.ts)} {m.fromName} → {names(m.to)}
            </span>
            <span>{m.text}</span>
          </li>
        ))}
        {outbox.map((o) => (
          <li key={o.eventId} className={o.status}>
            <span className="dim">
              {o.status === 'sending' ? 'Sending' : `Not sent: ${o.error}`} → {names(o.to)}
            </span>
            <span>{o.text}</span>
            {o.status === 'failed' && (
              <button type="button" onClick={() => void send(o.text, o.to, o.eventId)}>
                Retry
              </button>
            )}
          </li>
        ))}
      </ol>
      {active && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            void send(text.trim(), to.length ? to : 'all');
            setText('');
          }}
        >
          <label>
            To
            <select
              multiple
              size={Math.min(3, others.length + 1)}
              data-testid={TESTIDS.msgRecipients}
              value={to.length ? to : ['all']}
              onChange={(e) => {
                const chosen = [...e.target.selectedOptions].map((o) => o.value);
                setTo(chosen.includes('all') ? [] : chosen);
              }}
            >
              <option value="all">Everyone</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="compose">
            <input data-testid={TESTIDS.msgInput} aria-label="Message" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
            <button type="submit" data-testid={TESTIDS.msgSend} className="primary">
              Send
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
