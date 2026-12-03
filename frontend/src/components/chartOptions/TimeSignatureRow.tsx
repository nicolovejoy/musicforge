import { choiceClasses } from '@/components/ui/choiceClasses';
import { TIME_SIGNATURES } from '@/lib/metronomeEngine';

/** Time signature — BarStock only. A rendition field like tempo. */
export function TimeSignatureRow({ value, onChange }: { value: string | null; onChange: (value: string) => void }) {
  return (
    <div className="mb-6">
      <label className="block text-sm text-ink-muted mb-2">Time</label>
      <div role="radiogroup" aria-label="Time signature" className="grid grid-cols-6 gap-1">
        {TIME_SIGNATURES.map((ts) => {
          const isOn = value === ts;
          return (
            <button
              key={ts}
              type="button"
              role="radio"
              aria-checked={isOn}
              onClick={() => onChange(ts)}
              className={`py-1.5 text-sm rounded-none border-2 transition-all ${choiceClasses(isOn)}`}
            >
              {ts}
            </button>
          );
        })}
      </div>
    </div>
  );
}
