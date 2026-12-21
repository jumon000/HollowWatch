import { existsSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import type { Command, CommandAck } from '@cockpit/protocol';
import { assistantRouter } from './assistant/index.js';
import { controlRouter } from './control/router.js';
import { bearer, incidentApi } from './incidents/api.js';
import { controlTokenValid, labRouter } from './lab/index.js';
import { FaultController } from './control/faults.js';
import { SimClient } from './control/sim-client.js';
import { VideoController } from './control/video.js';
import { RetainedStore } from './socket/retained.js';
import { attachSocket } from './socket/server.js';

export interface AppOptions {
  simSharedSecret: string;
  simUrl: string;
  corsOrigin: string[];
  orgId: string;
  videoApiUrl: string;
  videoRtspInternal: string;
  videoWhepPublicUrl: string;
  videoSampleFiles: string[];
  /** Where incident records are written. */
  dataDir?: string;
  /** Built frontend to serve from this process (single-service deploy and e2e runs). */
  staticDir?: string;
  videoTransport?: 'whep' | 'hls';
  hlsInternal?: string;
  /** Require the X-Control-Token header (CONTROL_TOKEN) for /api/control and the client-error log (public deployments). */
  protectControl?: boolean;
  appConfig?: Record<string, unknown>;
}

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp(opts: AppOptions) {
  const app = express();
  const httpServer = createServer(app);
  const retained = new RetainedStore();
  const sim = new SimClient(opts.simUrl);
  const startedAt = Date.now();
  let simConnected = false;
  let faults: FaultController | undefined;

  const hub = attachSocket(httpServer, {
    simSharedSecret: opts.simSharedSecret,
    corsOrigin: opts.corsOrigin,
    retained,
    onCommand: async (cmd: Command): Promise<CommandAck> => {
      try {
        return await sim.command(cmd);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
    onSimStatus: (connected) => {
      simConnected = connected;
    },
    faults: () => faults,
  });

  const video = new VideoController({
    apiUrl: opts.videoApiUrl,
    rtspInternal: opts.videoRtspInternal,
    whepPublicUrl: opts.videoWhepPublicUrl,
    sampleFiles: opts.videoSampleFiles,
    orgId: opts.orgId,
    publish: hub.publish,
    transport: opts.videoTransport,
  });

  faults = new FaultController({
    kickClients: hub.kickClients,
    kickSimulator: hub.kickSimulator,
    video,
    droneIds: async () => (await sim.devices()).filter((d) => d.type === 'drone').map((d) => d.id),
  });

  app.use(cors({ origin: opts.corsOrigin.includes('*') ? '*' : opts.corsOrigin }));
  app.use(express.json({ limit: '2mb' }));
  app.use((req, _res, next) => {
    if (req.method !== 'GET') console.log(`[backend] ${req.method} ${req.path} from ${req.ip} ua=${(req.get('user-agent') ?? '').slice(0, 40)} ref=${req.get('referer') ?? '-'}`);
    next();
  });

  app.get('/api/health', async (_req, res) => {
    res.json({
      status: 'ok',
      simulator: simConnected ? 'connected' : 'disconnected',
      video: (await video.isUp()) ? 'up' : 'down',
      uptime: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/devices', async (_req, res) => {
    try {
      const devices = await sim.devices();
      res.json({ devices, orgId: opts.orgId });
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });

  const incidents = incidentApi(hub.io, opts.dataDir ?? join(publicDir, '..', 'data'), () => faults?.delayFor() ?? 0, sim);
  app.use('/api', incidents.router);
  app.use('/api', assistantRouter(incidents.store, retained, opts.orgId, async () => (await sim.devices()).filter((d) => d.type === 'drone').map((d) => d.id)));

  const controlOk = (req: express.Request) => !opts.protectControl || controlTokenValid(req);
  if (opts.protectControl) app.use('/api/control', (req, res, next) => (controlOk(req) ? next() : res.status(403).json({ error: 'control token required' })));

  // Browser errors, so a blank page can be diagnosed. Small, rate limited, no tokens or personal data kept.
  const clientErrors: Array<Record<string, unknown>> = [];
  const errorHits = new Map<string, number[]>();
  app.post('/api/client-errors', express.json({ limit: '8kb' }), (req, res) => {
    const who = bearer(req)?.sid ?? req.ip ?? 'anon';
    const now = Date.now();
    const recent = (errorHits.get(who) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= 20) return res.status(429).end();
    errorHits.set(who, [...recent, now]);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const clip = (v: unknown, n: number) => String(v ?? '').slice(0, n);
    clientErrors.push({ ts: now, message: clip(b.message, 500), stack: clip(b.stack, 2000), route: clip(b.route, 100), userAgent: clip(b.userAgent, 200) });
    if (clientErrors.length > 200) clientErrors.shift();
    res.status(204).end();
  });
  app.get('/api/client-errors', (req, res) => (controlOk(req) ? res.json({ errors: clientErrors }) : res.status(403).json({ error: 'control token required' })));

  app.use(
    '/api',
    labRouter(async (since) => {
      // Delete what the run created (incidents started since, extra drones) and put the default drones back.
      if (since > 0) incidents.store.purge(since);
      for (const d of (await sim.devices().catch(() => [])).filter((x) => x.type === 'drone' && !/^drone-[1-5]$/.test(x.id))) await sim.removeDrone(d.id).catch(() => undefined);
      await sim.control({ action: 'reset' }).catch(() => undefined);
      await sim.control({ action: 'start' }).catch(() => undefined);
      await faults?.clear().catch(() => undefined);
    }),
  );
  app.post('/api/control/tamper', (req, res) => {
    if (!controlOk(req)) return res.status(403).json({ error: 'control token required' });
    res.json({ ok: incidents.store.tamper(String(req.body?.incidentId ?? '')) });
  });
  app.use('/api/control', controlRouter(sim, video, faults));

  const staticDir = opts.staticDir;
  if (staticDir && existsSync(staticDir)) {
    // HLS for hosts that cannot carry WebRTC: proxied from MediaMTX so everything stays on one port.
    app.use('/hls', (req, res) => {
      const target = new URL(req.url, opts.hlsInternal ?? 'http://127.0.0.1:8888');
      const upstream = httpRequest(target, { method: req.method, headers: { cookie: req.headers.cookie ?? '' } }, (r) => {
        const headers = { ...r.headers };
        if (headers.location?.startsWith('/')) headers.location = `/hls${headers.location}`;
        res.writeHead(r.statusCode ?? 502, headers);
        r.pipe(res);
      });
      upstream.on('error', () => res.status(502).end());
      upstream.end();
    });
    // Browser configuration, generated so one build works everywhere. Same origin, so apiUrl is empty.
    app.get('/config.js', (_req, res) => {
      const cfg = { apiUrl: '', whepUrl: opts.videoWhepPublicUrl, orgId: opts.orgId, videoTransport: opts.videoTransport ?? 'whep', ...opts.appConfig };
      res.type('application/javascript').set('cache-control', 'no-store').send(`window.__config = ${JSON.stringify(cfg)};`);
    });
    app.get('/control-panel', (_req, res) => res.sendFile(join(publicDir, 'dashboard.html')));
    app.use(express.static(staticDir, { index: false }));
    app.get('*', (req, res, next) => (req.path.startsWith('/api/') ? next() : res.sendFile(join(staticDir, 'index.html'))));
  } else {
    app.get('/dashboard', (_req, res) => res.sendFile(join(publicDir, 'dashboard.html')));
    app.use('/dashboard', express.static(publicDir));
    app.get('/', (_req, res) => res.redirect('/dashboard'));
  }

  return { app, httpServer, io: hub.io, publish: hub.publish, sim, video, retained, faults, incidents };
}
