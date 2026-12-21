// The contents editor's lines about the text guesser: that it is reading the pages, how many songs are still its
// guesses, and the one button that removes them all. The line and the button are also exported apart, for the wide
// header that puts the line among the status lines and the button beside "Find a song".
import type { ReactNode } from 'react';
import copy from '@/content/manySongsPdf.json';
import type { SongStartsSource } from '@/services/pdfSongStartsReading';

const text = copy.editor.guess;

interface GuessProps { looking: boolean; count: number; from: SongStartsSource }

export function ContentsEditorGuessLine({ looking, count, from, className = 'text-sm text-ink-muted' }: GuessProps & { className?: string }): ReactNode {
  const found = from === 'contents' ? text.fromContents : text.found;
  const line = looking ? text.looking
    : count === 0 ? ''
      : count === 1 ? found.one : found.many.replaceAll('{count}', String(count));
  // One status line, mounted from the start and only its text changing: a screen reader announces a change to a live
  // region, not one that arrives already filled. Empty, it takes no room.
  return <p role="status" className={line === '' ? 'sr-only' : className}>{line}</p>;
}

export function ContentsEditorClearGuesses({ count, busy, onClear, className = 'block' }: {
  count: number; busy: boolean; onClear: () => void; className?: string;
}): ReactNode {
  if (count === 0) return null;
  return (
    <button
      type="button" disabled={busy} onClick={onClear}
      className={`${className} min-h-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50`}
    >
      {text.clear}
    </button>
  );
}

export function ContentsEditorGuessBar({ looking, count, from, busy, onClear }: GuessProps & {
  busy: boolean; onClear: () => void;
}): ReactNode {
  return (
    <>
      <ContentsEditorGuessLine looking={looking} count={count} from={from} />
      {/* Under the line, never beside it: the line wraps on a phone and the button keeps its height. */}
      <ContentsEditorClearGuesses count={count} busy={busy} onClear={onClear} />
    </>
  );
}
