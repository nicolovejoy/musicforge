import { choiceClasses } from './ui/choiceClasses';
import type { BrowseSortMode } from './browseSortLogic';

const OPTIONS: { mode: BrowseSortMode; label: string }[] = [
  { mode: 'title', label: 'Title' },
  { mode: 'recent', label: 'Recently added' },
];

/** Browse's sort (#882), the same segmented shape as the Public domain filter beside it. */
export function BrowseSortControl({ mode, onChange }: { mode: BrowseSortMode; onChange: (mode: BrowseSortMode) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-ink-dim" aria-hidden="true">Sort</span>
      <div className="inline-flex rounded-none border border-line" role="group" aria-label="Sort">
        {OPTIONS.map((o) => (
          <button
            key={o.mode}
            type="button"
            onClick={() => onChange(o.mode)}
            aria-pressed={mode === o.mode}
            className={`px-3 py-1.5 whitespace-nowrap transition-colors ${choiceClasses(mode === o.mode)}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
