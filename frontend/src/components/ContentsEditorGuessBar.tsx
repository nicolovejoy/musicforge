// The contents editor's lines about the text guesser: that it is reading the pages, how many songs are still its
// guesses, and the one button that removes them all.
import type { ReactNode } from 'react';
import copy from '@/content/manySongsPdf.json';

const text = copy.editor.guess;

export function ContentsEditorGuessBar({ looking, count, busy, onClear }: {
  looking: boolean; count: number; busy: boolean; onClear: () => void;
}): ReactNode {
  const line = looking ? text.looking
    : count === 0 ? ''
      : count === 1 ? text.found.one : text.found.many.replaceAll('{count}', String(count));
  return (
    <>
      {/* One status line, mounted from the start and only its text changing: a screen reader announces a change
          to a live region, not one that arrives already filled. Empty, it takes no room. */}
      <p role="status" className={line === '' ? 'sr-only' : 'text-sm text-ink-muted'}>{line}</p>
      {/* Under the line, never beside it: the line wraps on a phone and the button keeps its height. */}
      {count > 0 && (
        <button
          type="button" disabled={busy} onClick={onClear}
          className="block min-h-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50"
        >
          {text.clear}
        </button>
      )}
    </>
  );
}
