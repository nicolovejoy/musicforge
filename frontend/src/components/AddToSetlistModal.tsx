import { useId, useRef, useState } from 'react';
import { PiXBold, PiPlusBold } from 'react-icons/pi';
import { useAuth } from '@/contexts/AuthContext';
import { useSetlists } from '@/contexts/SetlistContext';
import { addToSetlistRowMode } from './rethink2bLogic';
import type { Setlist } from '@/types/setlist';
import { normalizeKeyToApi } from '@/utils/keyConvert';
import type { ChartRendition } from '@/types/chartRendition';
import { encodeSetlistItemPatch, projectForCarrier, stripCatalogTempo, type CatalogTempo } from '@/types/renditionCodec';
import { resolveAddedSetlist, type AddedSetlist } from './addToSetlistLogic';
import { copiedSetlistName } from '@/utils/setlistNaming';
import { describeSetlistWriteFailure } from './setlistWriteErrorLogic';
import { useDialogChrome } from '@/hooks/useDialogChrome';
import { ConfirmDialog } from './ConfirmDialog';

// Copy to add's confirmation (spec 2026-11-05-copy-confirm-dialog-design.md).
const ADD_TO_SETLIST_COPY = {
  copyTitle: (setlist: string, song: string) => `Copy ${setlist} and add ${song}?`,
  copyBody: (setlist: string, song: string) =>
    `You'll get your own setlist, "${copiedSetlistName(setlist)}", with the same songs and keys plus ${song} in the key shown now. ${setlist} itself is not changed.`,
  copyConfirm: 'Copy and add',
  copyCancel: 'Cancel',
  copyRow: 'Copy to add',
} as const;

interface AddToSetlistModalProps {
  songTitle: string;
  /** Stable catalog song id (#88), when known. */
  songID?: string | null;
  /** Canonical `publisher/song-id` of the chart being added, when known. */
  chartId?: string;
  /** An uploaded PDF's file hash, when known (chart import Phase 3, Part B). */
  pdfSha256?: string;
  /** An uploaded PDF's own key in API form, when known. The rendition stores no key for a PDF; this is what a score standing in for it opens in. */
  pdfKey?: string;
  /** The viewer's whole rendition — key, octave, tempo, time signature,
   *  lyrics language, chart options — as the item should store it (leak 4). */
  rendition: ChartRendition;
  /** The song's catalog tempo / time signature (the catalog entry's values,
   *  not the tempo the chart opened at); a rendition tempo equal to them is
   *  not stored as an override. Absent: nothing is stripped. */
  catalogTempo?: CatalogTempo;
  /** The setlist item this chart was opened from, when it was. Its owner's
   *  row updates that item in place instead of adding a second one. */
  currentSetlist?: { setlistId: string; itemId: string } | null;
  onClose: () => void;
  /** Optional: fires after a successful add, before the modal closes, with
   *  the setlist the song landed in — including one just created inline or
   *  by Copy to add (#548). */
  onAdded?: (setlist: AddedSetlist) => void;
}

/**
 * #309: backdrop modal, replacing the hover-only dropdown that used to live
 * inline in each viewer. This is the house pattern (#301's ChartOptionsModal,
 * the barstock key picker) — click to open, backdrop click or Escape to
 * dismiss, no pointer-position-dependent visibility.
 */
export function AddToSetlistModal({
  songTitle,
  songID,
  chartId,
  pdfSha256,
  pdfKey,
  rendition,
  catalogTempo,
  currentSetlist,
  onClose,
  onAdded,
}: AddToSetlistModalProps) {
  const [newSetlistName, setNewSetlistName] = useState('');
  const [creating, setCreating] = useState(false);
  const [addingToId, setAddingToId] = useState<string | null>(null);
  // #548: every failed write says so here instead of console.error only.
  const [error, setError] = useState<string | null>(null);

  // #309 I1: the PDF viewer portals this to <body>, the end of the tab order,
  // so without this focus stayed behind the scrim on the hidden toolbar.
  // useDialogChrome moves focus in, traps Tab, restores focus to the opener,
  // and owns Escape via the dialog stack (so it closes from the name field too).
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogChrome(panelRef, onClose);

  // A setlist the user does not own, tapped as Copy to add: the confirm
  // dialog is open for it.
  const [pendingCopy, setPendingCopy] = useState<Setlist | null>(null);
  const { user } = useAuth();
  const { setlists, loading, createSetlist, addItem, duplicateSetlist, updateItem } = useSetlists();

  const handleCreateSetlist = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newSetlistName.trim();
    if (!name) return;

    setError(null);
    setCreating(true);
    let newSetlistId: string;
    try {
      newSetlistId = await createSetlist(name);
    } catch (err) {
      console.error('Failed to create setlist:', err);
      // The typed name stays so a retry is one click.
      setError(describeSetlistWriteFailure(err, 'create'));
      setCreating(false);
      return;
    }
    setNewSetlistName('');
    // Auto-add to the new setlist. #548: it is not in the `setlists`
    // snapshot yet, so its id + name go straight through to onAdded.
    await handleAddToSetlist(newSetlistId, { id: newSetlistId, name });
    setCreating(false);
  };

  const handleAddToSetlist = async (setlistId: string, justCreated?: AddedSetlist) => {
    setError(null);
    setAddingToId(setlistId);
    try {
      await addItem(setlistId, {
        songTitle,
        songID: songID ?? null,
        ...(chartId ? { chartId } : {}),
        ...(pdfSha256 ? { pdfSha256 } : {}),
        ...(pdfKey ? { pdfKey } : {}),
        // Leak 4: the whole rendition the viewer shows, projected to the
        // fields a setlist item carries (types/renditionCodec.ts), minus a
        // tempo that is just the song default. #240: the barstock viewer's
        // key is chart form; normalize at the write site.
        rendition: projectForCarrier(
          stripCatalogTempo(
            { ...rendition, title: songTitle, concertKey: normalizeKeyToApi(rendition.concertKey) },
            catalogTempo ?? {},
          ),
          'setlistItem',
        ),
      });
    } catch (err) {
      console.error('Failed to add to setlist:', err);
      setError(describeSetlistWriteFailure(err, 'add'));
      setAddingToId(null);
      return;
    }
    const added = resolveAddedSetlist(setlistId, setlists, justCreated);
    if (added) {
      onAdded?.(added);
    }
    onClose();
  };

  const handleUpdateInPlace = async (setlist: Setlist, itemId: string) => {
    setError(null);
    setAddingToId(setlist.id);
    try {
      await updateItem(
        setlist.id,
        itemId,
        encodeSetlistItemPatch(
          projectForCarrier(
            stripCatalogTempo(
              { ...rendition, title: songTitle, concertKey: normalizeKeyToApi(rendition.concertKey) },
              catalogTempo ?? {},
            ),
            'setlistItem',
          ),
        ),
      );
    } catch (err) {
      console.error('Failed to update setlist item:', err);
      // The 'update' reason is a mid-sentence fragment (the viewer toast's
      // shape), so the modal wraps it in the same full sentence.
      const reason = describeSetlistWriteFailure(err, 'update').replace(/\.+$/, '');
      setError(`Couldn't update ${songTitle} in ${setlist.name}: ${reason}.`);
      setAddingToId(null);
      return;
    }
    onAdded?.({ id: setlist.id, name: setlist.name });
    onClose();
  };

  // Runs as the confirm dialog's onConfirm: a failed copy throws the full
  // sentence so the dialog stays open and shows it.
  const handleCopyToAdd = async (source: Setlist) => {
    setError(null);
    setAddingToId(source.id);
    let copiedId: string;
    try {
      copiedId = await duplicateSetlist(source.id);
    } catch (err) {
      console.error('Failed to copy setlist:', err);
      setAddingToId(null);
      throw new Error(describeSetlistWriteFailure(err, 'copy'));
    }
    await handleAddToSetlist(copiedId, { id: copiedId, name: copiedSetlistName(source.name) });
  };

  return (
    <>
    {/* #309: backdrop click dismisses, same pattern as #301's ChartOptionsModal
        — the inner panel stops propagation so clicks inside it never reach the
        backdrop. Escape comes from useDialogChrome's dialog stack (above). */}
    <div
      // No backdrop-blur (#1142): a blurred scrim at the top edge brings back
      // the system's blur under the status bar in the installed app.
      className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-panel border-2 border-line rounded-2xl w-full max-w-md overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-line flex justify-between items-center bg-surface">
          <h3 id={titleId} className="text-lg font-bold text-ink-strong">Add to Setlist</h3>
          <button onClick={onClose} className="p-2 hover:bg-surface-raised rounded-full transition-colors" aria-label="Close">
            <PiXBold className="text-ink-strong text-lg" />
          </button>
        </div>

        <div className="p-4">
          <p className="text-ink-muted mb-4">
            Adding <span className="text-ink-strong font-medium">{songTitle}</span> to...
          </p>

          {/* Create New Inline */}
          <form onSubmit={handleCreateSetlist} className="mb-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={newSetlistName}
                onChange={(e) => { setNewSetlistName(e.target.value); setError(null); }}
                placeholder="Create new setlist..."
                className="flex-1 min-w-0 bg-surface border-2 border-line rounded-none px-3 py-2 text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <button
                type="submit"
                disabled={!newSetlistName.trim() || creating}
                aria-label="Create setlist"
                className="bg-accent-press hover:bg-accent-strong disabled:opacity-50 disabled:cursor-not-allowed text-on-accent px-4 py-2 rounded-none font-medium transition-colors"
              >
                {creating ? '...' : <PiPlusBold />}
              </button>
            </div>
          </form>

          {error && (
            <p role="alert" className="-mt-2 mb-4 text-sm text-danger">{error}</p>
          )}

          {/* List */}
          <div className="max-h-60 overflow-y-auto space-y-2">
            {loading ? (
              <div className="text-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent mx-auto"></div>
              </div>
            ) : setlists.length === 0 ? (
              <div className="text-center py-8 text-ink-dim">
                No setlists found. Create one above!
              </div>
            ) : (
              setlists.map(setlist => {
                // Book-bound setlists (#207): membership is the book's — no manual adds.
                const mode = addToSetlistRowMode(setlist, user?.uid, currentSetlist);
                const bookBound = mode === 'book' && Boolean(setlist.sourceBook);
                const canCopyToAdd = mode === 'copy';
                const canAddDirectly = mode === 'add' || mode === 'update';
                return (
                  <button
                    key={setlist.id}
                    onClick={() => {
                      if (mode === 'update' && currentSetlist) void handleUpdateInPlace(setlist, currentSetlist.itemId);
                      else if (mode === 'add') void handleAddToSetlist(setlist.id);
                      else if (mode === 'copy') setPendingCopy(setlist);
                    }}
                    disabled={addingToId === setlist.id || mode === 'book'}
                    title={bookBound ? `This setlist follows the book ${setlist.sourceBook} — songs can't be added manually` : undefined}
                    className="w-full flex items-center justify-between p-3 bg-surface hover:bg-surface-raised disabled:opacity-40 disabled:cursor-not-allowed rounded-none transition-colors text-left group"
                  >
                    <div>
                      <div className="font-medium text-ink-strong">{setlist.name}</div>
                      {bookBound && (
                        <div className="text-xs text-ink-dim">tracks {setlist.sourceBook}</div>
                      )}
                      {mode === 'update' && (
                        <div className="text-xs text-ink-muted">Update {songTitle} here</div>
                      )}
                      {canCopyToAdd && (
                        <div className="text-xs text-ink-muted">{ADD_TO_SETLIST_COPY.copyRow}</div>
                      )}
                    </div>
                    {addingToId === setlist.id ? (
                      <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-accent"></div>
                    ) : canAddDirectly ? (
                      <PiPlusBold className="text-ink-muted group-hover:text-ink-strong transition-colors" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
    {/* A sibling of the backdrop, not inside it: a click in the dialog must not
        bubble to the backdrop's onClose. ConfirmDialog is z-[60], above this
        modal's z-50, and the dialog stack gives it Escape first. */}
    {pendingCopy && (
      <ConfirmDialog
        title={ADD_TO_SETLIST_COPY.copyTitle(pendingCopy.name, songTitle)}
        body={ADD_TO_SETLIST_COPY.copyBody(pendingCopy.name, songTitle)}
        confirmLabel={ADD_TO_SETLIST_COPY.copyConfirm}
        cancelLabel={ADD_TO_SETLIST_COPY.copyCancel}
        onConfirm={() => handleCopyToAdd(pendingCopy)}
        onClose={() => setPendingCopy(null)}
      />
    )}
    </>
  );
}
