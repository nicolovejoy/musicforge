import type { VisualIntensity } from '@/lib/metronomeEngine';

interface BeatIndicatorDotsProps {
  isPlaying: boolean;
  currentBeat: number;
  beatsPerMeasure: number;
  bpm: number;
  visualIntensity: VisualIntensity;
}

export function BeatIndicatorDots({
  isPlaying,
  currentBeat,
  beatsPerMeasure,
  bpm,
  visualIntensity,
}: BeatIndicatorDotsProps) {
  // Only show in dramatic mode
  if (visualIntensity !== 'dramatic' || !isPlaying) return null;

  const fadeDuration = Math.min((60000 / bpm) * 2, 1500);

  return (
    <div
      className="absolute z-30 pointer-events-none flex flex-col items-center"
      style={{ right: 45, bottom: 100, gap: 12 }}
    >
      {Array.from({ length: beatsPerMeasure }, (_, i) => {
        const isActive = i === currentBeat;
        const isDownbeat = i === 0;
        const dimColor = 'rgba(255, 255, 255, 0.15)';
        const activeColor = isDownbeat ? 'rgb(51, 204, 77)' : 'rgb(255, 179, 71)';

        return (
          <div
            key={i}
            style={{
              width: 30,
              height: 30,
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Background circle for active flash */}
            <div
              key={isActive ? currentBeat : `dim-${i}`}
              style={{
                position: 'absolute',
                inset: 0,
                borderRadius: '50%',
                backgroundColor: activeColor,
                opacity: 0,
                animation: isActive
                  ? `beatNumFade ${fadeDuration}ms ease-out forwards`
                  : 'none',
              }}
            />
            {/* Beat number */}
            <span
              key={isActive ? `active-${currentBeat}` : `dim-num-${i}`}
              style={{
                position: 'relative',
                zIndex: 1,
                fontSize: 14,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                color: isActive ? 'white' : dimColor,
                animation: isActive
                  ? `beatNumTextFade ${fadeDuration}ms ease-out forwards`
                  : 'none',
              }}
            >
              {i + 1}
            </span>
          </div>
        );
      })}
      <style>{`
        @keyframes beatNumFade {
          0% { opacity: 0.6; }
          100% { opacity: 0; }
        }
        @keyframes beatNumTextFade {
          0% { color: white; }
          100% { color: rgba(255, 255, 255, 0.15); }
        }
      `}</style>
    </div>
  );
}
