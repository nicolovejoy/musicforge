import { choiceClasses } from '@/components/ui/choiceClasses';

interface ToggleRowProps {
  label: string;
  on: boolean;
  onToggle: () => void;
}

/**
 * A full-width Chart Options toggle: the label on the left, a small switch
 * track on the right, the whole row one `aria-pressed` button (#622). The
 * outline marks selection; the track is ink, never ember (the #654 PR body's
 * ToggleRow extraction). Used for Hide lyrics, the per-song toggles and the
 * Note names row.
 */
export function ToggleRow({ label, on, onToggle }: ToggleRowProps) {
  return (
    <button
      onClick={onToggle}
      aria-pressed={on}
      className={`w-full flex items-center justify-between px-3 py-2 text-sm rounded-none border-2 transition-all ${
        choiceClasses(on)
      }`}
    >
      <span>{label}</span>
      <div
        className={`w-8 h-4 rounded-full relative transition-colors ${
          on ? 'bg-ink-strong' : 'bg-surface-active'
        }`}
      >
        <div
          className={`absolute top-0.5 w-3 h-3 rounded-full shadow transition-transform ${
            on ? 'translate-x-4 bg-ground' : 'translate-x-0.5 bg-ink-strong'
          }`}
        />
      </div>
    </button>
  );
}
