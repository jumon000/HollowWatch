import { ErrorBoundary } from './components/ErrorBoundary';
import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { DEVICES_TOPIC } from '@cockpit/protocol';
import type { DeviceInfo } from '@cockpit/protocol';
import { apiFetch } from './api/client';
import { Hollow } from './components/Hollow';
import { SocketBadge } from './components/SocketBadge';
import { Splash } from './components/Splash';
import { config } from './config';
import { useDeviceSubscriptions } from './hooks/useDeviceSubscriptions';
import { LivePage } from './pages/LivePage';
import { JoinPage } from './pages/JoinPage';
import { LoginPage } from './pages/LoginPage';
import { ReviewPage } from './pages/ReviewPage';
import { useSession } from './session';
import { socketClient } from './socket/socket-client';
import { watchIncidents } from './store/incident.store';
import { useTelemetryStore } from './store/telemetry.store';
import { TESTIDS } from './testids';

type Theme = 'dark' | 'light';
const preferred = (): Theme =>
  (localStorage.getItem('hw.theme') as Theme | null) ?? (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

function Shell() {
  const me = useSession((s) => s.me)!;
  const signOut = useSession((s) => s.signOut);
  const devices = useTelemetryStore((s) => s.devices);
  const setDevices = useTelemetryStore((s) => s.setDevices);
  const [theme, setTheme] = useState<Theme>(preferred);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('hw.theme', theme);
  }, [theme]);

  useEffect(() => {
    const stop = watchIncidents();
    socketClient.connect(config.apiUrl, config.orgId, me.token);
    const unsubscribe = socketClient.subscribe(DEVICES_TOPIC, (p) => Array.isArray(p) && setDevices(p as DeviceInfo[]));
    apiFetch<{ devices: DeviceInfo[] }>('/api/devices')
      .then((res) => {
        if (useTelemetryStore.getState().devices.length === 0) setDevices(res.devices);
      })
      .catch(() => undefined);
    return () => {
      unsubscribe();
      stop();
      socketClient.disconnect();
    };
  }, [me.token, setDevices]);

  useDeviceSubscriptions(devices, config.orgId);

  return (
    <div className="shell">
      <header className="top">
        <span className="brand">HOLLOW WATCH</span>
        <nav aria-label="Sections">
          <NavLink to="/dashboard" end data-testid={TESTIDS.tabLive}>Live</NavLink>
          {!me.inc && <NavLink to="/dashboard/review" data-testid={TESTIDS.tabReview}>Review</NavLink>}
        </nav>
        <div className="top-right">
          <SocketBadge />
          <button type="button" data-testid={TESTIDS.themeToggle} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
          <span className="me" data-testid={TESTIDS.meBadge} title={me.name}>
            {me.name.slice(0, 2).toUpperCase()}
          </span>
          <button type="button" data-testid={TESTIDS.logout} onClick={signOut}>Log out</button>
        </div>
      </header>
      <Routes>
        <Route index element={<ErrorBoundary key="live" label="SOMETHING WENT WRONG" className="map-loading"><LivePage /></ErrorBoundary>} />
        <Route path="review" element={me.inc ? <Navigate to="/dashboard" replace /> : <ErrorBoundary key="review" label="SOMETHING WENT WRONG" className="map-loading"><ReviewPage /></ErrorBoundary>} />
      </Routes>
      <Hollow />
    </div>
  );
}

export function App() {
  const me = useSession((s) => s.me);
  const [splash, setSplash] = useState(() => !sessionStorage.getItem('hw.splash') && !new URLSearchParams(location.search).has('nosplash'));
  const done = useCallback(() => {
    sessionStorage.setItem('hw.splash', '1');
    setSplash(false);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = preferred();
  }, []);
  if (splash) return <Splash done={done} />;

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/join/:token" element={<JoinPage />} />
        <Route path="/login" element={me ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
        <Route path="/dashboard/*" element={me ? <Shell /> : <Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to={me ? '/dashboard' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  );
}
