import { useState, useMemo, useRef } from 'react';
import { PiPlusBold, PiTrashFill, PiMusicNotesFill, PiPencilSimpleFill, PiCopyBold, PiUploadSimpleFill } from 'react-icons/pi';
import { useAuth } from '@/contexts/AuthContext';
import { useSetlists } from '@/contexts/SetlistContext';
import { useGroups } from '@/contexts/GroupsContext';
import { jsonOnlyImportRefusal, parseInterchangeSetlist } from '@/utils/setlistInterchange';
import { importKeepOpen, importProgress } from '@/utils/bundleCopy';
import { bundleImportSummary } from '@/utils/bundleImport';
import { useBundleImport } from '@/hooks/useBundleImport';
import { describeSetlistWriteError, describeSetlistWriteFailure } from './setlistWriteErrorLogic';
import { firstSharedGroup, isSetlistOwner, partitionSetlists } from './rethink2bLogic';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Row } from './ui/Row';
import type { Setlist } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';
import { copiedSetlistName } from '@/utils/setlistNaming';
import { ConfirmDialog } from './ConfirmDialog';
import setlistsCopy from '@/content/setlists.json';
import { CREATE_BUTTON_LABEL, CREATE_BUTTON_NAME, HEADER_ACTION_CLASS, PAGE_TITLE_CLASS, SETLISTS_TITLE } from './setlistHeaderLogic';

// Duplicate's confirmation (spec 2026-11-05-copy-confirm-dialog-design.md).
const DUPLICATE_COPY = {
  title: (setlist: string) => `Duplicate ${setlist}?`,
  bodyOwned: (setlist: string) =>
    `A new setlist, "${copiedSetlistName(setlist)}", appears under Mine with the same songs and keys.`,
  bodyShared: (setlist: string) =>
    `A new setlist, "${copiedSetlistName(setlist)}", appears under Mine with the same songs and keys. It belongs to you; ${setlist} is not changed.`,
  confirm: 'Duplicate',
  cancel: 'Cancel',
  buttonLabel: 'Duplicate setlist',
  buttonTitle: 'Duplicate',
} as const;

/** Shown while the catalog is not freshly loaded: a zip import reads the shelf. */
const WAITING_FOR_CATALOG = 'Waiting for the catalog: a .musicforge.zip import checks which charts the catalog already has, so none is copied into your Drive by mistake.';

interface SetlistManagerProps {
  onSelectSetlist: (setlist: Setlist) => void;
  /** The merged catalog; bundle import reads the hosted holdings from it. */
  shelf: readonly SongSummary[];
  /**
   * The catalog's last fetch succeeded (status 'live'). While loading, or when
   * only a cached snapshot or nothing answered, the shelf may be empty or
   * stale: a zip import would miss hosted charts and copy them into Drive, so
   * it is held. A .json import does not read the shelf and is never held.
   */
  shelfReady: boolean;
}

export function SetlistManager({ onSelectSetlist, shelf, shelfReady }: SetlistManagerProps) {
  const [newSetlistName, setNewSetlistName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [isPending, setIsPending] = useState(false);

  const [importError, setImportError] = useState<string | null>(null);
  // A bundle with no setlist in it has nothing to open; say what it did instead.
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [zipImporting, setZipImporting] = useState(false);
  // #548: a failed create is shown in the create panel, not console-only.
  const [createError, setCreateError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { user } = useAuth();
  const { setlists, loading, subscriptionError, createSetlist, updateSetlist, deleteSetlist, duplicateSetlist, importSetlist } = useSetlists();
  const { groups } = useGroups();
  // The setlist whose Duplicate was tapped: its confirm dialog is open.
  const [pendingDuplicate, setPendingDuplicate] = useState<Setlist | null>(null);
  const importBundle = useBundleImport();

  // Map group IDs to names for displaying badges
  const groupNameMap = useMemo(() => {
    const map = new Map<string, string>();
    groups.forEach(g => map.set(g.id, g.name));
    return map;
  }, [groups]);

  const cancelCreate = () => {
    setIsCreating(false);
    setCreateError(null);
  };

  const handleCreate = async () => {
    if (!newSetlistName.trim() || !user) return;

    setCreateError(null);
    setIsPending(true);
    try {
      const id = await createSetlist(newSetlistName.trim());
      const created: Setlist = {
        id,
        name: newSetlistName.trim(),
        ownerId: user.uid,
        shares: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        items: [],
      };
      setNewSetlistName('');
      setIsCreating(false);
      onSelectSetlist(created);
    } catch (err) {
      console.error('Failed to create setlist:', err);
      setCreateError(describeSetlistWriteFailure(err, 'create'));
    } finally {
      setIsPending(false);
    }
  };

  const handleDelete = async (id: string) => {
    setIsPending(true);
    try {
      await deleteSetlist(id);
      setDeleteConfirm(null);
    } catch (err) {
      const message = describeSetlistWriteError(err, 'delete');
      if (message) { alert(message); }
      console.error('Failed to delete setlist:', err);
    } finally {
      setIsPending(false);
    }
  };

  const handleRename = async () => {
    if (!renaming || !renaming.name.trim()) return;

    setIsPending(true);
    try {
      await updateSetlist(renaming.id, { name: renaming.name.trim() });
      setRenaming(null);
    } catch (err) {
      const message = describeSetlistWriteError(err, 'rename');
      if (message) { alert(message); }
      console.error('Failed to rename setlist:', err);
    } finally {
      setIsPending(false);
    }
  };

  // Runs as the confirm dialog's onConfirm: a failure throws the full
  // sentence so the dialog stays open and shows it.
  const handleDuplicate = async (id: string) => {
    setIsPending(true);
    try {
      await duplicateSetlist(id);
    } catch (err) {
      console.error('Failed to duplicate setlist:', err);
      throw new Error(describeSetlistWriteFailure(err, 'copy'));
    } finally {
      setIsPending(false);
    }
  };

  /** A `.musicforge.zip`: charts into the user's Drive, then each setlist created (the one import path, useBundleImport). */
  const importZip = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { result, setlistNames: names } = await importBundle(bytes, {
      shelf,
      // The plan's steps, as before the device phase existed (on the render switch it ticks first).
      onProgress: (done, total, phase) => { if (phase !== 'device') setImportNotice(importProgress(done, total)); },
    });
    // Nothing to open, or charts the setlist wants that the bundle lacked:
    // stay on the list so the banner is seen (the new setlist is in the list;
    // its missing rows say where to get each chart).
    if (result.setlistIds.length === 0 || result.missing.length > 0) {
      setImportNotice(bundleImportSummary(result));
      return;
    }
    setImportNotice(null);
    onSelectSetlist({
      id: result.setlistIds[0],
      name: names[0],
      ownerId: user?.uid ?? '',
      shares: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [],
    });
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset input so the same file can be re-imported
    e.target.value = '';

    setImportError(null);
    setImportNotice(null);
    setIsPending(true);
    try {
      if (/\.zip$/i.test(file.name)) {
        if (!shelfReady) {
          setImportNotice(WAITING_FOR_CATALOG);
          return;
        }
        setZipImporting(true);
        try {
          await importZip(file);
        } finally {
          setZipImporting(false);
        }
        return;
      }
      const json = await file.text();
      const parsed = parseInterchangeSetlist(json);
      // Half a bundle imported on its own: the decision is in the parser's
      // module, this only shows what it says.
      const refusal = jsonOnlyImportRefusal(parsed);
      if (refusal) throw new Error(refusal);

      const id = await importSetlist(parsed.name, parsed.items);
      const created: Setlist = {
        id,
        name: parsed.name,
        ownerId: user?.uid ?? '',
        shares: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        items: [],
      };
      onSelectSetlist(created);
    } catch (err) {
      setImportNotice(null);
      setImportError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto">

        {/* Page title and the two actions. The actions give way to the create form while it is open. */}
        <div className={`${isCreating ? 'mb-4' : 'mb-6'} flex items-center justify-between gap-4`}>
          <h2 className={PAGE_TITLE_CLASS}>{SETLISTS_TITLE}</h2>
          {!isCreating && (
            <div className="flex shrink-0 gap-2">
              <Button
                onClick={() => setIsCreating(true)}
                aria-label={CREATE_BUTTON_NAME}
                size="sm"
                className={HEADER_ACTION_CLASS}
                variant="primary"
              >
                <PiPlusBold className="text-base" />
                <span>{CREATE_BUTTON_LABEL}</span>
              </Button>
              <Button
                onClick={() => fileInputRef.current?.click()}
                disabled={isPending}
                size="sm"
                className={HEADER_ACTION_CLASS}
                variant="secondary"
                title={setlistsCopy.importButtonTitle}
              >
                <PiUploadSimpleFill className="text-base" />
                <span>{setlistsCopy.importButtonLabel}</span>
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                data-testid="setlist-import-input"
                accept=".json,.musicforge.json,.zip,.musicforge.zip"
                onChange={handleImport}
                className="hidden"
              />
            </div>
          )}
        </div>

        {isCreating && (
          <div className="mb-6 flex flex-col gap-3 border border-line bg-surface p-4">
            <Input
              label="New setlist"
              type="text"
              value={newSetlistName}
              onChange={(e) => { setNewSetlistName(e.target.value); setCreateError(null); }}
              placeholder="Setlist name..."
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
                if (e.key === 'Escape') cancelCreate();
              }}
            />

            {createError && (
              <p role="alert" className="text-sm text-danger">{createError}</p>
            )}

            <div className="flex gap-2">
              <Button
                onClick={handleCreate}
                disabled={!newSetlistName.trim() || isPending}
                variant="action"
              >
                {isPending ? 'Creating...' : 'Create'}
              </Button>
              <Button
                onClick={cancelCreate}
                variant="secondary"
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Same hold as Export's "Waiting for your Google Drive list" (#697). */}
        {!shelfReady && !importNotice && (
          <p className="-mt-4 mb-4 text-xs text-ink-muted">Waiting for the catalog: .musicforge.zip import is held until it loads.</p>
        )}

        {importError && (
          <div className="mb-4 p-3 bg-danger-tint border border-danger-line text-danger text-sm">
            Import failed: {importError}
          </div>
        )}

        {importNotice && (
          <div role="status" className="mb-4 p-3 bg-surface border border-line text-ink-strong text-sm">
            {importNotice}
            {zipImporting && <p className="mt-1 text-xs text-ink-muted">{importKeepOpen}</p>}
          </div>
        )}

        {subscriptionError && (
          <div role="alert" className="mb-4 p-3 bg-danger-tint border border-danger-line text-danger text-sm">
            {subscriptionError}
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="flex justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent"></div>
          </div>
        )}

        {/* Empty State */}
        {!loading && setlists.length === 0 && (
          <div className="text-center py-12 text-ink-dim">
            <PiMusicNotesFill className="text-4xl mx-auto mb-3 opacity-50" />
            <p>No setlists yet</p>
            <p className="text-sm mt-1">Create a setlist</p>
          </div>
        )}

        {/* Setlist List */}
        {setlists.length > 0 && user && (
          <div className="space-y-6">
            {(['mine', 'shared'] as const).map((section) => {
              const lists = partitionSetlists(setlists, user.uid)[section];
              if (lists.length === 0) return null;
              return (
                <section key={section}>
                  <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-ink-muted">
                    {section === 'mine' ? 'Mine' : 'Shared with me'}
                  </h2>
                  <div>
            {lists.map((setlist) => (
              <Row key={setlist.id}>
                {renaming?.id === setlist.id ? (
                  <div className="flex-1 flex items-center gap-2">
                    <input
                      type="text"
                      value={renaming.name}
                      onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                      className="flex-1 px-3 py-1 bg-surface-raised border-2 border-line-strong rounded-none text-ink-strong focus:outline-none focus:border-accent-strong"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRename();
                        if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                    <button
                      onClick={handleRename}
                      disabled={!renaming.name.trim() || isPending}
                      className="px-3 py-1 bg-accent-strong hover:bg-accent-press disabled:bg-forge-500/50 rounded-none text-on-accent text-sm"
                    >
                      {isPending ? '...' : 'Save'}
                    </button>
                    <button
                      onClick={() => setRenaming(null)}
                      className="px-3 py-1 bg-surface-raised hover:bg-surface-active rounded-none text-ink-strong text-sm"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onSelectSetlist(setlist)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-ink-strong font-medium" title={setlist.name}>{setlist.name}</div>
                      <div className="text-ink-dim text-sm flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate">Updated {setlist.updatedAt.toLocaleDateString()}</span>
                        {firstSharedGroup(setlist) && groupNameMap.has(firstSharedGroup(setlist)!) && (
                          <Badge tone="accent" className="h-7 min-w-0 shrink-[999] text-xs">
                            <span className="min-w-0 truncate">Shared with {groupNameMap.get(firstSharedGroup(setlist)!)}</span>
                          </Badge>
                        )}
                      </div>
                    </button>

                    {isSetlistOwner(setlist, user.uid) && deleteConfirm === setlist.id ? (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleDelete(setlist.id)}
                          disabled={isPending}
                          className="px-3 py-1 bg-danger-strong hover:bg-danger-press rounded-none text-on-accent text-sm"
                        >
                          {isPending ? '...' : 'Delete'}
                        </button>
                        <button
                          onClick={() => setDeleteConfirm(null)}
                          className="px-3 py-1 bg-surface-raised hover:bg-surface-active rounded-none text-ink-strong text-sm"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      // Duplicate on every row; Rename and Delete owner-only.
                      <div className="flex items-center gap-1">
                        {isSetlistOwner(setlist, user.uid) && (
                          <button
                            onClick={() => setRenaming({ id: setlist.id, name: setlist.name })}
                            className="p-2 text-ink-dim hover:text-accent transition-colors"
                            aria-label="Rename setlist"
                            title="Rename"
                          >
                            <PiPencilSimpleFill />
                          </button>
                        )}
                        <button
                          onClick={() => setPendingDuplicate(setlist)}
                          disabled={isPending}
                          className="p-2 text-ink-dim hover:text-live disabled:opacity-50 transition-colors"
                          aria-label={DUPLICATE_COPY.buttonLabel}
                          title={DUPLICATE_COPY.buttonTitle}
                        >
                          <PiCopyBold />
                        </button>
                        {isSetlistOwner(setlist, user.uid) && (
                          <button
                            onClick={() => setDeleteConfirm(setlist.id)}
                            className="p-2 text-ink-dim hover:text-danger transition-colors"
                            aria-label="Delete setlist"
                            title="Delete"
                          >
                            <PiTrashFill />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </Row>
            ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {pendingDuplicate && (
          <ConfirmDialog
            title={DUPLICATE_COPY.title(pendingDuplicate.name)}
            body={
              isSetlistOwner(pendingDuplicate, user?.uid)
                ? DUPLICATE_COPY.bodyOwned(pendingDuplicate.name)
                : DUPLICATE_COPY.bodyShared(pendingDuplicate.name)
            }
            confirmLabel={DUPLICATE_COPY.confirm}
            cancelLabel={DUPLICATE_COPY.cancel}
            onConfirm={() => handleDuplicate(pendingDuplicate.id)}
            onClose={() => setPendingDuplicate(null)}
          />
        )}
    </div>
  );
}
