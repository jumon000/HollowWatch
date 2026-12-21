import Hls from 'hls.js';
import type { WhepState } from './whep';

const RETRY_MS = 2000;
const STALL_MS = 8000; // HLS buffers in segments, so it gets longer than WebRTC before a restart

/** HLS playback for hosts that cannot carry WebRTC. Same contract as playWhep: recovers by itself. */
export function playHls(url: string, video: HTMLVideoElement, onState: (s: WhepState) => void): () => void {
  let hls: Hls | null = null;
  let cancelled = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let lastTime = -1;
  let progressAt = Date.now();

  const teardown = () => {
    hls?.destroy();
    hls = null;
  };
  const again = () => {
    if (cancelled || retry) return;
    teardown();
    onState('reconnecting');
    retry = setTimeout(() => {
      retry = null;
      connect();
    }, RETRY_MS);
  };
  const connect = () => {
    if (cancelled) return;
    progressAt = Date.now();
    if (Hls.isSupported()) {
      hls = new Hls({ liveSyncDurationCount: 2, maxLiveSyncPlaybackRate: 1.5 });
      hls.on(Hls.Events.ERROR, (_e, data) => data.fatal && again());
      hls.loadSource(url);
      hls.attachMedia(video);
    } else video.src = url; // Safari plays HLS itself
    void video.play().catch(() => undefined);
  };

  const onPlaying = () => onState('playing');
  video.addEventListener('playing', onPlaying);
  const watch = setInterval(() => {
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      progressAt = Date.now();
    } else if (Date.now() - progressAt > STALL_MS) again();
  }, 1000);
  connect();

  return () => {
    cancelled = true;
    if (retry) clearTimeout(retry);
    clearInterval(watch);
    video.removeEventListener('playing', onPlaying);
    teardown();
    video.removeAttribute('src');
    video.srcObject = null;
  };
}
