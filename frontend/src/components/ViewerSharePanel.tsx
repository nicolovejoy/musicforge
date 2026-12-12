import { PiBroadcastFill, PiExportBold, PiUserFill, PiXBold } from 'react-icons/pi';
import { VIEWER_MENU_SURFACE, sharePanelPlace, type SharePanelAnchor } from '@/utils/viewerToolbarLogic';

export interface ViewerSharePanelProps {
  /** What it hangs off; the toolbar passes it (`sharePanelPlace`). */
  anchor: SharePanelAnchor;
  isLeading: boolean;
  /** The band being led, when leading. */
  leadingGroupName: string | null;
  followers: readonly string[];
  groups: readonly { id: string; name: string }[];
  onShare: (groupId: string) => void;
  onStop: () => void;
}

/**
 * The Groove Sync share panel both viewers hang off their Share button, or
 * off ⋯ when Share has folded into the menu (#340). Tagged data-share-menu
 * either way, so a viewer's outside-tap handler keeps it open while in use.
 * Near-opaque (VIEWER_MENU_SURFACE, ruled 2026-10-30): band names must read
 * over the notation. No backdrop-blur: at 95% white there is nothing to blur.
 * Renders only the panel; the caller decides when it shows and, through
 * `anchor`, which edge it opens from.
 */
export function ViewerSharePanel({ anchor, isLeading, leadingGroupName, followers, groups, onShare, onStop }: ViewerSharePanelProps) {
  return (
    <div data-share-panel data-share-menu className={`absolute top-full ${sharePanelPlace(anchor)} mt-1 viewer-floating-ink ${VIEWER_MENU_SURFACE} border-2 border-line-strong rounded-none shadow-xl overflow-hidden min-w-[200px] max-h-[300px] overflow-y-auto`}>
      <div className="px-3 py-2 border-b border-line text-xs text-ink-muted uppercase tracking-wide">
        {isLeading ? 'Groove Sync' : 'Share with Band'}
      </div>
      {isLeading && leadingGroupName ? (
        <>
          <div className="px-3 py-2 text-live text-sm flex items-center gap-2">
            <PiBroadcastFill className="animate-pulse" />
            <span>Sharing with {leadingGroupName}</span>
          </div>
          {followers.length > 0 && (
            <div className="px-3 py-2 border-t border-line">
              <div className="text-xs text-ink-muted mb-1">{followers.length} following</div>
              {followers.map((name, i) => (
                <div key={i} className="text-sm text-ink-hover flex items-center gap-2 py-0.5">
                  <PiUserFill className="text-xs text-ink-dim" />
                  {name}
                </div>
              ))}
            </div>
          )}
          <button
            onClick={onStop}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-danger hover:bg-black/20 transition-colors text-left border-t border-line"
          >
            <PiXBold />
            <span className="text-sm">Stop Sharing</span>
          </button>
        </>
      ) : (
        groups.map(group => (
          <button
            key={group.id}
            onClick={() => onShare(group.id)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-ink-strong hover:bg-black/20 transition-colors text-left"
          >
            <span className="text-sm truncate">{group.name}</span>
            <PiExportBold className="text-ink-muted flex-shrink-0" />
          </button>
        ))
      )}
    </div>
  );
}
