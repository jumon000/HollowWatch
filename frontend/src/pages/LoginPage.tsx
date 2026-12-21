import { useState } from 'react';
import type { Role } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { useSession } from '../session';
import { TESTIDS } from '../testids';

export function LoginPage() {
  const signIn = useSession((s) => s.signIn);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Enter a name (1-40 characters).');
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ sessionId: string; token: string; role: Role; name: string; serverNow: number }>('/api/session', {
        method: 'POST',
        body: { name, role, adminCode: role === 'admin' ? code : undefined },
      });
      signIn({ sessionId: res.sessionId, token: res.token, role: res.role, name: res.name, clockOffset: res.serverNow - Date.now() });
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
        <label>
          Name
          <input data-testid={TESTIDS.loginName} value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset>
          <legend>Role</legend>
          <label>
            <input type="radio" name="role" data-testid={TESTIDS.loginRoleUser} checked={role === 'user'} onChange={() => setRole('user')} /> User
          </label>
          <label>
            <input type="radio" name="role" data-testid={TESTIDS.loginRoleAdmin} checked={role === 'admin'} onChange={() => setRole('admin')} /> Admin
          </label>
        </fieldset>
        {role === 'admin' && (
          <label>
            Admin code
            <input type="password" data-testid={TESTIDS.loginAdminCode} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        )}
        {error && (
          <p className="error" role="alert" data-testid={TESTIDS.loginError}>
            {error}
          </p>
        )}
        <button type="submit" className="primary" data-testid={TESTIDS.loginSubmit} disabled={busy}>
          Enter
        </button>
      </form>
    </main>
  );
}
