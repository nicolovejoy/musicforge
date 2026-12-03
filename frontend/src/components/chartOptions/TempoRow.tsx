import { useRef, useState } from 'react';
import { clampBpm, MAX_BPM, MIN_BPM } from '../metronomeReducer';

interface TempoRowProps {
  /** The tempo the rendition holds when the modal opens. */
  initialTempo: number;
  /** Called with a clamped BPM, only when it differs from the last commit. */
  onCommit: (bpm: number) => void;
}

/**
 * Tempo (features plan 2026-09-25) — a rendition field like key and octave:
 * it reaches the setlist item, Groove Sync followers and the metronome
 * through the same patch. Range = the metronome's.
 *
 * The slider and the number box show one value; it is APPLIED only on commit
 * (slider release / arrow key up / blur, number box Enter / blur), so a drag
 * does not write a history row, a setlist item and a Groove Sync update per
 * pixel. `lastAppliedRef` is the tempo the rendition holds as far as this
 * row knows. Seeded once on mount like every other Chart Options control.
 */
export function TempoRow({ initialTempo, onCommit }: TempoRowProps) {
  const [tempo, setTempo] = useState(initialTempo);
  const [tempoText, setTempoText] = useState(String(initialTempo));
  const lastAppliedRef = useRef(initialTempo);

  const commitTempo = (raw: number) => {
    const next = clampBpm(raw);
    setTempo(next);
    setTempoText(String(next));
    if (next === lastAppliedRef.current) return;
    lastAppliedRef.current = next;
    onCommit(next);
  };

  const handleSlide = (value: number) => {
    setTempo(value);
    setTempoText(String(value));
  };

  const commitFromSlider = (e: { currentTarget: HTMLInputElement }) => {
    commitTempo(Number(e.currentTarget.value));
  };

  const handleTyping = (raw: string) => {
    setTempoText(raw);
    const n = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(n) && n >= MIN_BPM && n <= MAX_BPM) {
      setTempo(Math.round(n));
    }
  };

  const commitFromText = () => {
    const n = Number(tempoText);
    if (tempoText.trim() === '' || !Number.isFinite(n)) {
      setTempo(lastAppliedRef.current);
      setTempoText(String(lastAppliedRef.current));
      return;
    }
    commitTempo(n);
  };

  return (
    <div className="mb-6">
      <label className="block text-sm text-ink-muted mb-2">Tempo</label>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={MIN_BPM}
          max={MAX_BPM}
          step={1}
          value={tempo}
          aria-label="Tempo"
          onChange={(e) => handleSlide(Number(e.currentTarget.value))}
          onPointerUp={commitFromSlider}
          onKeyUp={commitFromSlider}
          onBlur={commitFromSlider}
          className="flex-1 h-1.5 cursor-pointer accent-accent-strong"
        />
        <input
          type="number"
          inputMode="numeric"
          min={MIN_BPM}
          max={MAX_BPM}
          value={tempoText}
          aria-label="Tempo BPM"
          onChange={(e) => handleTyping(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitFromText();
          }}
          onBlur={commitFromText}
          className="w-20 px-2 py-1 text-center tabular-nums rounded-none bg-surface border-2 border-line text-ink-strong"
        />
        <span className="text-xs text-ink-muted">BPM</span>
      </div>
    </div>
  );
}
