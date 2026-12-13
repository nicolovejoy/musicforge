// The contents editor's lines about the text guesser: that it is reading the pages, how many songs are still its
// guesses, and the one button that removes them all. Nothing when there is neither.
import type { ReactNode } from 'react';
import copy from '@/content/manySongsPdf.json';

const text = copy.editor.guess;

export function ContentsEditorGuessBar({ looking, count, busy, onClear }: {
  looking: boolean; count: number; busy: boolean; onClear: () => void;
}): ReactNode {
  if (!looking && count === 0) return null;
  return (
    // Stacked, never side by side: the line wraps on a phone and the button keeps its height.
    <div className="space-y-2">
      {looking && <p role="status" className="text-sm text-ink-muted">{text.looking}</p>}
      {count > 0 && (
        <>
          <p role="status" className="text-sm text-ink-muted">
            {count === 1 ? text.found.one : text.found.many.replaceAll('{count}', String(count))}
          </p>
          <button
            type="button" disabled={busy} onClick={onClear}
            className="min-h-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50"
          >
            {text.clear}
          </button>
        </>
      )}
    </div>
  );
}
