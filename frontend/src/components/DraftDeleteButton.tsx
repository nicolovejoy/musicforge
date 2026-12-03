import { PiTrashFill } from 'react-icons/pi';
import { armedDeleteLabel } from './draftDeleteCopyLogic';
import type { SongwriterDraft } from '@/types/songwriter';

/**
 * #449: the draft card's delete control. Two taps: the first arms it, the
 * second (inside the window useConfirmDelete keeps open) deletes. The armed
 * state is drawn as a filled danger button with text — the previous control
 * only changed its `title`, which never shows on touch, so on an iPad the
 * first tap looked like nothing happened. Same visual language as the armed
 * Delete in SetlistManager.
 *
 * #477: Drive-backed drafts delete into Drive's own Trash (restorable there
 * for 30 days), so the armed label names that instead of the generic
 * "delete" wording.
 */
export function DraftDeleteButton({
  armed,
  source,
  onArm,
  onDelete,
}: {
  armed: boolean;
  source: SongwriterDraft['source'];
  onArm: () => void;
  onDelete: () => void;
}) {
  const armedLabel = armedDeleteLabel(source);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (armed) onDelete();
        else onArm();
      }}
      aria-label={armed ? armedLabel : 'Delete draft'}
      className={`rounded-none transition-colors flex-shrink-0 flex items-center gap-1.5 ${
        armed
          ? 'px-3 py-2 bg-danger-strong hover:bg-danger-press text-on-accent text-sm'
          : 'p-2 text-ink-faint hover:text-danger hover:bg-danger-tint'
      }`}
    >
      <PiTrashFill className="text-sm" />
      {armed && <span>{armedLabel}</span>}
    </button>
  );
}
