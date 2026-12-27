// Port of the retired iOS app's BarstockChartView CountInIndicatorRow illumination logic
// (#261). Renders while the metronome is counting in: `countInBars` rows of
// `beatsPerMeasure` dots, illuminating the beat that just sounded (green for
// the downbeat, orange otherwise) with its beat number — same palette as
// BeatIndicatorDots / the floating control's beat dots. Unlike that version, this is
// display-only (no tap-to-choose-length interaction; web has no chart-line
// layout to size a tap target against) and shows exactly `countInBars` rows
// rather than a fixed 2-row grid with dead prefix dots.
//
// Styled to match GrooveSyncFollower's follower-side count-in countdown card
// (#260) so the leader and a following device read as "the same feature".

interface CountInOverlayProps {
  isCountingIn: boolean;
  countInBars: number;
  beatsPerMeasure: number;
  /** 0-indexed beat that just sounded across the whole count-in, or -1. */
  currentCountInBeat: number;
}

export function CountInOverlay({
  isCountingIn,
  countInBars,
  beatsPerMeasure,
  currentCountInBeat,
}: CountInOverlayProps) {
  if (!isCountingIn || countInBars <= 0 || beatsPerMeasure <= 0) return null;

  return (
    <div
      className="absolute inset-0 z-40 flex items-center justify-center bg-black/50 pointer-events-none"
      data-testid="count-in-overlay"
    >
      <div className="px-8 py-6 bg-black/70 backdrop-blur-md rounded-2xl border-2 border-line flex flex-col items-center gap-3">
        <p className="text-ink-muted text-sm uppercase tracking-widest">Count-In</p>
        <div className="flex flex-col gap-2">
          {Array.from({ length: countInBars }, (_, bar) => (
            <div key={bar} className="flex gap-2 justify-center">
              {Array.from({ length: beatsPerMeasure }, (_, beat) => {
                const dotIndex = bar * beatsPerMeasure + beat;
                const isLit = dotIndex === currentCountInBeat;
                const isDownbeat = beat === 0;
                return (
                  <div
                    key={beat}
                    data-testid={`count-in-dot-${dotIndex}`}
                    data-lit={isLit}
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-colors duration-75 ${
                      isLit
                        ? isDownbeat
                          ? 'bg-[rgb(51,204,77)] text-on-accent'
                          : 'bg-[rgb(255,128,0)] text-on-accent'
                        : 'bg-white/15 text-transparent'
                    }`}
                  >
                    {beat + 1}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
