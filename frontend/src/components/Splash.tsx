import { useEffect } from 'react';
import { TESTIDS } from '../testids';

const MS = 2800;

export function Splash({ done }: { done: () => void }) {
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(done, reduced ? 800 : MS);
    const key = (e: KeyboardEvent) => (e.key === 'Enter' || e.key === 'Escape') && done();
    window.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', key);
    };
  }, [done]);

  return (
    <div className="splash" data-testid={TESTIDS.splash} onClick={done}>
      <svg viewBox="0 0 320 180" width="320" role="img" aria-label="An eye behind a magnifying lens">
        <path className="splash-eye" d="M30 90C75 30 245 30 290 90C245 150 75 150 30 90Z" />
        <circle className="splash-iris" cx="160" cy="90" r="30" />
        <g className="splash-lens">
          <clipPath id="lens">
            <circle cx="160" cy="90" r="44" />
          </clipPath>
          <g clipPath="url(#lens)">
            <circle cx="160" cy="90" r="30" fill="#E5484D" />
            <circle cx="160" cy="90" r="11" fill="#161616" />
          </g>
          <circle cx="160" cy="90" r="44" />
          <path d="M192 121L228 158" />
        </g>
      </svg>
      <p className="splash-name">HOLLOW WATCH</p>
      <p className="splash-sub">LIVE INCIDENT RESPONSE</p>
      <button type="button" data-testid={TESTIDS.splashSkip} onClick={done}>
        Skip
      </button>
    </div>
  );
}
