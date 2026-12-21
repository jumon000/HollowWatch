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
import { activeBugs } from './incidents/bugs.js';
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
  /** Require an admin session for /api/control (public deployments). */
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
  app.use(express.json());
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

  if (opts.protectControl)
    app.use('/api/control', (req, res, next) => (req.method === 'GET' || bearer(req)?.role === 'admin' ? next() : res.status(403).json({ error: 'admin only' })));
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
      const cfg = { apiUrl: '', whepUrl: opts.videoWhepPublicUrl, orgId: opts.orgId, videoTransport: opts.videoTransport ?? 'whep', bugs: activeBugs(), ...opts.appConfig };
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
