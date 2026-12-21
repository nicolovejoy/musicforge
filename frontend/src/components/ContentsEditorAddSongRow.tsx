// The contents editor's last row: a title and a page, and "Add a song", which adds the song in one step. The fields'
// text and which one has the focus are held by the dialog, so they survive the row moving at 1024 px (a tablet turned).
import { useEffect, useRef, useState } from 'react';
import copy from '@/content/manySongsPdf.json';
import { draftPage } from '@/utils/contentsEditorLogic';
import { BUTTON, INPUT } from './ContentsEditorSongRow';

const text = copy.editor;

export interface AddSongFields { title: string; page: string; focused: 'title' | 'page' | null }

export function AddSongRow({ numPages, busy, fields, onFields, onAdd }: {
  numPages: number; busy: boolean; fields: AddSongFields;
  onFields: (change: (was: AddSongFields) => AddSongFields) => void;
  onAdd: (title: string, page: number) => void;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLInputElement>(null);
  const page = draftPage(fields.page.trim(), numPages);
  // A field that had the focus when the row moved has it again.
  const [focusedAtMount] = useState(fields.focused);
  useEffect(() => {
    if (focusedAtMount === 'title') titleRef.current?.focus();
    if (focusedAtMount === 'page') pageRef.current?.focus();
  }, [focusedAtMount]);

  const add = () => {
    if (page === null) return;
    onAdd(fields.title, page);
    onFields((was) => ({ ...was, title: '', page: '' }));
    // Ready for the next song.
    titleRef.current?.focus();
  };
  const focusOn = (field: 'title' | 'page') => () => onFields((was) => ({ ...was, focused: field }));
  const blur = () => onFields((was) => ({ ...was, focused: null }));

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_4.5rem_auto] gap-2 p-3 lg:grid-cols-[minmax(0,1fr)_5rem_auto]"
      onSubmit={(e) => { e.preventDefault(); add(); }}
    >
      <input
        ref={titleRef} type="text" value={fields.title} disabled={busy} aria-label={text.newTitle} placeholder={text.titlePlaceholder}
        onChange={(e) => { const title = e.target.value; onFields((was) => ({ ...was, title })); }}
        onFocus={focusOn('title')} onBlur={blur} className={INPUT}
      />
      <input
        ref={pageRef} type="text" inputMode="numeric" value={fields.page} disabled={busy} aria-label={text.newPage} placeholder={text.newPage}
        onChange={(e) => { const value = e.target.value; onFields((was) => ({ ...was, page: value })); }}
        onFocus={focusOn('page')} onBlur={blur} className={`${INPUT} px-1 text-center`}
      />
      <button type="submit" disabled={busy || page === null} className={BUTTON}>{text.addSong}</button>
    </form>
  );
}
