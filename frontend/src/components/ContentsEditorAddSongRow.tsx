// The contents editor's last row: a title and a page, and "Add a song", which adds the song in one step.
import { useRef, useState } from 'react';
import copy from '@/content/manySongsPdf.json';
import { draftPage } from '@/utils/contentsEditorLogic';
import { BUTTON, INPUT } from './ContentsEditorSongRow';

const text = copy.editor;

export function AddSongRow({ numPages, busy, onAdd }: {
  numPages: number; busy: boolean; onAdd: (title: string, page: number) => void;
}) {
  const [title, setTitle] = useState('');
  const [pageText, setPageText] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  const page = draftPage(pageText.trim(), numPages);

  const add = () => {
    if (page === null) return;
    onAdd(title, page);
    setTitle('');
    setPageText('');
    // Ready for the next song.
    titleRef.current?.focus();
  };

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_4.5rem_auto] gap-2 p-3 lg:grid-cols-[minmax(0,1fr)_5rem_auto]"
      onSubmit={(e) => { e.preventDefault(); add(); }}
    >
      <input
        ref={titleRef} type="text" value={title} disabled={busy} aria-label={text.newTitle} placeholder={text.titlePlaceholder}
        onChange={(e) => setTitle(e.target.value)} className={INPUT}
      />
      <input
        type="text" inputMode="numeric" value={pageText} disabled={busy} aria-label={text.newPage} placeholder={text.newPage}
        onChange={(e) => setPageText(e.target.value)} className={`${INPUT} px-1 text-center`}
      />
      <button type="submit" disabled={busy || page === null} className={BUTTON}>{text.addSong}</button>
    </form>
  );
}
