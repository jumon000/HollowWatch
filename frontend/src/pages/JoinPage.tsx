import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { useSession } from '../session';

/** /join/:token: a name and JOIN. The session it creates reaches this one incident only. */
export function JoinPage() {
  const { token = '' } = useParams();
  const signIn = useSession((s) => s.signIn);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Enter a name (1-40 characters).');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ sessionId: string; token: string; name: string; serverNow: number; ui?: string[]; incidentId: string }>('/api/join', { method: 'POST', body: { token, name } });
      sessionStorage.setItem('hw.incident', res.incidentId);
      sessionStorage.setItem('hw.autojoin', res.incidentId);
      signIn({ sessionId: res.sessionId, token: res.token, name: res.name, inc: res.incidentId, ui: res.ui ?? [], clockOffset: res.serverNow - Date.now() });
      history.replaceState(null, '', '/dashboard');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <form onSubmit={submit} noValidate>
        <h1>HOLLOW WATCH</h1>
        <p className="dim">You were invited to a live incident.</p>
        <label>
          Name
          <input data-testid="join-name" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <p className="error" role="alert" data-testid="join-error">{error}</p>}
        <button type="submit" className="primary" data-testid="join-submit" disabled={busy}>
          Join
        </button>
      </form>
    </main>
  );
}
