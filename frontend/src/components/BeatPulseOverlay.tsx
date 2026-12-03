import type { VisualIntensity } from '@/lib/metronomeEngine';

interface BeatPulseOverlayProps {
  isPlaying: boolean;
  currentBeat: number;
  bpm: number;
  visualIntensity: VisualIntensity;
}

const BORDER_WIDTH: Record<VisualIntensity, number> = {
  off: 0,
  subtle: 6,
  moderate: 10,
  dramatic: 16,
};

export function BeatPulseOverlay({
  isPlaying,
  currentBeat,
  bpm,
  visualIntensity,
}: BeatPulseOverlayProps) {
  if (visualIntensity === 'off' || !isPlaying) return null;

  const isDownbeat = currentBeat === 0;

  const borderWidth = BORDER_WIDTH[visualIntensity];
  const color = isDownbeat ? 'rgb(51, 204, 77)' : 'rgb(255, 128, 0)';
  const beatDurationMs = 60000 / bpm;
  const fadeDuration = Math.min(beatDurationMs * 0.7, 300);

  return (
    <>
      {/* Re-key on every beat to restart the CSS animation */}
      <div
        key={currentBeat}
        className="absolute inset-0 pointer-events-none z-30"
        style={{
          boxShadow: `inset 0 0 0 ${borderWidth}px ${color}`,
          animation: `pulseFade ${fadeDuration}ms ease-out forwards`,
        }}
      />
      <style>{`
        @keyframes pulseFade {
          0% { opacity: 1; }
          100% { opacity: 0; }
        }
      `}</style>
    </>
  );
}
