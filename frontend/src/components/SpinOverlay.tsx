import { useEffect, useState } from 'react';
import { DiceIcon } from './DiceIcon';

interface SpinOverlayProps {
  active: boolean;
  songTitle: string | null;
  status: 'picking' | 'loading' | 'ready';
  cached: boolean | null;
  onComplete: () => void;
}

export function SpinOverlay({ active, songTitle, status, cached, onComplete }: SpinOverlayProps) {
  const [fading, setFading] = useState(false);

  // Reset fading when deactivated (in-render state adjustment, not an effect)
  const [prevActive, setPrevActive] = useState(active);
  if (prevActive !== active) {
    setPrevActive(active);
    if (!active) setFading(false);
  }

  // When status becomes 'ready', pause briefly to show title, then fade out
  useEffect(() => {
    if (status !== 'ready' || !active) return;
    const pauseTimer = setTimeout(() => setFading(true), 400);
    return () => clearTimeout(pauseTimer);
  }, [status, active]);

  // When fading starts, wait for CSS transition then signal completion
  useEffect(() => {
    if (!fading) return;
    const fadeTimer = setTimeout(onComplete, 300);
    return () => clearTimeout(fadeTimer);
  }, [fading, onComplete]);

  if (!active) return null;

  const statusText = (() => {
    if (status === 'picking') return null;
    if (status === 'loading' && cached === true) return 'Loading from cache...';
    if (status === 'loading' && cached === false) return 'Rendering PDF...';
    if (status === 'loading') return 'Loading...';
    return null;
  })();

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-center justify-center bg-chrome transition-opacity duration-300 ${
        fading ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div className="text-center">
        {status === 'picking' ? (
          <>
            <DiceIcon className="w-16 h-16 text-accent mx-auto mb-6" spinning />
            <p className="text-xl text-ink-hover">Spinning...</p>
          </>
        ) : (
          <>
            <h2 className="text-3xl font-bold text-ink-strong mb-3">{songTitle}</h2>
            {statusText && <p className="text-ink-muted">{statusText}</p>}
          </>
        )}
      </div>
    </div>
  );
}
