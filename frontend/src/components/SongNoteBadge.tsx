/**
 * The song note badge: a quiet mark over the chart that opens the whole note
 * on a tap.
 *
 * A song with a setlist note shows a 30 px round mark top left of the chart,
 * whether the toolbar shows or not. A tap opens a card with the note, 8 px
 * below the toolbar pill's bottom line at every width so the toolbar never
 * covers it (`BADGE_CARD_TOP_CLASS`); the mark stays. The card closes on its
 * Close button, on Escape (which then closes nothing else, and returns focus
 * to the mark), a second tap on the mark, a press anywhere outside the badge,
 * a song or setlist-item change, a change to the note's text, or the note
 * editor opening. The note never opens by itself (ruled 2026-12-18). Every
 * transition lives in `songNoteBadgeLogic`.
 *
 * READ-ONLY: editing stays in the note panel.
 *
 * It carries both tiers, the band's note for this setlist item above the
 * reader's own; only the band tier is wired (see the `mine` prop).
 *
 * The mark and the card take the toolbar pill's ember ink and border colour
 * (`.viewer-pill-ink`) on the pill's and the menus' white surfaces, so they
 * read the same over the white PDF page and the studio ground;
 * `songNoteBadgeContrast.test.ts` measures both.
 */
import { useEffect, useRef, useState } from 'react';
import { PiNoteFill, PiXBold } from 'react-icons/pi';
import { NoteWarningMark } from './NoteWarningMark';
import {
  BADGE_CARD_TOP_CLASS,
  BADGE_CARD_WIDTH,
  BADGE_CLOSE_LABEL,
  BADGE_EXPANDED_MAX_HEIGHT,
  INITIAL_BADGE_STATE,
  badgeContent,
  badgeIdentity,
  badgeMarkLabel,
  badgeSections,
  badgeSummary,
  badgeTierLabel,
  isBadgeContentEmpty,
  reduceBadge,
  showsNoteCard,
  type SongNoteBadgeEvent,
} from '@/services/songNoteBadgeLogic';
import { VIEWER_MENU_SURFACE, VIEWER_PILL_SURFACE } from '@/utils/viewerToolbarLogic';

/** The pill's border colour at 1 px; `VIEWER_PILL_BORDER` is the pill's 2 px. */
const BADGE_BORDER = 'border border-[var(--mf-pill-border)]';

interface SongNoteBadgeProps {
  /**
   * The band's gig note for the setlist item on screen. Null/empty outside a
   * setlist — a note about "this gig" has no meaning in Browse.
   */
  band?: string | null;
  /**
   * The reader's own private note.
   *
   * Wired to nothing on web today: #296 phase 1 hid the private ("Mine") tier
   * from every web render surface, and surfacing it HERE would resurrect it on
   * a surface with no editor behind it. The prop exists so wiring it is one
   * line if that decision is revisited.
   */
  mine?: string | null;
  /** Firestore document identity for the song — see `badgeIdentity`. */
  docId: string;
  /**
   * `setlistId/itemId`, or null outside a setlist. Scopes the badge to the
   * setlist ITEM so the same tune in two adjacent slots is two badges.
   */
  gigTargetKey?: string | null;
  /**
   * True while a note editor is open over this viewer. The badge hides and
   * comes back closed when the editor closes.
   */
  suppressed?: boolean;
  /**
   * N3: a note on this song is holding text the store refused. What the badge
   * shows is the stored note, i.e. not what was typed.
   */
  warned?: boolean;
}

export function SongNoteBadge({
  band,
  mine,
  docId,
  gigTargetKey,
  suppressed = false,
  warned = false,
}: SongNoteBadgeProps) {
  const content = badgeContent(band, mine);
  const sections = badgeSections(content);
  const identity = badgeIdentity(docId, gigTargetKey, content);

  const [state, setState] = useState(INITIAL_BADGE_STATE);
  const rootRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLButtonElement>(null);

  // Back to the mark on a new song, setlist item or note text, and when the
  // note editor opens. A render-phase adjustment rather than an effect: both
  // viewers reuse ONE badge across a setlist page-through, so an effect would
  // paint one frame of the previous song's open card over the new song.
  const [renderedIdentity, setRenderedIdentity] = useState(identity);
  if (renderedIdentity !== identity) {
    setRenderedIdentity(identity);
    setState(INITIAL_BADGE_STATE);
  } else if (suppressed && state.stage !== INITIAL_BADGE_STATE.stage) {
    setState(INITIAL_BADGE_STATE);
  }

  const open = showsNoteCard(state);

  // A press anywhere outside the badge closes the card. Capture phase on the
  // document, so it is seen before anything below can stop it; it neither
  // stops nor prevents the event, so the viewer still gets the press.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (root && e.target instanceof Node && root.contains(e.target)) return;
      setState((prev) => reduceBadge(prev, 'pressedOutside'));
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  // Escape with the card open closes the card and nothing else: the viewers
  // close themselves on Escape from a window listener, so this one sits in the
  // capture phase on the document and stops the press there. Focus goes back
  // to the mark, where the reader's keyboard was before the card opened.
  useEffect(() => {
    if (!open) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setState((prev) => reduceBadge(prev, 'escapePressed'));
      markRef.current?.focus();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [open]);

  if (suppressed || isBadgeContentEmpty(content)) return null;

  function send(event: SongNoteBadgeEvent) {
    setState((prev) => reduceBadge(prev, event));
  }

  /**
   * The chrome guard. Both viewers show their auto-hiding toolbar on a
   * window-level click or touch; a tap on the badge must not slide it in over
   * the music, so the badge keeps its own clicks and touches. A pointerdown is
   * left to bubble: the viewers' open menus (⋯, Share) close on a press outside
   * themselves from a document listener, and a press on the mark is one (one
   * floating surface at a time).
   */
  const stopTap = {
    onClick: (e: React.SyntheticEvent) => e.stopPropagation(),
    onTouchStart: (e: React.SyntheticEvent) => e.stopPropagation(),
  };

  return (
    <div
      ref={rootRef}
      data-testid="song-note-badge"
      data-badge-stage={state.stage}
      className="relative viewer-pill-ink text-ink-strong print:hidden"
      {...stopTap}
    >
      <button
        ref={markRef}
        type="button"
        onClick={() => send('markTapped')}
        aria-expanded={open}
        aria-label={badgeMarkLabel(content, warned)}
        className={`relative flex h-[30px] w-[30px] items-center justify-center rounded-full ${VIEWER_PILL_SURFACE} ${BADGE_BORDER}`}
      >
        <PiNoteFill className="text-[0.85rem]" />
        {warned && <NoteWarningMark />}
      </button>

      {open && (
        <div
          data-note-card
          className={`absolute left-0 rounded-2xl shadow-lg ${BADGE_CARD_TOP_CLASS} ${VIEWER_MENU_SURFACE} ${BADGE_BORDER}`}
          style={{ width: BADGE_CARD_WIDTH }}
        >
          {/* One scroll region around every block, and NOT inside a button: a
              click target wrapping a scroller makes a long note unscrollable. */}
          <div
            className="flex items-start gap-2 overflow-y-auto py-2.5 pl-3 pr-10"
            style={{ maxHeight: BADGE_EXPANDED_MAX_HEIGHT }}
            role="group"
            tabIndex={0}
            aria-label={badgeSummary(content, warned)}
          >
            {warned && <NoteWarningMark className="mt-0.5 shrink-0 text-[0.8rem] text-danger" />}
            <div className="flex min-w-0 flex-col gap-2.5">
              {sections.map((section) => (
                <div key={section.tier}>
                  {section.showsLabel && (
                    <div className="text-[0.6rem] font-semibold tracking-wider opacity-75">
                      {badgeTierLabel(section.tier)}
                    </div>
                  )}
                  <p className="whitespace-pre-wrap break-words text-[0.85rem] leading-snug">
                    {section.text}
                  </p>
                </div>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              send('closeTapped');
              // Back to the mark only when the keyboard closed it (a keyboard
              // click has detail 0). A pointer close leaves focus with the
              // browser, on body, where the pedal key sink takes it.
              if (e.detail === 0) markRef.current?.focus();
            }}
            aria-label={BADGE_CLOSE_LABEL}
            className="absolute right-1 top-1 flex h-[30px] w-[30px] items-center justify-center rounded-full"
          >
            <PiXBold className="text-[0.8rem]" />
          </button>
        </div>
      )}
    </div>
  );
}
