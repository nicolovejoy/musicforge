// Task 9 (Drive storage slice 1): the "Import a chart" dialog (the menu bar's Import button).
// Renamed from "Add a chart" (#592): the old label read as "add the chart I am
// looking at", so testers opened it expecting the catalog chart on screen.
// Chrome comes from the shared Modal (#465), which wires useDialogChrome.
// Chart import Phase 2: the file input takes several files, and two or more go
// to the import list (App opens it). One file is read on the device and each
// field the person has not changed takes what was read, marked with where it
// came from (mergeGuess, shared with the import list). Add does not wait for
// the read. MusicXML import: the input takes .musicxml, .xml and .mxl too, and a
// MusicXML file always goes to the import list, which makes it a chord chart.
// A PDF with many songs: when the one read finds two or more songs in the file's
// outline (holdsManySongs), the file goes to the import list too. Add waits for
// that read, up to OUTLINE_WAIT_MS; an upload started after the wait and then
// failed hands a file found to hold many songs over (addChartLogic).
// One copy of a PDF (ruled 2026-12-22): the read's hash and title go through `uploadHold` against the PDFs held. The
// same bytes are refused in the alert line; a title or near match on the file's own title hands the file to the import
// list, which holds the remove flow. Add rechecks the title as typed (a held title is refused, a near match is not
// checked) and the bytes it reads itself; the store's DuplicateBytesError reads as the same sentence.
// A PDF of two or more pages with no songs in its outline offers "Mark the songs in this PDF": it hands the file to the
// import list with `markSongs`, which opens the contents editor on it once it is read.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import navCopy from '@/content/nav.json';
import copy from '@/content/pdfDetails.json';
import scoreCopy from '@/content/musicXmlImport.json';
import manySongsCopy from '@/content/manySongsPdf.json';
import { useStorage } from '@/contexts/StorageContext';
import { usePublisher } from '@/hooks/usePublisher';
import { importAcceptAttr, opensImportList } from '@/lib/musicXml/musicXmlImportLogic';
import { readAndGuess } from '@/services/importGuess';
import { readPdfFacts } from '@/services/pdfFacts';
import { PDF_UPLOAD_MAX_BYTES } from '@/storage/driveTypes';
import type { Instrument, SongSummary } from '@/types/catalog';
import { guessFromFileName } from '@/utils/importGuessLogic';
import { holdsManySongs } from '@/utils/pdfOutlineLogic';
import { uploadHold } from '@/utils/duplicateBookLogic';
import type { HeldBook } from '@/utils/removeBookLogic';
import {
  catalogTitleIndex,
  fileSizeLabel,
  heldChartsOfShelf,
  mergeGuess,
  pageKeyForWrittenFor,
  pagesLabel,
  type DraftField,
  type MarkedDraft,
} from '@/utils/importReviewLogic';
import { detailsFromDraft, writtenForDefault, type PdfDetailsDraft } from '@/utils/pdfDetailsLogic';
import { Modal } from './Modal';
import { PdfDetailsFields } from './PdfDetailsFields';
import {
  OUTLINE_WAIT_MS, addHoldLine, canAddFile, handOffNow, ownTitle, readAction, readHoldLine, uploadFailureLine, validatePdfFile,
  type FileReadState,
} from './addChartLogic';

const NO_BOOKS: readonly HeldBook[] = [];
const NO_SHELF: readonly SongSummary[] = [];

const DRAFT_FIELDS: readonly DraftField[] = ['title', 'composer', 'writtenFor', 'pageKey'];

/** A new file's starting fields: what the person changed stays; every other field is cleared of the last file's
 *  guesses, and the title takes the file name's, marked, unless the person typed one. A title typed and then emptied
 *  counts as not typed, so the read's title can land. */
function draftForFile(current: MarkedDraft, file: File, instrument: Instrument | null): MarkedDraft {
  const titleTyped = current.edited.includes('title') && current.draft.title !== '';
  const edited = titleTyped ? current.edited : current.edited.filter((field) => field !== 'title');
  const kept = (field: DraftField) => edited.includes(field);
  const nameTitle = titleTyped ? '' : guessFromFileName(file.name).title;
  const draft: PdfDetailsDraft = {
    title: titleTyped ? current.draft.title : nameTitle,
    composer: kept('composer') ? current.draft.composer : '',
    writtenFor: kept('writtenFor') ? current.draft.writtenFor : writtenForDefault(instrument),
    pageKey: kept('pageKey') ? current.draft.pageKey : '',
  };
  const marks: MarkedDraft['marks'] = nameTitle !== '' ? { title: { source: 'fileName' } } : {};
  return { draft, marks, edited };
}

/** A file dropped on the page, checked as a pick is: a file that is not a PDF, or is too large, is not taken. */
function checkInitialFile(initialFile: File | undefined): { file: File | null; error: string | null } {
  if (!initialFile) return { file: null, error: null };
  const v = validatePdfFile(initialFile, PDF_UPLOAD_MAX_BYTES);
  return v.ok ? { file: initialFile, error: null } : { file: null, error: v.reason };
}

export function AddChartDialog({ onClose, onAdded, instrument, takenChartIds, hostedRows, shelf = NO_SHELF, heldBooks = NO_BOOKS, initialFile, onPickedMany }: {
  onClose: () => void;
  onAdded: () => void;
  instrument: Instrument | null;
  takenChartIds: ReadonlySet<string>;
  /** The catalog's rows: a read title that matches one takes its composer. */
  hostedRows: readonly SongSummary[];
  /** The person's shelf (App's catalog): its PDFs held as charts, for the same-bytes test. */
  shelf?: readonly SongSummary[];
  /** The PDFs with many songs the person holds (App, heldBooksOfShelf): the same bytes are refused, and a title or near
   *  match hands the file to the import list. */
  heldBooks?: readonly HeldBook[];
  /** A file dropped on the page: the dialog starts with it, as if picked. */
  initialFile?: File;
  /** Two or more files picked, any MusicXML file, one PDF whose outline holds many songs, or one that is titled like a
   *  held PDF: App closes this dialog
   *  and opens the import list with them. `markSongs`: the person asked to mark the songs of the one PDF by hand, so
   *  the list opens the contents editor on it. */
  onPickedMany: (files: File[], opts?: { markSongs?: boolean }) => void;
}) {
  const { mutate } = useStorage();
  const { publisher, loading: publisherLoading } = usePublisher();
  const fileId = useId(); const headingId = useId();
  const [file, setFile] = useState<File | null>(() => checkInitialFile(initialFile).file);
  const [marked, setMarked] = useState<MarkedDraft>(() => {
    const blank: MarkedDraft = {
      draft: { title: '', composer: '', writtenFor: writtenForDefault(instrument), pageKey: '' },
      marks: {},
      edited: [],
    };
    const start = checkInitialFile(initialFile).file;
    return start ? draftForFile(blank, start, instrument) : blank;
  });
  const [read, setRead] = useState<{ file: File; pages: number | null; manySongs: boolean } | null>(null);
  const [error, setError] = useState<string | null>(() => checkInitialFile(initialFile).error);
  const [busy, setBusy] = useState(false);
  const draft = marked.draft;
  // The file the read refused (the same bytes as a held PDF): Add stays off for it.
  const [refusedFile, setRefusedFile] = useState<File | null>(null);

  // The catalog index of the moment the file is read: a catalog reload does not read the file again.
  const catalog = useMemo(() => catalogTitleIndex(hostedRows), [hostedRows]);
  const catalogRef = useRef(catalog);
  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);

  // The held PDFs at the moment the file is read, like the catalog index: a shelf reload does not read the file again.
  const held = useMemo(() => heldChartsOfShelf(shelf), [shelf]);
  const heldRef = useRef({ held, heldBooks });
  useEffect(() => {
    heldRef.current = { held, heldBooks };
  }, [held, heldBooks]);

  // The read's hand-off to the import list goes through refs, so a new callback or an upload in flight never re-reads.
  const onPickedManyRef = useRef(onPickedMany);
  useEffect(() => {
    onPickedManyRef.current = onPickedMany;
  }, [onPickedMany]);
  const busyRef = useRef(false);
  // The file whose read found many songs while an upload ran: a failed upload hands it over.
  const manySongsFileRef = useRef<File | null>(null);
  // The file whose read settled (resolved or failed), and the file whose wait ran out: Add waits for one of them.
  const [settledFile, setSettledFile] = useState<File | null>(null);
  const [waitedFile, setWaitedFile] = useState<File | null>(null);

  // Read the dialog's file; a read that lands after another file was picked is dropped. A PDF whose outline holds many
  // songs goes to the import list (its own reader makes the songs' rows).
  useEffect(() => {
    if (!file) return;
    let current = true;
    readAndGuess(file, { catalog: catalogRef.current }).then(
      (result) => {
        if (!current) return;
        setSettledFile(file);
        const manySongs = holdsManySongs(result.outline, result.pages);
        const hold = uploadHold(
          { title: ownTitle(result.guess.title?.value, file.name), sha256: result.sha256 },
          heldRef.current.held, heldRef.current.heldBooks,
        );
        const action = readAction({ hold, manySongs, busy: busyRef.current });
        if (action === 'handOff') {
          onPickedManyRef.current([file]);
          return;
        }
        if (manySongs) manySongsFileRef.current = file;
        setMarked((m) => ({ ...m, ...mergeGuess(m, result.guess) }));
        setRead({ file, pages: result.pages, manySongs });
        if (action === 'refuse') { setRefusedFile(file); setError(readHoldLine(hold)); }
      },
      // An unreadable file keeps what its name gave; nothing is reported (no file names leave the device).
      () => { if (current) setSettledFile(file); },
    );
    const wait = setTimeout(() => setWaitedFile(file), OUTLINE_WAIT_MS);
    return () => { current = false; clearTimeout(wait); };
  }, [file]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (opensImportList(files)) { onPickedMany(files); return; }
    const f = files[0] ?? null;
    setError(null);
    if (!f) { setFile(null); return; }
    const v = validatePdfFile(f, PDF_UPLOAD_MAX_BYTES);
    if (!v.ok) { setFile(null); setError(v.reason); return; }
    setFile(f);
    setMarked((m) => draftForFile(m, f, instrument));
  };

  /** A change to a field drops its mark and keeps it from later guesses. A key derived from a concert key follows a
   *  changed Written for, keeping its mark (pageKeyForWrittenFor). */
  const onDraftChange = (next: PdfDetailsDraft) => {
    setMarked((m) => {
      const changed = DRAFT_FIELDS.filter((field) => next[field] !== m.draft[field]);
      if (changed.length === 0) return { ...m, draft: next };
      const draft = changed.includes('writtenFor') && !changed.includes('pageKey')
        ? { ...next, pageKey: pageKeyForWrittenFor(m, next.writtenFor) }
        : next;
      const marks = { ...m.marks };
      for (const field of changed) delete marks[field];
      const edited = [...m.edited, ...changed.filter((field) => !m.edited.includes(field))];
      return { draft, marks, edited };
    });
  };

  const facts = file && read?.file === file
    ? [pagesLabel(read.pages), fileSizeLabel(file.size)].filter((part) => part !== '').join(', ')
    : null;

  // Songs can be marked by hand in a PDF of two or more pages whose outline gave none, unless the file was refused for its
  // bytes: the import list would refuse it again.
  const canMark =
    !!file && read?.file === file && !read.manySongs && read.pages !== null && read.pages >= 2 && refusedFile !== file;

  const readState: FileReadState = !file || settledFile === file ? 'settled' : waitedFile === file ? 'waited' : 'pending';
  const canAdd = canAddFile({ hasFile: !!file, title: draft.title, busy, read: readState, refused: !!file && refusedFile === file });

  const add = async () => {
    if (!file) return;
    busyRef.current = true;
    setBusy(true); setError(null);
    let failed = false;
    try {
      const details = detailsFromDraft(draft);
      const { sha256, pages } = await readPdfFacts(file);
      const refusal = addHoldLine(uploadHold({ title: details.title, sha256 }, held, heldBooks));
      if (refusal) { setError(refusal); return; }
      const input = {
        ...(details.composer ? { composer: details.composer } : {}),
        ...(details.key ? { key: details.key } : {}),
        writtenFor: details.writtenFor,
        ...(sha256 !== null ? { sha256 } : {}),
        ...(pages !== null ? { pages } : {}),
        ...(publisher && !publisherLoading ? { publisherSlug: publisher.slug } : {}),
        takenChartIds,
      };
      await mutate((s) => s.uploadPdf(details.title, file, input));
      onAdded(); onClose();
    } catch (e) {
      failed = true;
      setError(uploadFailureLine(e, draft.title));
    } finally {
      busyRef.current = false; setBusy(false);
      if (failed && handOffNow({ manySongs: manySongsFileRef.current === file, busy: false })) onPickedManyRef.current([file]);
    }
  };

  return (
    <Modal onClose={onClose} titleId={headingId}
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl">
      <div className="p-4 border-b border-line"><h3 id={headingId} className="text-lg font-bold text-ink-strong">{navCopy.upload.dialogTitle}</h3></div>
      <div className="p-4 space-y-3">
        <p className="text-sm text-ink-muted">{navCopy.upload.dialogBody}</p>
        <label htmlFor={fileId} className="block text-sm text-ink-muted">PDF file</label>
        <input id={fileId} type="file" accept={importAcceptAttr(navigator.userAgent, navigator.maxTouchPoints)} multiple onChange={onFile} className="block w-full text-ink-strong" />
        {file && facts !== null && (
          <p className="text-xs text-ink-muted break-words">
            {copy.import.fileFacts.replace('{file}', file.name).replace('{facts}', facts)}
          </p>
        )}
        {canMark && (
          <button type="button" disabled={busy} onClick={() => onPickedMany([file], { markSongs: true })}
            className="min-h-11 px-4 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium disabled:opacity-50">
            {manySongsCopy.markSongs}
          </button>
        )}
        <p className="text-xs text-ink-muted">{copy.import.pickHint}</p>
        <p className="text-xs text-ink-muted">{scoreCopy.pickHint}</p>
        <PdfDetailsFields value={draft} onChange={onDraftChange} disabled={busy} marks={marked.marks} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
      {file && readState === 'pending' && (
        <p role="status" className="px-4 text-xs text-ink-muted">{copy.import.reading}</p>
      )}
      <div className="p-4 border-t border-line flex gap-2">
        <button onClick={onClose} className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium">Cancel</button>
        <button onClick={add} disabled={!canAdd} className="flex-1 py-2 bg-accent-tint text-ink-strong border-2 border-line rounded-none font-medium disabled:opacity-50">{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </Modal>
  );
}
