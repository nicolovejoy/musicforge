// Chart import Phase 3: the chooser for a song with two or more versions. It
// lists them best first, opens the one tapped, and sets or clears the person's
// default. The marks follow the profile's pins as usePreferredVersion reports
// them, never a promise that a write resolved. Chrome comes from the shared Modal.
import { useEffect, useId, useRef, useState } from 'react';
import copy from '@/content/songVersions.json';
import offlineCopy from '@/content/offlinePdfs.json';
import { useKeptPdfs } from '@/contexts/KeptPdfsContext';
import { pdfRowOfflineState } from '@/utils/offlinePdfLogic';
import { usePreferredVersion } from '@/hooks/usePreferredVersion';
import type { Instrument, SongSummary } from '@/types/catalog';
import { pinnedVersionIn, versionLine, type SongGroup } from '@/utils/songVersionsLogic';
import { Modal } from './Modal';

export function SongVersionsDialog({ group, instrument, openSongId, onOpen, onClose }: {
  group: SongGroup;
  instrument: Instrument;
  /** The version the viewer shows: marked "Open now" and not offered. Absent from Browse. */
  openSongId?: string | null;
  /** Called with the version tapped. The parent closes the dialog and opens it. */
  onOpen: (version: SongSummary) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  // Listed from the device because Drive could not list: a PDF with no kept copy is shown but cannot open.
  const { kept, source } = useKeptPdfs();
  const { uid, publisher, rank, pinnedFor, setPinned } = usePreferredVersion(instrument);
  const [failed, setFailed] = useState(false);
  // The latest pin attempt: a rejection from an older one is not the person's current answer.
  const attempt = useRef(0);
  // The row whose pin control was just used; its button unmounts when the profile's pins change.
  const refocus = useRef<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const closeRef = useRef<HTMLButtonElement>(null);

  const ranked = rank(group);
  // A pin that names no version here is no pin (the chart left the shelf).
  const pinnedId = pinnedFor(group.key);
  const pinnedRow = pinnedVersionIn(ranked, pinnedId);

  // The pin control the person pressed is replaced when the pins change (Make default
  // becomes Clear default, a mark replaces a button). Focus would fall to the page
  // behind the dialog, so hand it to the row's first control, else Close.
  useEffect(() => {
    const rowId = refocus.current;
    if (rowId === null) return;
    const active = document.activeElement;
    if (active && active !== document.body) { refocus.current = null; return; }
    refocus.current = null;
    (rowRefs.current.get(rowId)?.querySelector('button') ?? closeRef.current)?.focus();
  }, [pinnedId]);

  const pin = async (rowSongId: string, songId: string | null) => {
    const mine = ++attempt.current;
    setFailed(false);
    refocus.current = rowSongId;
    try {
      await setPinned(group.key, songId);
    } catch {
      if (mine === attempt.current) { setFailed(true); refocus.current = null; }
    }
  };

  return (
    <Modal onClose={onClose} titleId={headingId}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl">
      <div className="p-4 border-b border-line">
        <h3 id={headingId} className="text-lg font-bold text-ink-strong">{copy.dialog.heading.replace('{title}', ranked[0].title)}</h3>
        <p className="mt-1 text-sm text-ink-muted">{copy.dialog.intro}</p>
      </div>
      <div className="p-4 space-y-3">
        <ul className="space-y-2">
          {ranked.map((version, index) => {
            const line = versionLine(version, instrument, { uid, publisher });
            const isOpen = !!openSongId && version.song_id === openSongId;
            const isPinned = version === pinnedRow;
            const notSaved = pdfRowOfflineState(version, kept, source) === 'notSaved';
            return (
              <li key={version.song_id ?? `${index}:${line}`}
                ref={(el) => { if (!version.song_id) return; if (el) rowRefs.current.set(version.song_id, el); else rowRefs.current.delete(version.song_id); }}
                className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  {isOpen ? (
                    <div className="py-2 text-ink-strong">
                      <span>{line}</span>{' '}
                      <span className="text-sm text-ink-muted">{copy.dialog.openMark}</span>
                    </div>
                  ) : (
                    <button onClick={() => { if (!notSaved) onOpen(version); }}
                      aria-disabled={notSaved || undefined}
                      className="w-full text-left py-2 px-3 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium">
                      {line}
                      {notSaved && <>{' '}<span className="text-sm text-ink-muted">{offlineCopy.row.notSaved}</span></>}
                    </button>
                  )}
                </div>
                {isPinned ? (
                  <>
                    <span className="text-sm text-ink-muted">{copy.dialog.defaultMark}</span>
                    <button onClick={() => pin(version.song_id!, null)} className="text-sm underline text-ink-strong">{copy.dialog.clearDefault}</button>
                  </>
                ) : !pinnedRow && index === 0 ? (
                  <span className="text-sm text-ink-muted">{copy.dialog.firstMark}</span>
                ) : version.song_id ? (
                  <button onClick={() => pin(version.song_id!, version.song_id!)}
                    aria-label={copy.dialog.makeDefaultLabel.replace('{line}', line)}
                    className="text-sm underline text-ink-strong">{copy.dialog.makeDefault}</button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {failed && <p role="alert" className="text-sm text-danger">{copy.dialog.pinFailed}</p>}
      </div>
      <div className="p-4 border-t border-line">
        <button ref={closeRef} onClick={onClose} className="w-full py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium">{copy.dialog.close}</button>
      </div>
    </Modal>
  );
}
