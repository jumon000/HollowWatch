import { useEffect, useRef, useState } from 'react';
import { bug, config } from '../config';
import { videoInfo } from '../probe';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';
import { playHls } from './hls';
import { playWhep, type WhepState } from './whep';
import { AerialFeed } from './AerialFeed';
import { SITES } from '../sites';
import { ageOf } from '../freshness';

const FROZEN_MS = 2500;

export function VideoTile() {
  const selected = useTelemetryStore((s) => s.selectedDeviceId);
  const devices = useTelemetryStore((s) => s.devices);
  const device = devices.find((d) => d.id === selected);
  const droneId = device?.type === 'drone' ? device.id : device?.droneId;
  const video = useTelemetryStore((s) => (droneId ? s.data[droneId]?.video : undefined));
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<WhepState>('connecting');
  const [moving, setMoving] = useState(true);

  const enabled = video?.enabled === true && !!video.url;
  // B5: the player is never restarted when the selection changes, so the previous drone's picture stays up.
  const firstUrl = useRef<string | null>(null);
  if (enabled && !firstUrl.current) firstUrl.current = video!.url;
  const url = enabled ? (bug('B5') ? firstUrl.current : video!.url) : null;

  useEffect(() => {
    const el = videoRef.current;
    if (!url || !el) return;
    setState('connecting');
    return config.videoTransport === 'hls' ? playHls(url, el, setState) : playWhep(url, el, setState);
  }, [url]);

  // "Live" is a claim about pictures moving, not about a connection being open.
  useEffect(() => {
    let last = -1;
    let at = Date.now();
    setMoving(true);
    const timer = setInterval(() => {
      const el = videoRef.current;
      // Count decoded frames: a WebRTC element's clock keeps running over a frozen picture.
      const t = el?.getVideoPlaybackQuality?.().totalVideoFrames ?? el?.currentTime ?? 0;
      if (t !== last) {
        last = t;
        at = Date.now();
      }
      setMoving(Date.now() - at < FROZEN_MS);
    }, 500);
    return () => clearInterval(timer);
  }, [url]);

  const aerial = config.videoTransport === 'hls' && !!droneId;
  const dd = useTelemetryStore((s) => (droneId ? s.data[droneId] : undefined));
  const [, tick] = useState(0);
  useEffect(() => {
    if (!aerial) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [aerial]);
  const age = ageOf(dd, 'global_position');
  const playing = bug('B6') ? 'live' : moving ? 'live' : 'frozen';
  const label = aerial && !enabled ? (age !== null && age < 3000 ? 'live' : 'frozen') : !enabled ? 'off' : bug('B6') ? 'live' : state === 'playing' ? playing : state;
  videoInfo.droneId = droneId ?? null;
  videoInfo.label = label;
  videoInfo.element = videoRef.current;

  return (
    <div className="video-tile">
      <div className="video-header">
        <span>{aerial && droneId ? `${device?.name ?? droneId}${SITES[droneId] ? ` · ${SITES[droneId]}` : ' · Incident'}` : `FPV ${device?.name ? `· ${device.name}` : ''}`}</span>
        <span className={`video-state video-state-${label}`} data-testid={TESTIDS.videoState}>
          {label}
        </span>
      </div>
      {aerial && <AerialFeed droneId={droneId!} />}
      {enabled ? (
        <video
          data-testid={TESTIDS.videoPlayer}
          data-state={state}
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="video-player"
          style={aerial ? { position: 'absolute', width: 2, height: 2, opacity: 0, pointerEvents: 'none' } : undefined}
        />
      ) : aerial ? null : (
        <div className="video-placeholder" data-testid={TESTIDS.videoPlayer} data-state="off">
          Video off
        </div>
      )}
    </div>
  );
}
