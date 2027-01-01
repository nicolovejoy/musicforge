import { useState, useRef, useEffect, useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { PiPlusBold, PiArrowLeftBold, PiPencilSimpleFill, PiCopyBold, PiCheckBold, PiEyeFill, PiBookOpenFill, PiPlayFill, PiPauseFill, PiClockFill, PiArrowCounterClockwiseBold, PiXBold, PiCaretDownBold, PiCaretRightBold, PiMagnifyingGlassPlusBold, PiMagnifyingGlassMinusBold } from 'react-icons/pi';
import { useSongwriter } from '@/contexts/SongwriterContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useStorage } from '@/contexts/StorageContext';
import { DuplicateTitleError } from '@/storage/chartStore';
import { saveButtonLabel, existingChartIdForDraft, saveWhereLine, showSaveControls, needsPublishConfirm, saveConfirmation, openChartLabel, savedBadgeLabel, canUnpublishRow } from './songwriterSaveLogic';
import copy from '@/content/songforge.json';
import { parseChart, transposeContent, validateChartChords } from '@/lib/chartParser';
import { ChartPreview, KeyPicker, TEXT_SCALE_DEFAULT, TEXT_SCALE_MIN, TEXT_SCALE_MAX, SPACING_DEFAULT } from './chartRendering';
import { api } from '@/services/api';
import { updateDraftCatalogStatus, updateDraftDisplayKey, createDraftVersion, subscribeToDraftVersions, restoreDraftVersion } from '@/services/songwriterFirestoreService';
import { upsertMyCompositions } from '@/services/setlistFirestoreService';
import { resolveActiveGroupId } from '@/services/bandOwnershipLogic';
import { useAuth } from '@/contexts/AuthContext';
import { useMetronome, MetronomeOverlay, MetronomeFloatingControl } from './Metronome';
import { BeatPulseOverlay } from './BeatPulseOverlay';
import { BeatIndicatorDots } from './BeatIndicatorDots';
import type { SongwriterDraft, ParsedChart, DraftVersion } from '@/types/songwriter';
import { formatRelativeDate, firstBarPreview } from './songwriterHelpers';
import { DraftDeleteButton } from './DraftDeleteButton';
import { DRIVE_TRASH_LINK_LABEL, deletedNotice, deletePlan, isGoneFromCatalog } from './draftDeleteCopyLogic';
import { DraftCreationBlocked } from '@/storage/draftDestination';
import { EDITOR_ENTRY_STATE, editorHistoryStep, hasEditorEntry, needsLeavePrompt } from './songwriterEditorHistoryLogic';
import { DRAFT_SAVE_COPY, backStaysInEditor, draftSaveFailureKind, draftSaveFailureNotice, createLazyDraftWriter, draftTouched, isUnsavedDraft, saveStatusDisplay, statusAfterEdit, statusAfterWrite, unsavedDraft, type LazyDraftWriter, type SaveStatus } from './lazyDraftLogic';
import { canMoveToDrive } from '@/storage/driveReconnectLogic';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import { useConfirmDelete } from './useConfirmDelete';
import { useCopyFeedback } from '@/hooks/useCopyFeedback';
import { ConfirmDialog } from './ConfirmDialog';
import { cursorPositionToLineNumber, sourceLineToChartLine } from './scrollSyncLogic';
import { sameKey } from '@/utils/keyMode';
import { hasTitleLine, titleFieldValue, writeTitle } from './songforgeTitleLogic';
import { SONGFORGE_TITLE_COPY } from './songforgeTitleCopy';

function makeTemplate(authorName?: string) {
  const authorLine = authorName ? `Author: ${authorName}\n` : 'Author:\n';
  return `Title:
${authorLine}Key: C
Tempo: 120
Time: 4/4

[1]
| C | Am | F | G |
Verse lyrics here

[2]
| F | G | C | % |
Chorus lyrics here

[1]
[1]
;
[2]
[1]
`;
}

const SAVE_DEBOUNCE_MS = 5000;
const VERSION_THROTTLE_MS = 60_000;

// --- Draft List ---

function DraftCard({
  draft,
  onSelect,
  onDelete,
  onUnpublish,
  onMoveToDrive,
  movingToDrive,
  armed,
  onArm,
  onViewSong,
}: {
  draft: SongwriterDraft;
  onSelect: (draft: SongwriterDraft) => void;
  onDelete: (id: string) => void;
  onUnpublish?: (title: string) => void;
  /** #481: present only when this draft can move to Drive (driveReconnectLogic.canMoveToDrive). */
  onMoveToDrive?: (id: string) => void;
  /** #484 smoke: true while this draft's move is in flight — button disables and reads "Moving…". */
  movingToDrive?: boolean;
  armed: boolean;
  onArm: () => void;
  onViewSong?: (title: string) => void;
}) {
  return (
    <div
      className="flex items-center gap-3 p-3 bg-surface hover:bg-surface-raised border border-line rounded-none cursor-pointer transition-colors"
      onClick={() => onSelect(draft)}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="font-medium text-ink-strong truncate">{draft.title || 'Untitled'}</span>
          {draft.source === 'drive' && (
            <span
              // Google's gradient stays; its label is the appearance-invariant
              // studio ink (`text-deep`): white measured 1.70:1 on the yellow
              // stop, this clears AA on all three (readability sweep, 2026-10-29).
              className="text-xs font-semibold text-deep px-1.5 py-0.5 rounded-sm flex-shrink-0"
              style={{ background: 'linear-gradient(135deg, #4285F4, #34A853, #FBBC04)' }}
            >
              Drive
            </span>
          )}
          {draft.key && (
            <span className="text-xs px-1.5 py-0.5 bg-accent-tint text-accent-ink rounded-sm flex-shrink-0">
              {draft.key}
            </span>
          )}
          {draft.tempo && (
            <span className="text-xs px-1.5 py-0.5 bg-surface-raised text-ink-muted rounded-sm flex-shrink-0">
              {draft.tempo} bpm
            </span>
          )}
          {draft.catalogStatus === 'saved' && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (onViewSong && draft.title) onViewSong(draft.title);
                }}
                className={`text-xs px-1.5 py-0.5 bg-live-tint text-accent-ink rounded-sm flex-shrink-0 ${onViewSong && draft.title ? 'hover:ring-1 hover:ring-live cursor-pointer' : ''}`}
              >
                {savedBadgeLabel(draft.source)}
              </button>
              {onUnpublish && canUnpublishRow(draft) && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onUnpublish(draft.catalogTitle!);
                  }}
                  className="text-xs px-1.5 py-0.5 text-ink-faint hover:text-danger hover:bg-danger-tint rounded-sm flex-shrink-0 transition-colors"
                  title="Remove from catalog"
                >
                  <PiXBold className="text-xs" />
                </button>
              )}
            </>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-ink-dim">
          <span>edited {formatRelativeDate(draft.updatedAt)}</span>
          <span>·</span>
          <span>created {formatRelativeDate(draft.createdAt)}</span>
          {firstBarPreview(draft.content) && (
            <>
              <span>·</span>
              <span className="font-mono truncate">{firstBarPreview(draft.content)}</span>
            </>
          )}
        </div>
      </div>
      {onMoveToDrive && (
        <button
          type="button"
          disabled={movingToDrive}
          onClick={(e) => { e.stopPropagation(); if (!movingToDrive) onMoveToDrive(draft.id); }}
          className="text-xs px-2 py-1 border border-line text-ink-muted hover:text-ink-strong hover:bg-surface-raised rounded-none flex-shrink-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {movingToDrive ? 'Moving…' : 'Move to Drive'}
        </button>
      )}
      <DraftDeleteButton
        armed={armed}
        source={draft.source}
        onArm={onArm}
        onDelete={() => onDelete(draft.id)}
      />
    </div>
  );
}

const COPY_DRAFT_KEY = 'draft-text';

interface DraftNotice { text: string; href?: string; onReconnect?: () => void; offerCopy?: boolean }

function DraftList({
  drafts,
  onSelect,
  onCreate,
  onDelete,
  onUnpublish,
  onMoveToDrive,
  movingDraftIds,
  storageStatus,
  onViewSong,
  notice,
  onDismissNotice,
}: {
  drafts: SongwriterDraft[];
  onSelect: (draft: SongwriterDraft) => void;
  onCreate: () => void;
  onDelete: (id: string) => void;
  onUnpublish?: (title: string) => void;
  /** #481: move a Firestore draft into Drive; offered per card via canMoveToDrive. */
  onMoveToDrive: (id: string) => void;
  /** #484 smoke: ids whose move is currently in flight. */
  movingDraftIds: Set<string>;
  storageStatus: ConnectionStatus;
  onViewSong?: (title: string) => void;
  notice: DraftNotice | null;
  onDismissNotice: () => void;
}) {
  // #449: one armed id for the whole list, three-second window.
  const { armedId, arm, disarm } = useConfirmDelete();
  const [inProgressOpen, setInProgressOpen] = useState(true);
  const [publishedOpen, setPublishedOpen] = useState(true);

  const inProgress = drafts.filter((d) => d.catalogStatus !== 'saved');
  const published = drafts.filter((d) => d.catalogStatus === 'saved');

  const noticeBanner = notice && (
    <div role="status" className="mb-4 flex items-center gap-3 border border-line bg-surface-raised px-3 py-2 text-sm text-ink">
      <span className="flex-1">{notice.text}</span>
      {notice.onReconnect && (
        <button type="button" onClick={notice.onReconnect} className="text-accent hover:underline whitespace-nowrap">
          Reconnect Google Drive
        </button>
      )}
      {notice.href && (
        <a href={notice.href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline whitespace-nowrap">
          {DRIVE_TRASH_LINK_LABEL}
        </a>
      )}
      <button type="button" onClick={onDismissNotice} aria-label="Dismiss" className="text-ink-faint hover:text-ink px-1">×</button>
    </div>
  );

  if (drafts.length === 0) {
    return (
      <div className="text-center py-20 text-ink-muted">
        {noticeBanner}
        <PiPencilSimpleFill className="mx-auto text-4xl mb-4 opacity-50" />
        <p className="text-xl">No drafts yet</p>
        <p className="text-sm mt-2 mb-6">Start writing your first chord chart</p>
        <button
          onClick={onCreate}
          className="inline-flex items-center gap-2 px-4 py-2 bg-accent-strong hover:bg-accent-press text-on-accent rounded-none transition-colors"
        >
          <PiPlusBold /> New Draft
        </button>
      </div>
    );
  }

  return (
    // No bottom padding of its own: <main> keeps the room under the list for the feedback button
    // (feedbackLauncherClearanceClass).
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl font-bold text-ink-hover">Song Forge</h2>
        <button
          onClick={onCreate}
          className="flex items-center gap-2 px-3 py-1.5 text-sm text-accent hover:text-accent-press hover:bg-accent-tint rounded-none border border-forge-500/30 transition-colors"
        >
          <PiPlusBold className="text-sm" /> New Draft
        </button>
      </div>
      {noticeBanner}

      {/* Published Compositions — shown first, with prominence */}
      {published.length > 0 && (
        <>
          <button
            onClick={() => setPublishedOpen((o) => !o)}
            className="flex items-center gap-2 w-full text-left mb-2 text-sm text-accent hover:text-accent-press transition-colors"
          >
            {publishedOpen ? <PiCaretDownBold /> : <PiCaretRightBold />}
            <span className="font-semibold uppercase tracking-wide">Published Compositions</span>
            <span className="text-xs">({published.length})</span>
          </button>
          {publishedOpen && (
            <div className="space-y-2 mb-6">
              {published.map((draft) => (
                <DraftCard
                  key={draft.id}
                  draft={draft}
                  onSelect={onSelect}
                  onDelete={(id) => { disarm(); onDelete(id); }}
                  onUnpublish={onUnpublish}
                  armed={armedId === draft.id}
                  onArm={() => arm(draft.id)}
                  onViewSong={onViewSong}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* In Progress */}
      <button
        onClick={() => setInProgressOpen((o) => !o)}
        className="flex items-center gap-2 w-full text-left mb-2 text-sm text-ink-muted hover:text-ink-hover transition-colors"
      >
        {inProgressOpen ? <PiCaretDownBold /> : <PiCaretRightBold />}
        <span className="font-semibold uppercase tracking-wide">Drafts</span>
        <span className="text-xs text-ink-faint">({inProgress.length})</span>
      </button>
      {inProgressOpen && (
        <div className="space-y-2">
          {inProgress.length === 0 ? (
            <p className="text-xs text-ink-faint pl-6 py-2">No drafts in progress</p>
          ) : (
            inProgress.map((draft) => (
              <DraftCard
                key={draft.id}
                draft={draft}
                onSelect={onSelect}
                onDelete={(id) => { disarm(); onDelete(id); }}
                onMoveToDrive={canMoveToDrive(draft, storageStatus) ? onMoveToDrive : undefined}
                movingToDrive={movingDraftIds.has(draft.id)}
                armed={armedId === draft.id}
                onArm={() => arm(draft.id)}
                onViewSong={onViewSong}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

// --- Chart Header (title + key picker + metadata badges) ---

function ChartHeader({
  chart,
  viewKey,
  onKeyChange,
  onRewrite,
  onMetronomeToggle,
  isMetronomePlaying,
}: {
  chart: ParsedChart;
  viewKey: string;
  onKeyChange: (k: string) => void;
  onRewrite?: (fromKey: string, toKey: string) => void;
  onMetronomeToggle?: () => void;
  isMetronomePlaying?: boolean;
}) {
  const fromKey = chart.key || 'C';
  const shouldTranspose = !sameKey(viewKey, fromKey) && !!chart.key;
  const displayKey = shouldTranspose ? viewKey : chart.key;

  return (
    <div className="flex items-center gap-3 flex-wrap mb-3">
      {chart.title && (
        <span className="text-sm font-semibold text-ink-strong">{chart.title}</span>
      )}
      {displayKey && (
        <span className={`text-xs px-2 py-0.5 rounded-sm ${shouldTranspose ? 'bg-accent-tint text-accent-press' : 'bg-accent-tint text-accent-ink'}`}>
          {displayKey}
          {shouldTranspose && <span className="ml-1 opacity-60">(was {chart.key})</span>}
        </span>
      )}
      {shouldTranspose && onRewrite && (
        <button
          onClick={() => onRewrite(fromKey, viewKey)}
          className="text-xs px-2 py-0.5 bg-accent-tint text-accent-ink hover:bg-accent-tint hover:text-accent-press rounded-sm transition-colors"
        >
          Rewrite in {viewKey}
        </button>
      )}
      {chart.tempo !== null && (
        <span className="text-xs px-2 py-0.5 bg-surface-raised text-ink-muted rounded-sm inline-flex items-center gap-1.5">
          {chart.tempo} bpm
          {onMetronomeToggle && (
            <button
              onClick={(e) => { e.stopPropagation(); onMetronomeToggle(); }}
              className={`inline-flex items-center justify-center w-5 h-5 rounded-full transition-colors ${
                isMetronomePlaying
                  ? 'bg-[rgb(140,140,140)] text-on-accent'
                  : 'bg-[rgb(51,179,77)] text-on-accent'
              }`}
              title={isMetronomePlaying ? 'Stop metronome' : 'Start metronome'}
            >
              {isMetronomePlaying ? <PiPauseFill size={10} /> : <PiPlayFill size={10} />}
            </button>
          )}
        </span>
      )}
      {chart.timeSignature && (
        <span className="text-xs px-2 py-0.5 bg-surface-raised text-ink-muted rounded-sm">{chart.timeSignature}</span>
      )}
      <KeyPicker viewKey={viewKey} defaultKey={chart.key} onChange={onKeyChange} />
    </div>
  );
}

// --- Editor ---

function DraftEditor({
  draft,
  onBack,
  backRef,
  onPersisted,
  onViewSong,
}: {
  /** #727: an in-memory draft (lazyDraftLogic.unsavedDraft, no id) until its
   *  first write; the parent swaps in the stored draft once it exists. */
  draft: SongwriterDraft;
  onBack: () => void;
  /** The parent's handle on this editor's Back: browser Back calls it, and it
   *  resolves true when the editor closed, false when it stayed. */
  backRef?: React.MutableRefObject<(() => Promise<boolean>) | null>;
  /** #727: the first write created the draft's file; `id` is its id and
   *  `source` where it lives. */
  onPersisted?: (id: string, source: SongwriterDraft['source']) => void;
  onViewSong?: (title: string) => void;
}) {
  const { updateContent, createDraft, sourceOf } = useSongwriter();
  const { user, needsEmailConfirmation } = useAuth();
  const { profile } = useUserProfile();
  const storage = useStorage();
  const [content, setContent] = useState(draft.content);
  // An unsaved draft has nothing to report as saved yet.
  const [saveStatus, setSaveStatus] = useState<SaveStatus>(isUnsavedDraft(draft) ? 'none' : 'saved');
  const [catalogSaving, setCatalogSaving] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  // Set only by a save that succeeded; cleared by the next attempt and by any error. Lives in the editor, so closing it clears it.
  const [saveConfirmationText, setSaveConfirmationText] = useState<string | null>(null);
  // The first publish to the catalog asks before it saves (needsPublishConfirm).
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  // #727: the first write of an unsaved draft can be refused (DraftCreationBlocked).
  const [saveNotice, setSaveNotice] = useState<DraftNotice | null>(null);
  const { copiedKey, copy: copyDraftText } = useCopyFeedback();
  const lastWrittenRef = useRef(draft.content);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The first write of a new draft goes out at once, once; if it fails, the
  // retries ride the autosave delay like any other edit.
  const firstWriteTriedRef = useRef(false);
  const contentRef = useRef(content);
  const draftIdRef = useRef(draft.id);

  // #727: one writer per editor. It creates the file on the first write of an
  // unsaved draft and updates after; the context functions are read through
  // refs because their identity changes every render.
  const createDraftRef = useRef(createDraft);
  const updateContentRef = useRef(updateContent);
  useEffect(() => { createDraftRef.current = createDraft; }, [createDraft]);
  useEffect(() => { updateContentRef.current = updateContent; }, [updateContent]);
  // Closing or reloading the tab with text not yet written raises the browser's own prompt.
  const leavePrompt = needsLeavePrompt(saveStatus);
  useEffect(() => {
    if (!leavePrompt) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [leavePrompt]);
  // Built on first use, never in render (the writer and the ops close over refs).
  const initialDraftIdRef = useRef<string | null>(isUnsavedDraft(draft) ? null : draft.id);
  const writerRef = useRef<LazyDraftWriter | null>(null);
  const getWriter = useCallback((): LazyDraftWriter => {
    writerRef.current ??= createLazyDraftWriter({
      create: (text) => createDraftRef.current(text),
      update: (id, text) => updateContentRef.current(id, text),
    }, initialDraftIdRef.current);
    return writerRef.current;
  }, []);

  // Preview display controls
  const [textScale, setTextScale] = useState(TEXT_SCALE_DEFAULT);
  const [previewSpacing, setPreviewSpacing] = useState(SPACING_DEFAULT);

  // Metronome
  const metronome = useMetronome();
  const [showMetronomeOverlay, setShowMetronomeOverlay] = useState(false);

  // Version history
  const lastVersionTimeRef = useRef(0);
  const [versions, setVersions] = useState<DraftVersion[]>([]);
  const [showVersions, setShowVersions] = useState(false);

  // Version history is a Firestore-draft feature (`songwriterFirestoreService`
  // subcollection): a Drive draft has no such doc, so a Drive file id here
  // would permission-deny.
  // #727: an unsaved draft has no doc to subscribe to either.
  useEffect(() => {
    if (draft.source !== 'firestore' || isUnsavedDraft(draft)) {
      setVersions([]); // reset when switching to a Drive draft, which has no version subscription
      return;
    }
    return subscribeToDraftVersions(draft.id, setVersions);
  }, [draft.id, draft.source]); // eslint-disable-line react-hooks/exhaustive-deps -- isUnsavedDraft reads draft.id only

  const handleRestore = useCallback((version: DraftVersion) => {
    setContent(version.content);
    setSaveStatus('none');
    setShowVersions(false);
    if (draft.source === 'firestore' && !isUnsavedDraft(draft)) {
      restoreDraftVersion(draft.id, version).catch(console.error);
    }
    // Reset version throttle so restored state gets a new version on next save
    lastVersionTimeRef.current = 0;
  }, [draft.id, draft.source]); // eslint-disable-line react-hooks/exhaustive-deps -- isUnsavedDraft reads draft.id only

  // Keep refs current (must be in effect per React compiler rules). #727: a
  // draft that was just created keeps the id and source the write gave it
  // until the parent passes the stored draft; the in-memory one has neither.
  useEffect(() => { contentRef.current = content; }, [content]);
  useEffect(() => { if (!isUnsavedDraft(draft)) draftIdRef.current = draft.id; }, [draft.id]); // eslint-disable-line react-hooks/exhaustive-deps -- isUnsavedDraft reads draft.id only
  const draftSourceRef = useRef(draft.source);
  useEffect(() => { if (!isUnsavedDraft(draft)) draftSourceRef.current = draft.source; }, [draft.id, draft.source]); // eslint-disable-line react-hooks/exhaustive-deps -- isUnsavedDraft reads draft.id only

  // #727: every save goes through the writer. The first write of an unsaved
  // draft creates its file; the editor then knows the id and source before
  // the drafts list does, and tells the parent.
  // The draft has an edit worth writing: a title entry or any content change.
  const touched = useCallback(() => draftTouched(contentRef.current, lastWrittenRef.current), []);

  const persist = useCallback(async (text: string) => {
    const wasUnsaved = !getWriter().persisted;
    const id = await getWriter().write(text);
    if (wasUnsaved) {
      draftIdRef.current = id;
      const source = sourceOf(id);
      draftSourceRef.current = source;
      onPersisted?.(id, source);
    }
  }, [onPersisted, sourceOf, getWriter]);

  const reconnectDrive = useCallback(() => {
    void storage.connect().catch(() => setSaveNotice({ text: DRAFT_SAVE_COPY.reconnectFailed }));
  }, [storage]);

  // The notice for a failed save that keeps the person in the editor. A
  // network failure can be tried again; an ended Drive session or a file
  // that is gone cannot, so those say so and offer a way on.
  const showSaveFailure = useCallback((err: unknown) => {
    const notice = draftSaveFailureNotice(draftSaveFailureKind(err, {
      driveDraft: draftSourceRef.current === 'drive',
      driveConnected: storage.status === 'connected',
    }));
    setSaveNotice({ text: notice.text, onReconnect: notice.reconnect ? reconnectDrive : undefined, offerCopy: notice.copy });
  }, [storage.status, reconnectDrive]);

  const reportSaveFailure = useCallback((err: unknown) => {
    console.error('Failed to save draft:', err);
    setSaveStatus('unsaved');
    if (err instanceof DraftCreationBlocked) {
      // The first write was refused: the draft stays in memory, nothing was
      // created. Same message and recovery the New Draft tap used to show.
      setSaveNotice({
        text: err.message,
        onReconnect: err.reason === 'drive-unavailable'
          ? reconnectDrive
          : undefined,
      });
      return;
    }
    // Any other failure of the first write (network, Drive or Firestore
    // error): nothing exists yet and Back will stay in the editor, so the
    // user must hear why. A later save failing stays quiet here: the file
    // exists and the next autosave retries. Back is the exception, and
    // handleBack raises its own notice.
    if (!getWriter().persisted) showSaveFailure(err);
  }, [reconnectDrive, getWriter, showSaveFailure]);

  // Resolves to the failure when the write failed, so a caller that is about
  // to leave the editor can stay instead and say why. A skipped or successful
  // write resolves null.
  const flushSave = useCallback(async (): Promise<{ error: unknown } | null> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    // Skip save if content hasn't changed (avoids bumping updatedAt). For an
    // unsaved draft this is the discard: no file, no Drafts row (#727).
    if (!touched()) {
      if (getWriter().persisted) setSaveStatus('saved');
      return null;
    }
    setSaveStatus('saving');
    try {
      const written = contentRef.current;
      await persist(written);
      lastWrittenRef.current = written;
      setSaveStatus(statusAfterWrite(written, contentRef.current));
      setSaveNotice(null);
      return null;
    } catch (err) {
      reportSaveFailure(err);
      return { error: err };
    }
  }, [persist, reportSaveFailure, getWriter, touched]);

  // Back must not leave the editor with the user's text unwritten — stay,
  // with the notice. That covers an unsaved draft whose first write was
  // refused (#727) and a draft saved before whose save on Back failed.
  // A second Back (Escape, the button, browser Back) during a save shares the
  // first one's outcome, so the editor closes once.
  const backInFlightRef = useRef<Promise<boolean> | null>(null);
  const handleBack = useCallback((): Promise<boolean> => {
    if (backInFlightRef.current) return backInFlightRef.current;
    const run = (async () => {
      const failure = await flushSave();
      const persisted = getWriter().persisted;
      if (backStaysInEditor({ flushFailed: failure !== null, persisted, touched: touched() })) {
        // A draft never saved already shows why (reportSaveFailure); a later
        // save fails quietly everywhere but here.
        if (failure && persisted) showSaveFailure(failure.error);
        return false;
      }
      onBack();
      return true;
    })();
    backInFlightRef.current = run;
    const clear = () => { if (backInFlightRef.current === run) backInFlightRef.current = null; };
    run.then(clear, clear);
    return run;
  }, [flushSave, onBack, getWriter, touched, showSaveFailure]);

  useEffect(() => {
    if (!backRef) return;
    backRef.current = handleBack;
    return () => { if (backRef.current === handleBack) backRef.current = null; };
  }, [backRef, handleBack]);

  const handleSaveToCatalog = useCallback(async () => {
    const chart = parseChart(contentRef.current);
    if (!chart.title || catalogSaving) return;

    // First save or update is what the draft was when the button was pressed.
    const wasSaved = draft.catalogStatus === 'saved';

    setCatalogSaving(true);
    setCatalogError(null);
    setSaveConfirmationText(null);
    try {
      await flushSave();
      // #727: the flush is the first write of an unsaved draft; if it was
      // refused there is nothing to publish from.
      if (!getWriter().persisted) {
        setCatalogError(DRAFT_SAVE_COPY.cannotPublishUnsaved);
        setCatalogSaving(false);
        return;
      }

      // Read through the ref: a draft created by the flush above is not yet
      // the `draft` prop this closure holds.
      if (draftSourceRef.current === 'drive') {
        try {
          await storage.mutate(async (s) => {
            const charts = await s.listCharts();
            const existingId = existingChartIdForDraft(charts, draft);
            const saved = await s.saveBarstockChart(chart.title, contentRef.current, existingId);
            await s.setDraftCatalogStatus(draftIdRef.current, 'saved', saved.id);
          });
          setSaveConfirmationText(saveConfirmation('drive', wasSaved, false));
        } catch (err) {
          // DuplicateTitleError carries a friendly message ("You already have
          // a chart called X"); everything else from the Drive path is a raw
          // Google API/network string and must never reach the user.
          setCatalogError(err instanceof DuplicateTitleError ? err.message : 'Save failed. Check your connection and try again.');
        }
        setCatalogSaving(false);
        return;
      }

      await api.saveToCatalog(draftIdRef.current, chart.title, contentRef.current, chart.key || 'C', draft.catalogStatus === 'saved', chart.tempo, chart.timeSignature, draft.createdAt, draft.updatedAt, draft.catalogTitle);
      await updateDraftCatalogStatus(draftIdRef.current, 'saved', {
        catalogTitle: chart.title,
        savedAt: new Date(),
      });
      // Auto-add to "My Compositions" setlist. The key is the same expression
      // the catalog save above was given, so the setlist row records exactly
      // the key the catalog was told — it used to be written as '' (#319).
      // #1099: an account still asked to confirm its email files the song in
      // an unshared "My Compositions"; the rules refuse it a band's.
      const groupId = resolveActiveGroupId(profile?.lastUsedGroupId, profile?.groups ?? []);
      const filedInSetlist = !!user?.uid && !!groupId;
      // The confirmation names the setlist only when the filing resolved. A
      // failure is logged and never turns the catalog save into an error.
      let filedOk = false;
      if (filedInSetlist) {
        try {
          await upsertMyCompositions(chart.title, user.uid, groupId, chart.key || 'C', needsEmailConfirmation !== true);
          filedOk = true;
        } catch (err) {
          console.error(err);
        }
      }
      setSaveConfirmationText(saveConfirmation('firestore', wasSaved, filedOk));
      setCatalogSaving(false);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Save failed');
      setCatalogSaving(false);
    }
  }, [catalogSaving, draft, flushSave, user, needsEmailConfirmation, profile, storage, getWriter]);

  // One autosave write of `newContent`: the persist, the status, the version
  // snapshot. Run at once for a draft's first write, else after the delay.
  const writeAutosave = useCallback(async (newContent: string) => {
    // #727: still the template — nothing to write yet.
    if (!getWriter().persisted && !draftTouched(newContent, lastWrittenRef.current)) return;
    setSaveStatus('saving');
    try {
      await persist(newContent);
      lastWrittenRef.current = newContent;
      setSaveStatus(statusAfterWrite(newContent, contentRef.current));
      setSaveNotice(null);
      if (draftSourceRef.current === 'firestore' && Date.now() - lastVersionTimeRef.current > VERSION_THROTTLE_MS) {
        createDraftVersion(draftIdRef.current, newContent).catch(console.error);
        lastVersionTimeRef.current = Date.now();
      }
    } catch (err) {
      reportSaveFailure(err);
    }
  }, [persist, reportSaveFailure, getWriter]);

  const handleChange = useCallback(
    (newContent: string) => {
      setContent(newContent);
      // The confirmation describes the text that was saved; an edit ends that.
      setSaveConfirmationText(null);
      setSaveStatus(statusAfterEdit(getWriter().persisted, draftTouched(newContent, lastWrittenRef.current)));

      if (timerRef.current) clearTimeout(timerRef.current);
      // The first change that makes a new draft differ from its template writes
      // it now, so where it goes (and the save button) is known without waiting.
      if (!getWriter().persisted && !firstWriteTriedRef.current && draftTouched(newContent, lastWrittenRef.current)) {
        firstWriteTriedRef.current = true;
        timerRef.current = null;
        void writeAutosave(newContent);
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void writeAutosave(newContent);
      }, SAVE_DEBOUNCE_MS);
    },
    [writeAutosave, getWriter]
  );

  // Flush on unmount only. `persist` changes identity with the parent's
  // `onPersisted` (a new draft's first write re-renders the parent), so it is
  // read through a ref: a cleanup keyed on it ran on that re-render, killed
  // the pending autosave and wrote with no status, and "Draft saved" never
  // showed. `getWriter` and `touched` are stable.
  const persistRef = useRef(persist);
  useEffect(() => { persistRef.current = persist; }, [persist]);
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        // Fire-and-forget save on unmount. #727: an untouched unsaved draft
        // writes nothing.
        if (!getWriter().persisted && !touched()) return;
        persistRef.current(contentRef.current).catch(console.error);
      }
    };
  }, [getWriter, touched]);

  // Sync metronome tempo from chart header (only when not playing)
  const chart = parseChart(content);
  useEffect(() => {
    metronome.loadSongTempo(chart.tempo, chart.timeSignature as import('@/lib/metronomeEngine').TimeSignature | null, null);
  }, [chart.tempo, chart.timeSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stop metronome on unmount
  useEffect(() => {
    return () => { metronome.endSession(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [copied, setCopied] = useState(false);
  const [previewOnly, setPreviewOnly] = useState(false);

  // #984: the title field reads and writes the text's Title: line; the text
  // is the only stored title. `typedTitle` is the field's own text while it
  // has focus, kept so a space typed between two words is not trimmed away.
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const missingTitleLine = !hasTitleLine(content);
  const handleTitleChange = useCallback((typed: string) => {
    setTypedTitle(typed);
    const next = writeTitle(contentRef.current, typed);
    if (next !== contentRef.current) {
      contentRef.current = next;
      handleChange(next);
    }
  }, [handleChange]);

  // ESC: exit preview mode first, then go back
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewOnly) {
          setPreviewOnly(false);
        } else {
          void handleBack();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleBack, previewOnly]);
  const [userPickedKey, setUserPickedKey] = useState<string | null>(() => draft.displayKey || null);
  const [chordRefOpen, setChordRefOpen] = useState(false);
  const displayKeyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // viewKey follows the chart key unless the user has picked a different key via the key picker
  const viewKey = (userPickedKey && !sameKey(userPickedKey, chart.key)) ? userPickedKey : (chart.key || 'C');

  const handleKeyChange = useCallback((k: string) => {
    setUserPickedKey(k);
    if (displayKeyTimerRef.current) clearTimeout(displayKeyTimerRef.current);
    // displayKey is a Firestore-only field (songwriterFirestoreService); a
    // Drive file id here would permission-deny the same way the version
    // history calls above would. #727: an unsaved draft has no doc yet.
    if (draft.source !== 'firestore' || isUnsavedDraft(draft)) return;
    displayKeyTimerRef.current = setTimeout(() => {
      updateDraftDisplayKey(draft.id, k).catch(console.error);
    }, 1000);
  }, [draft.id, draft.source]); // eslint-disable-line react-hooks/exhaustive-deps -- isUnsavedDraft reads draft.id only

  const handleRewrite = useCallback((fromKey: string, toKey: string) => {
    const rewritten = transposeContent(content, fromKey, toKey);
    handleChange(rewritten);
    setUserPickedKey(toKey);
    if (draft.source === 'firestore' && !isUnsavedDraft(draft)) {
      updateDraftDisplayKey(draft.id, toKey).catch(console.error);
    }
  }, [content, handleChange, draft.id, draft.source]); // eslint-disable-line react-hooks/exhaustive-deps -- isUnsavedDraft reads draft.id only

  useEffect(() => {
    return () => {
      if (displayKeyTimerRef.current) clearTimeout(displayKeyTimerRef.current);
    };
  }, []);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef(false);

  // Cursor-aware scroll sync: when editing, scroll preview to matching line
  const lastSyncedLine = useRef(-1);
  const handleCursorSync = useCallback(() => {
    const ta = textareaRef.current;
    const pv = previewRef.current;
    if (!ta || !pv) return;
    const cursorPos = ta.selectionStart;
    const sourceLine = cursorPositionToLineNumber(content, cursorPos);
    const chartLine = sourceLineToChartLine(content, sourceLine);
    if (chartLine > 0 && chartLine !== lastSyncedLine.current) {
      lastSyncedLine.current = chartLine;
      const lineEls = pv.querySelectorAll('[data-line-num]');
      for (const el of lineEls) {
        if (Number(el.getAttribute('data-line-num')) === chartLine) {
          syncingRef.current = true;
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          // Hold sync lock to prevent preview scroll from feeding back into textarea
          setTimeout(() => { syncingRef.current = false; }, 50);
          return;
        }
      }
    }
  }, [content]);

  const handleTextareaScroll = useCallback(() => {
    if (syncingRef.current) return;
    const ta = textareaRef.current;
    const pv = previewRef.current;
    if (!ta || !pv) return;
    const pct = ta.scrollTop / Math.max(1, ta.scrollHeight - ta.clientHeight);
    syncingRef.current = true;
    pv.scrollTop = pct * (pv.scrollHeight - pv.clientHeight);
    requestAnimationFrame(() => { syncingRef.current = false; });
  }, []);

  const handlePreviewScroll = useCallback(() => {
    if (syncingRef.current) return;
    const ta = textareaRef.current;
    const pv = previewRef.current;
    if (!ta || !pv) return;
    const pct = pv.scrollTop / Math.max(1, pv.scrollHeight - pv.clientHeight);
    syncingRef.current = true;
    ta.scrollTop = pct * (ta.scrollHeight - ta.clientHeight);
    requestAnimationFrame(() => { syncingRef.current = false; });
  }, []);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  }, [content]);

  const handleFixChord = useCallback((original: string, replacement: string) => {
    handleChange(content.replaceAll(original, replacement));
  }, [content, handleChange]);

  const hasContent = chart.sections.some(s => s.lines.length > 0);
  const warnings = validateChartChords(chart);
  const hasWarnings = warnings.length > 0;
  const status = saveStatusDisplay(saveStatus);

  return (
    <div className="max-w-6xl mx-auto relative">
      {/* Beat visual feedback */}
      <BeatPulseOverlay
        isPlaying={metronome.isPlaying}
        currentBeat={metronome.currentBeat}
        bpm={metronome.bpm}
        visualIntensity={metronome.visualIntensity}
      />
      <BeatIndicatorDots
        isPlaying={metronome.isPlaying}
        currentBeat={metronome.currentBeat}
        beatsPerMeasure={metronome.beatsPerMeasure}
        bpm={metronome.bpm}
        visualIntensity={metronome.visualIntensity}
      />

      {/* Toolbar */}
      <div className="flex items-start sm:items-center justify-between gap-3 mb-4">
        <button
          onClick={() => previewOnly ? setPreviewOnly(false) : void handleBack()}
          className="flex items-center gap-2 shrink-0 whitespace-nowrap text-ink-muted hover:text-ink-strong transition-colors"
        >
          <PiArrowLeftBold /> {previewOnly ? 'Edit' : 'Back'}
        </button>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 min-w-0">
          <span className={`text-xs whitespace-nowrap ${status?.tone === 'accent' ? 'text-accent' : 'text-ink-faint'}`} role="status">
            {status?.text ?? ''}
          </span>
          {draft.source === 'firestore' && !isUnsavedDraft(draft) && (
            <button
              onClick={() => setShowVersions(v => !v)}
              className={`flex items-center gap-1 px-2 py-1 text-xs transition-colors ${
                showVersions ? 'text-accent' : 'text-ink-dim hover:text-ink-hover'
              }`}
              title="Version history"
            >
              <PiClockFill />
              {versions.length > 0 && <span>{versions.length}</span>}
            </button>
          )}
          <button
            onClick={() => {
              // Entering the preview writes a new draft's first save, so its real
              // destination is known before the where line and the button name it.
              if (!previewOnly) void flushSave();
              setPreviewOnly(!previewOnly);
            }}
            className="flex items-center gap-1.5 px-2 py-1 text-xs whitespace-nowrap text-ink-dim hover:text-ink-hover transition-colors"
            title={previewOnly ? 'Show editor' : 'Preview only'}
          >
            {previewOnly ? <PiPencilSimpleFill /> : <PiEyeFill />}
            {previewOnly ? 'Edit' : 'Preview'}
          </button>
          {hasContent && draft.catalogStatus === 'saved' && onViewSong && chart.title && (
            <button
              onClick={() => { flushSave().finally(() => onViewSong(chart.title)); }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap text-accent hover:text-accent-press border border-forge-500/30 hover:bg-accent-tint rounded-none transition-colors"
            >
              <PiEyeFill className="shrink-0" /> {openChartLabel(draft.source)}
            </button>
          )}
          {showSaveControls(draft, hasContent) && (
            <button
              onClick={() => { if (needsPublishConfirm(draft)) setPublishConfirmOpen(true); else void handleSaveToCatalog(); }}
              disabled={!chart.title || catalogSaving}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap bg-accent-strong hover:bg-accent-press disabled:bg-surface-raised disabled:text-ink-dim text-on-accent rounded-none transition-colors"
            >
              <PiBookOpenFill className="shrink-0" /> {saveButtonLabel(draft, catalogSaving)}
            </button>
          )}
        </div>
      </div>

      {showSaveControls(draft, hasContent) && (
        <p className="text-base text-ink -mt-2 mb-4 sm:text-right">{saveWhereLine(draft)}</p>
      )}

      {publishConfirmOpen && (
        <ConfirmDialog
          title={copy.publishConfirm.title}
          body={copy.publishConfirm.body}
          confirmLabel={copy.publishConfirm.confirm}
          cancelLabel={copy.publishConfirm.cancel}
          onConfirm={() => { setPublishConfirmOpen(false); void handleSaveToCatalog(); }}
          onClose={() => setPublishConfirmOpen(false)}
        />
      )}

      {/* Always mounted, so a screen reader announces the text when it arrives;
          empty, it has no padding, border or margin. */}
      <div role="status">
        {saveConfirmationText && (
          <div className="mb-4 p-3 bg-live-tint border border-live-line text-ink-strong text-sm flex items-center justify-between gap-3">
            <span>{saveConfirmationText}</span>
            <button onClick={() => setSaveConfirmationText(null)} aria-label={copy.confirmation.dismiss} className="text-ink-muted hover:text-ink-strong shrink-0"><PiXBold size={14} /></button>
          </div>
        )}
      </div>

      {catalogError && (
        <div className="mb-4 p-3 bg-danger-tint border border-danger-line text-danger text-sm flex items-center justify-between">
          <span>{catalogError}</span>
          <button onClick={() => setCatalogError(null)} className="text-danger hover:text-red-300 ml-3"><PiXBold size={14} /></button>
        </div>
      )}

      {saveNotice && (
        <div className="mb-4 p-3 bg-danger-tint border border-danger-line text-danger text-sm flex items-center justify-between gap-3">
          <span>{saveNotice.text}</span>
          <span className="flex items-center gap-3 shrink-0">
            {saveNotice.offerCopy && (
              <button onClick={() => { void copyDraftText(COPY_DRAFT_KEY, contentRef.current); }} className="underline hover:no-underline">
                {copiedKey === COPY_DRAFT_KEY ? DRAFT_SAVE_COPY.copied : DRAFT_SAVE_COPY.copyText}
              </button>
            )}
            {saveNotice.onReconnect && (
              <button onClick={saveNotice.onReconnect} className="underline hover:text-red-300">Reconnect Google Drive</button>
            )}
            <button onClick={() => setSaveNotice(null)} className="text-danger hover:text-red-300"><PiXBold size={14} /></button>
          </span>
        </div>
      )}

      {previewOnly ? (
        /* Full-width preview */
        <div>
          <ChartHeader chart={chart} viewKey={viewKey} onKeyChange={handleKeyChange} onRewrite={handleRewrite} onMetronomeToggle={chart.tempo !== null ? metronome.toggle : undefined} isMetronomePlaying={metronome.isPlaying} />
          <div className="flex items-center gap-2 mb-2">
            <button onClick={() => setTextScale(s => Math.max(TEXT_SCALE_MIN, s - 1))} disabled={textScale <= TEXT_SCALE_MIN} className="p-1 hover:bg-surface-active rounded transition-colors disabled:opacity-30" title="Zoom out"><PiMagnifyingGlassMinusBold className="text-ink-muted text-xs" /></button>
            <button onClick={() => setTextScale(s => Math.min(TEXT_SCALE_MAX, s + 1))} disabled={textScale >= TEXT_SCALE_MAX} className="p-1 hover:bg-surface-active rounded transition-colors disabled:opacity-30" title="Zoom in"><PiMagnifyingGlassPlusBold className="text-ink-muted text-xs" /></button>
            <label className="flex items-center gap-1 ml-1"><span className="text-[10px] text-ink-faint uppercase tracking-wide">Spacing</span><input type="range" min={0} max={100} value={previewSpacing} onChange={e => setPreviewSpacing(Number(e.target.value))} className="w-14 h-1 bg-surface-raised rounded appearance-none cursor-pointer slider-thumb" /></label>
          </div>
          {/* Paper, like the rest of SongForge: ChartPreview's chart ink is
              ground-aware (text-chart-*, #698), dark here and the viewer's
              greys on studio. */}
          <div className="bg-surface border border-line rounded-none p-6 min-h-[calc(100vh-10rem)]">
            <ChartPreview chart={chart} viewKey={viewKey} onFixChord={handleFixChord} textScale={textScale} spacing={previewSpacing} />
          </div>
        </div>
      ) : (
        /* Editor + Preview side by side */
        <div>
          <ChartHeader chart={chart} viewKey={viewKey} onKeyChange={handleKeyChange} onRewrite={handleRewrite} onMetronomeToggle={chart.tempo !== null ? metronome.toggle : undefined} isMetronomePlaying={metronome.isPlaying} />
          <div className="flex flex-col md:flex-row gap-4">
          {/* Title field + textarea */}
          <div className="flex-1 min-w-0 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <label htmlFor="songforge-title" className="text-xs text-ink-muted uppercase tracking-wide">
                {SONGFORGE_TITLE_COPY.fieldLabel}
              </label>
              <input
                id="songforge-title"
                type="text"
                value={titleFieldValue(typedTitle, content)}
                onChange={(e) => handleTitleChange(e.target.value)}
                onBlur={() => setTypedTitle(null)}
                placeholder={SONGFORGE_TITLE_COPY.placeholder}
                aria-describedby={missingTitleLine ? 'songforge-title-hint' : undefined}
                autoComplete="off"
                className="flex-1 min-w-0 bg-surface border border-line rounded-none px-2 py-1 text-sm text-ink-strong focus:outline-none focus:border-accent-line placeholder-ink-faint"
              />
            </div>
            {missingTitleLine && (
              <p id="songforge-title-hint" className="text-xs text-ink-muted">
                {SONGFORGE_TITLE_COPY.noTitleLine}
              </p>
            )}
            <div className="relative">
            <button
              onClick={handleCopy}
              className="absolute top-2 right-2 z-10 flex items-center gap-1.5 px-2 py-1 text-xs text-ink-dim hover:text-ink-hover transition-colors"
              title="Copy to clipboard"
            >
              {copied ? <PiCheckBold className="text-live" /> : <PiCopyBold />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => handleChange(e.target.value)}
              onScroll={handleTextareaScroll}
              onSelect={handleCursorSync}
              className="w-full h-[calc(100vh-12rem)] bg-surface border border-line rounded-none p-4 font-mono text-sm text-ink resize-none focus:outline-none focus:border-accent-line placeholder-ink-faint"
              spellCheck={false}
              autoComplete="off"
              placeholder="Title: My Song&#10;Key: C&#10;Tempo: 120&#10;Time: 4/4&#10;&#10;[Verse]&#10;| C | Am | F | G |"
            />
            </div>
          </div>

          {/* Preview */}
          <div className="flex-1 min-w-0 flex flex-col gap-2">
            <div className="flex items-center gap-1.5">
              <button onClick={() => setTextScale(s => Math.max(TEXT_SCALE_MIN, s - 1))} disabled={textScale <= TEXT_SCALE_MIN} className="p-1 hover:bg-surface-active rounded transition-colors disabled:opacity-30" title="Zoom out"><PiMagnifyingGlassMinusBold className="text-ink-dim text-xs" /></button>
              <button onClick={() => setTextScale(s => Math.min(TEXT_SCALE_MAX, s + 1))} disabled={textScale >= TEXT_SCALE_MAX} className="p-1 hover:bg-surface-active rounded transition-colors disabled:opacity-30" title="Zoom in"><PiMagnifyingGlassPlusBold className="text-ink-dim text-xs" /></button>
              <label className="flex items-center gap-1 ml-1"><span className="text-[10px] text-ink-faint uppercase tracking-wide">Spacing</span><input type="range" min={0} max={100} value={previewSpacing} onChange={e => setPreviewSpacing(Number(e.target.value))} className="w-12 h-1 bg-surface-raised rounded appearance-none cursor-pointer slider-thumb" /></label>
            </div>
            <div ref={previewRef} onScroll={handlePreviewScroll} className="bg-surface border border-line rounded-none p-4 overflow-y-auto h-[calc(100vh-12rem)]">
              <ChartPreview chart={chart} viewKey={viewKey} onFixChord={handleFixChord} textScale={textScale} spacing={previewSpacing} />
            </div>
            {hasWarnings && (
              <div className="bg-surface border border-line rounded-none px-3 py-2 text-xs text-ink-dim">
                <button
                  onClick={() => setChordRefOpen(o => !o)}
                  className="text-ink-dim hover:text-ink-hover transition-colors"
                >
                  chord reference {chordRefOpen ? '▴' : '▾'}
                </button>
                {chordRefOpen && (
                  <div className="mt-2 space-y-1 text-ink-muted font-mono leading-relaxed">
                    <div><span className="text-ink-faint not-italic">Major:</span> (none) maj M Δ</div>
                    <div><span className="text-ink-faint">Minor:</span> m min -</div>
                    <div><span className="text-ink-faint">Dom:</span> 7 9 13 7b5 7b9 7b13 7#5 7#9 7#11</div>
                    <div><span className="text-ink-faint">Maj 7th:</span> maj7 M7 Δ7 ^7 maj9 maj11 maj13</div>
                    <div><span className="text-ink-faint">Min 7th:</span> m7 min7 -7 m9 m11 m13 mM7 m(maj7)</div>
                    <div><span className="text-ink-faint">Half-dim:</span> ø ø7 m7b5</div>
                    <div><span className="text-ink-faint">Dim:</span> dim ° o dim7 °7</div>
                    <div><span className="text-ink-faint">Aug:</span> aug + (+5) +5</div>
                    <div><span className="text-ink-faint">Sus:</span> sus2 sus4 7sus4</div>
                    <div><span className="text-ink-faint">Add/6:</span> add9 add11 add2 6 m6</div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* Metronome floating control */}
      {metronome.sessionActive && !showMetronomeOverlay && (
        <div className="fixed bottom-4 right-4 z-50">
          <MetronomeFloatingControl
            state={metronome}
            onExpand={() => setShowMetronomeOverlay(true)}
            ground="editor"
          />
        </div>
      )}

      {/* Metronome overlay */}
      {showMetronomeOverlay && (
        <MetronomeOverlay
          variant="editor"
          state={metronome}
          songTitle={chart.title || undefined}
          onClose={() => setShowMetronomeOverlay(false)}
        />
      )}

      {/* Version history panel */}
      {showVersions && (
        <div className="fixed inset-y-0 right-0 w-80 bg-panel border-l border-line z-50 flex flex-col shadow-2xl">
          <div className="flex items-center justify-between px-4 py-3 border-b border-line">
            <span className="text-sm text-ink-hover">Version history</span>
            <button onClick={() => setShowVersions(false)} className="text-ink-dim hover:text-ink-hover">
              <PiXBold />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">
            {versions.length === 0 ? (
              <p className="p-4 text-xs text-ink-faint">No versions yet. Versions are saved automatically as you edit.</p>
            ) : (
              versions.map((v) => (
                <div key={v.id} className="px-4 py-3 border-b border-white/5 hover:bg-surface transition-colors">
                  <div className="flex items-center justify-between">
                    <div className="min-w-0">
                      <div className="text-xs text-ink-muted truncate">{v.title}</div>
                      <div className="text-xs text-ink-faint mt-0.5">
                        {v.createdAt.toLocaleString(undefined, {
                          month: 'short', day: 'numeric',
                          hour: 'numeric', minute: '2-digit',
                        })}
                      </div>
                    </div>
                    <button
                      onClick={() => handleRestore(v)}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-ink-dim hover:text-accent transition-colors shrink-0"
                      title="Restore this version"
                    >
                      <PiArrowCounterClockwiseBold size={12} /> Restore
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// --- Main View ---

export function SongwriterView({ onEditingChange, onViewSong }: { onEditingChange?: (editing: boolean) => void; onViewSong?: (title: string) => void }) {
  const { drafts, loading, deleteDraft, moveDraftToDrive } = useSongwriter();
  const { profile } = useUserProfile();
  const { user: authUser } = useAuth();
  const storage = useStorage();
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  // #727: New Draft opens the editor on an in-memory template; nothing is
  // written until the user edits it or gives it a name. `seq` keys the editor
  // so it stays mounted when the first write turns the draft into a stored one.
  const [newDraft, setNewDraft] = useState<{ seq: number; draft: SongwriterDraft } | null>(null);
  const newDraftSeq = useRef(0);
  const [deleteNotice, setDeleteNotice] = useState<DraftNotice | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const editorBackRef = useRef<(() => Promise<boolean>) | null>(null);
  // #484 smoke: ids whose "Move to Drive" is currently in flight — the
  // button disables and reads "Moving…" for that id so a second tap can't
  // run the move twice.
  const [movingDraftIds, setMovingDraftIds] = useState<Set<string>>(new Set());

  // Open draft from ?draft= query param (an address typed or kept; nothing in the app links to it)
  const draftParam = searchParams.get('draft');
  useEffect(() => {
    if (!draftParam || loading || drafts.length === 0) return;
    const match = drafts.find(
      (d) => d.title.toLowerCase() === draftParam.toLowerCase(),
    );
    if (match) {
      setActiveDraftId(match.id); // eslint-disable-line react-hooks/set-state-in-effect -- one-time URL param → state sync
    }
    // Clear the param so it doesn't persist on back navigation
    setSearchParams({}, { replace: true });
  }, [draftParam, drafts, loading, setSearchParams]);

  // Notify parent when editing state changes
  const isEditing = !!activeDraftId || !!newDraft;
  useEffect(() => {
    onEditingChange?.(isEditing);
  }, [isEditing, onEditingChange]);

  // Browser Back from the editor (songwriterEditorHistoryLogic): opening the
  // editor adds one marked history entry at the same address; losing the mark
  // under an open editor is a browser Back and closes it like the in-app Back.
  const marked = hasEditorEntry(location.state);
  const prevEditingRef = useRef(isEditing);
  const prevMarkedRef = useRef(marked);
  const closingRef = useRef(false);
  // A late failed save must not push the entry back once the view has gone.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    const step = editorHistoryStep({ editing: isEditing, wasEditing: prevEditingRef.current, marked, wasMarked: prevMarkedRef.current });
    prevEditingRef.current = isEditing;
    prevMarkedRef.current = marked;
    const pushEntry = () => navigate({ pathname: location.pathname, search: '' }, { state: EDITOR_ENTRY_STATE });
    if (step === 'push') pushEntry();
    else if (step === 'pop') navigate(-1);
    else if (step === 'clear') navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    else if (step === 'request-close') {
      if (closingRef.current) return;
      closingRef.current = true;
      void (async () => {
        try {
          // No editor is rendered (its draft is gone): nothing can refuse, so close.
          let left = true;
          if (editorBackRef.current) left = await editorBackRef.current();
          else { setActiveDraftId(null); setNewDraft(null); }
          // The editor stayed (a refused Back): put its entry back, unless the view is gone.
          if (!left && mountedRef.current) pushEntry();
        } catch (err) {
          console.error('Browser Back from the editor failed:', err);
        } finally {
          closingRef.current = false;
        }
      })();
    }
  }, [isEditing, marked, location.pathname, location.search, navigate]);

  const activeDraft = activeDraftId ? drafts.find((d) => d.id === activeDraftId) : null;

  const displayName = profile?.displayName;
  const handleCreate = () => {
    setDeleteNotice(null);
    setActiveDraftId(null);
    setNewDraft({ seq: ++newDraftSeq.current, draft: unsavedDraft(makeTemplate(displayName), authUser?.uid ?? '') });
  };
  const closeEditor = () => {
    setActiveDraftId(null);
    setNewDraft(null);
  };

  const handleMoveToDrive = async (id: string) => {
    setDeleteNotice(null);
    setMovingDraftIds((prev) => new Set(prev).add(id));
    try {
      const { id: newId, duplicateLeftBehind } = await moveDraftToDrive(id);
      // #484 review: the Drive create can succeed while the follow-up
      // Firestore delete fails — that is a partial success, not a plain one
      // (the old copy is still there) and not a failure (the Drive copy is
      // real and the view should switch to it either way).
      setDeleteNotice({
        text: duplicateLeftBehind
          ? 'Moved to your Google Drive, but the old MusicForge copy could not be deleted. You now have two copies.'
          : 'Moved to your Google Drive. It now lives in the MusicForge folder there.',
      });
      if (activeDraftId === id) setActiveDraftId(newId);
    } catch (err) {
      console.error('Failed to move draft to Drive:', err);
      setDeleteNotice({ text: 'Could not move the draft to Google Drive. It is still saved in MusicForge.' });
    } finally {
      setMovingDraftIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
    }
  };

  const handleDelete = async (id: string) => {
    const draft = drafts.find((d) => d.id === id);
    if (!draft) return;
    const source = draft.source;

    // One plan for every path (draftDeleteCopyLogic.deletePlan). If the draft
    // has a published companion (catalog song or Drive chart), remove that
    // first; otherwise the song "reappears" while the draft is gone with no
    // way to edit or unpublish it from SongForge (#482 for the Drive case).
    const plan = deletePlan(draft);
    if (plan.confirmText && !confirm(plan.confirmText)) return;
    if (plan.companion) {
      try {
        if (plan.companion.kind === 'catalog') await api.unpublishSong(plan.companion.title);
        else { const { fileId } = plan.companion; await storage.mutate((s) => s.deleteChart(fileId)); }
      } catch (err) {
        // #947: a catalog song that is already gone leaves no orphan.
        if (!(plan.companion.kind === 'catalog' && isGoneFromCatalog(err))) {
          console.error('Failed to remove the published chart before delete:', err);
          // Bail — leaving an orphan is worse than not deleting.
          return;
        }
      }
    }

    try {
      if (activeDraftId === id) setActiveDraftId(null);
      await deleteDraft(id);
      // #477: a Drive delete only moves the file to Drive's own Trash — say so.
      setDeleteNotice(deletedNotice(source));
    } catch (err) {
      console.error('Failed to delete draft:', err);
    }
  };

  const handleUnpublish = async (title: string) => {
    if (!confirm(`Remove "${title}" from the catalog?`)) return;
    try {
      try {
        await api.unpublishSong(title);
      } catch (err) {
        // #947: already gone from the catalog; the row still goes back to a draft.
        if (!isGoneFromCatalog(err)) throw err;
      }
      // Update the draft's catalog status
      const draft = drafts.find(d => d.catalogTitle === title);
      if (draft) {
        await updateDraftCatalogStatus(draft.id, 'draft', { catalogTitle: undefined, savedAt: undefined });
      }
    } catch (err) {
      console.error('Failed to unpublish:', err);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent"></div>
      </div>
    );
  }

  // #727: a new draft keeps its editor (and its key) across the first write.
  // On that write the placeholder takes the real id and source at once, so
  // the id-gated features (Versions, displayKey) do not wait on the drafts
  // list; the stored draft takes over as the prop once the list has it.
  if (newDraft) {
    return (
      <DraftEditor
        key={`new-${newDraft.seq}`}
        draft={activeDraft ?? newDraft.draft}
        onBack={closeEditor}
        backRef={editorBackRef}
        onPersisted={(id, source) => {
          setNewDraft((cur) => cur && { ...cur, draft: { ...cur.draft, id, source } });
          setActiveDraftId(id);
        }}
        onViewSong={onViewSong}
      />
    );
  }

  if (activeDraft) {
    return (
      <DraftEditor
        key={activeDraft.id}
        draft={activeDraft}
        onBack={closeEditor}
        backRef={editorBackRef}
        onViewSong={onViewSong}
      />
    );
  }

  return (
    <DraftList
      drafts={drafts}
      onSelect={(d) => { setDeleteNotice(null); setNewDraft(null); setActiveDraftId(d.id); }}
      onCreate={handleCreate}
      onDelete={handleDelete}
      onUnpublish={handleUnpublish}
      onMoveToDrive={(id) => { void handleMoveToDrive(id); }}
      movingDraftIds={movingDraftIds}
      storageStatus={storage.status}
      onViewSong={onViewSong}
      notice={deleteNotice}
      onDismissNotice={() => setDeleteNotice(null)}
    />
  );
}
