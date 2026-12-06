// Chart import Phase 1: the details of an uploaded PDF, edited from the PDF
// viewer's ⋯ menu. The same fields as the upload dialog (PdfDetailsFields),
// seeded from the row; Save writes them to the PDF's Drive file, or, for one
// song of a PDF with many songs, to that song's entry in the contents file
// (never the PDF). Chrome comes from the shared Modal, as AddChartDialog's does.
import { useId, useState } from 'react';
import copy from '@/content/pdfDetails.json';
import manySongsCopy from '@/content/manySongsPdf.json';
import { useStorage } from '@/contexts/StorageContext';
import { isCollectionEntry, type SongSummary } from '@/types/catalog';
import { pageRangeOfSongId } from '@/types/chartRef';
import { detailsFromDraft, draftFromRow, type PdfDetailsDraft, type SavedPdfDetails } from '@/utils/pdfDetailsLogic';
import { Modal } from './Modal';
import { PdfDetailsFields } from './PdfDetailsFields';

export function EditPdfDetailsDialog({ chart, onClose, onSaved }: {
  /** An uploaded PDF row (`isUploadedPdfSong`), or one song of a PDF with many songs (`isCollectionEntry`, with `collection_entry_id`). */
  chart: SongSummary;
  onClose: () => void;
  /** `details` is what was written, for App to seed a reopen before the shelf re-lists. */
  onSaved: (saved: { songID: string; title: string; key: string; details: SavedPdfDetails }) => void;
}) {
  const { mutate } = useStorage();
  const headingId = useId();
  const [draft, setDraft] = useState<PdfDetailsDraft>(() => draftFromRow(chart));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Neither store refuses a blank title, so this is the only guard.
  const canSave = draft.title.trim().length > 0 && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy(true); setError(null);
    const details = detailsFromDraft(draft);
    try {
      if (isCollectionEntry(chart)) {
        // The entry id is on every entry row (collectionEntryToSummary); without it, refuse rather than retitle the whole PDF.
        if (!chart.collection_entry_id) throw new Error('no entry id');
        const { collection_id, collection_entry_id } = chart;
        await mutate((s) => s.updateCollectionEntry(collection_id!, collection_entry_id, details));
      } else {
        // A page-range song id is one song of a PDF with many songs: never retitle the whole file for it.
        if (pageRangeOfSongId(chart.song_id)) throw new Error('a song of a PDF with many songs, with no entry');
        await mutate((s) => s.updatePdfDetails(chart.pdf_file_id!, details));
      }
    } catch (e) {
      // A title clash is always the same labels (findPdfClash), so a DuplicateTitleError always names them.
      // A DuplicateEntryError: another song on this song's pages already reads as this title.
      const err = e as { name?: string; title?: string };
      const named = err.title ?? details.title;
      setError(err.name === 'DuplicateTitleError'
        ? copy.import.duplicateSameLabels.replace('{title}', named)
        : err.name === 'DuplicateEntryError'
          ? manySongsCopy.editSameSong.replace('{title}', named)
          : copy.edit.failed);
      setBusy(false);
      return;
    }
    onSaved({ songID: chart.song_id!, title: details.title, key: details.key ?? '', details });
    onClose();
  };

  return (
    <Modal onClose={onClose} titleId={headingId}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl">
      <div className="p-4 border-b border-line"><h3 id={headingId} className="text-lg font-bold text-ink-strong">{copy.edit.heading}</h3></div>
      <div className="p-4 space-y-3">
        <PdfDetailsFields value={draft} onChange={setDraft} disabled={busy} />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
      <div className="p-4 border-t border-line flex gap-2">
        <button onClick={onClose} className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium">{copy.edit.cancel}</button>
        <button onClick={save} disabled={!canSave} className="flex-1 py-2 bg-accent-tint text-ink-strong border-2 border-line rounded-none font-medium disabled:opacity-50">{busy ? copy.edit.saving : copy.edit.save}</button>
      </div>
    </Modal>
  );
}
