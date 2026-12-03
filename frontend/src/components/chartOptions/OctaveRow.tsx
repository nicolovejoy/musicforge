import { PiCaretUpBold, PiCaretDownBold } from 'react-icons/pi';
import { OCTAVE_MAX, OCTAVE_MIN } from './octaveLogic';

/** The up/down stepper shared by the octave control and "Your view" text size. */
export function StepperRow({
  label, value, onNudge, atMin, atMax, downLabel, upLabel, live,
}: {
  label: string;
  value: string;
  onNudge: (delta: number) => void;
  atMin: boolean;
  atMax: boolean;
  downLabel: string;
  upLabel: string;
  /** Announce the value as it changes (the text-size row does; octave does not). */
  live?: boolean;
}) {
  const button = 'p-2 rounded-none bg-surface border-2 border-line text-ink-hover hover:border-line-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors';
  return (
    <div>
      <label className="block text-sm text-ink-muted mb-2">{label}</label>
      <div className="flex items-center justify-center gap-4">
        <button onClick={() => onNudge(-1)} disabled={atMin} className={button} aria-label={downLabel}>
          <PiCaretDownBold size={20} />
        </button>
        <span aria-live={live ? 'polite' : undefined} className="text-ink-strong w-16 text-center font-medium">
          {value}
        </span>
        <button onClick={() => onNudge(1)} disabled={atMax} className={button} aria-label={upLabel}>
          <PiCaretUpBold size={20} />
        </button>
      </div>
    </div>
  );
}

/** Octave adjustment: applies immediately, keeps the modal open. */
export function OctaveRow({ octaveOffset, onNudge }: { octaveOffset: number; onNudge: (delta: number) => void }) {
  return (
    <div className="mb-6">
      <StepperRow
        label="Octave"
        value={octaveOffset === 0 ? '0' : octaveOffset > 0 ? `+${octaveOffset}` : String(octaveOffset)}
        onNudge={onNudge}
        atMin={octaveOffset <= OCTAVE_MIN}
        atMax={octaveOffset >= OCTAVE_MAX}
        downLabel="Octave down"
        upLabel="Octave up"
      />
    </div>
  );
}
