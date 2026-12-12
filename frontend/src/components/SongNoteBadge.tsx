/**
 * The floating note badge — a note you can read WITHOUT opening anything
 * (#288/#290, badge v3; iOS parity with `SongNoteBadge` in SongNoteView.swift).
 *
 * The affordances that hold a song's notes both disappear exactly while you are
 * reading the music. The PDF viewer's toolbar auto-hides after two seconds, so
 * its filled-in note icon — the only sign a note existed — is invisible for the
 * whole time you are playing. The barstock viewer renders its note block inside
 * the scrolling chart, so it scrolls off the moment you are past the first
 * system. Nico's words after the first iOS smoke: "when viewing a PDF, you have
 * no visibility to the note being there."
 *
 * This is a small chip pinned over the chart that says what the note actually
 * is, then gets out of the way on its own. It opens showing a couple of lines,
 * collapses to a plain icon after `BADGE_AUTO_COLLAPSE_MS`, and offers two
 * controls — a disclosure twiddle toggling clamped/full, and a zip-left
 * shrinking to the pill. Every transition lives in `songNoteBadgeLogic`; this
 * component owns only the clock and the pixels, which is what makes the
 * timer-only-from-untouched rule testable.
 *
 * READ-ONLY by design: the badge is a reminder, not a second editor. Editing
 * stays where it was (the PDF toolbar's note button, the barstock viewer's
 * inline block), so a control that also resizes itself can never be the thing
 * that opens a text box over the music.
 *
 * Since #290 it carries BOTH tiers — the band's note for this setlist item
 * above the reader's own, in the same order the editor stacks them, each block
 * labelled whenever the pair appears together. On web today only the band tier
 * is wired (see the `mine` prop's note), so in practice this is a band-note
 * chip; the machinery is here so the private tier is one prop away if #296 is
 * decided the other way.
 *
 * Styling departs from iOS's fixed orange because web's accent has to work over
 * two very different grounds — white sheet music in the PDF viewer, a dark
 * chart surface in the barstock viewer. `ground` picks the accent tier that
 * clears WCAG AA against each; `songNoteBadgeContrast.test.ts` measures the
 * rendered selection so a future token sweep cannot silently dim this.
 */
import { useEffect, useLayoutEffect, useState } from 'react';
import { PiArrowLineLeftBold, PiCaretDownBold, PiCaretRightBold, PiNoteFill } from 'react-icons/pi';
import { NoteWarningMark } from './NoteWarningMark';
import {
  BADGE_AUTO_COLLAPSE_MS,
  BADGE_EXPANDED_MAX_HEIGHT,
  INITIAL_BADGE_STATE,
  badgeClockKey,
  badgeContent,
  badgeIdentity,
  badgePillLabel,
  badgeSections,
  badgeSummary,
  badgeTierLabel,
  isBadgeContentEmpty,
  noteLineLimit,
  reduceBadge,
  scrollsNoteText,
  showsNoteText,
  twiddlePointsDown,
  type SongNoteBadgeEvent,
} from '@/services/songNoteBadgeLogic';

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
   * from every web render surface (see the comments at PDFViewer.tsx:25 and
   * BarstockViewer.tsx:44), and surfacing it HERE would resurrect it on a
   * surface with no editor behind it — read-only text the reader could not
   * change or clear. The prop exists so wiring it is one line if that decision
   * is revisited, and so the badge's logic stays honest parity with iOS, where
   * both tiers are live.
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
   * True while a note editor is open over this viewer. The badge hides (it
   * would otherwise sit beside the panel redrawing itself on every autosave)
   * and its clock stands down until the editor closes.
   */
  suppressed?: boolean;
  /**
   * N3: a note on this song is holding text the store refused. The badge is the
   * surface that matters most for this, because it is the one thing still on
   * screen while you read the music — and what it is SHOWING is the stored
   * note, i.e. not what was typed.
   */
  warned?: boolean;
  /**
   * What the badge sits on. `light` = the PDF viewer's white page, `dark` = the
   * barstock viewer's chart surface. Picks the accent tier with the contrast,
   * NOT a theme concern — the PDF page is white in every theme.
   */
  ground: 'light' | 'dark';
  /**
   * Told whether the badge is showing its text (clamped or expanded) rather
   * than its icon or nothing. The viewers place the box from it
   * (`viewerNoteBadgePlace`): on a phone an open note sits below the toolbar
   * pill. Called before paint, so the badge never draws a frame in the old place.
   */
  onOpenChange?: (open: boolean) => void;
}

export function SongNoteBadge({
  band,
  mine,
  docId,
  gigTargetKey,
  suppressed = false,
  warned = false,
  ground,
  onOpenChange,
}: SongNoteBadgeProps) {
  const content = badgeContent(band, mine);
  const sections = badgeSections(content);
  const identity = badgeIdentity(docId, gigTargetKey, content);

  const [state, setState] = useState(INITIAL_BADGE_STATE);

  // Reset is keyed to identity ALONE: the badge reopens clamped when the song
  // is reopened or either note's content changes, and NOT merely because the
  // editor was opened and closed.
  //
  // A render-phase adjustment rather than an effect. Both viewers reuse ONE
  // badge across a setlist page-through, so an effect would paint one frame of
  // the previous song's badge state over the new song — the same class of stale
  // frame #309 left behind, and the house pattern here (GigNote's
  // `renderedTarget`) is this one.
  const [renderedIdentity, setRenderedIdentity] = useState(identity);
  if (renderedIdentity !== identity) {
    setRenderedIdentity(identity);
    setState(INITIAL_BADGE_STATE);
  }

  // The view drives the clock; the reducer decides whether the tick still means
  // anything. A pending timeout is cleared on the way out where it can be, but
  // it is allowed to fire and be ignored — `reduceBadge` swallows the tick once
  // anything has been tapped, which is what makes a stale timer harmless.
  //
  // Keyed on clockKey (identity + suppressed), so the three seconds restart
  // when the badge becomes something the reader can actually see again, rather
  // than from their last keystroke inside the editor.
  const clockKey = badgeClockKey(identity, suppressed);
  useEffect(() => {
    if (suppressed) return;
    const timer = setTimeout(() => {
      setState((prev) => reduceBadge(prev, 'autoCollapseElapsed'));
    }, BADGE_AUTO_COLLAPSE_MS);
    return () => clearTimeout(timer);
    // Deliberately NOT keyed on the badge's own state, and deliberately not
    // guarded by `shouldArmAutoCollapse` here. Depending on state would re-arm
    // the clock on the very taps that are supposed to disarm it — a reader who
    // collapses the badge back to clamped would start a fresh three seconds —
    // and the guard is redundant at this point anyway: the effect only runs on
    // a clockKey change, and identity's render-phase reset has just put the
    // state back to `clamped`/untouched. Letting the tick fire and be swallowed
    // is the design: `reduceBadge` is the one thing that decides whether an
    // elapsed clock still means anything.
  }, [clockKey, suppressed]);

  const open = !suppressed && !isBadgeContentEmpty(content) && showsNoteText(state);
  useLayoutEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  if (suppressed || isBadgeContentEmpty(content)) return null;

  function send(event: SongNoteBadgeEvent) {
    setState((prev) => reduceBadge(prev, event));
  }

  /**
   * The chrome guard.
   *
   * The PDF viewer shows its auto-hiding toolbar on any window-level click or
   * touch (`handleInteraction`, PDFViewer.tsx), and the barstock viewer's
   * scroll container has handlers of its own. A twiddle tap that also slid the
   * toolbar in over the music is exactly the regression the iOS device smoke
   * caught — iOS needs a callback for it, because a SwiftUI Button does not
   * consume the container's `simultaneousGesture`. The DOM does give us real
   * propagation control, so here the guard is simply not letting the tap out:
   * one wrapper, all three event families, rather than a callback the viewers
   * would have to remember to pass.
   */
  const stopTap = {
    onClick: (e: React.SyntheticEvent) => e.stopPropagation(),
    onPointerDown: (e: React.SyntheticEvent) => e.stopPropagation(),
    onTouchStart: (e: React.SyntheticEvent) => e.stopPropagation(),
  };

  // Fully transparent fill, stroke only (Nico, after the first iOS device
  // smoke: a material backing "looked like a solid block sitting over the
  // music"). The chart stays readable straight through the badge.
  // The PDF sheet stays literal white inside the Studio viewer. Pin its
  // badge to Paper's pressed ember: inherited accent-press would become
  // Studio's light ember and lose contrast against that white sheet.
  const accent = ground === 'light' ? 'text-[#8A3D1E]' : 'text-accent';
  const stroke = ground === 'light' ? 'border-[#8A3D1E]/40' : 'border-accent-line';

  const summary = badgeSummary(content, warned);
  const lineLimit = noteLineLimit(state, sections.length);

  if (!showsNoteText(state)) {
    return (
      <div className="print:hidden" data-testid="song-note-badge" data-badge-stage="pill" {...stopTap}>
        <button
          type="button"
          onClick={() => send('toggleTapped')}
          // 30px is the tap target iOS settled on for these controls; without a
          // background fill nothing else implies it.
          className={`relative flex h-[30px] w-[30px] items-center justify-center rounded-full border ${stroke} ${accent} transition-colors`}
          aria-label={badgePillLabel(content, warned)}
        >
          <PiNoteFill className="text-[0.85rem]" />
          {warned && <NoteWarningMark />}
        </button>
      </div>
    );
  }

  return (
    <div
      className={`flex max-w-[340px] items-start gap-3 rounded-2xl border px-2 py-1 print:hidden ${stroke} ${accent}`}
      data-testid="song-note-badge"
      data-badge-stage={state.stage}
      {...stopTap}
    >
      {/* The twiddle: › closed, ⌄ open. Standard disclosure orientation,
          derived from the stage so it always agrees with what a tap does. */}
      <button
        type="button"
        onClick={() => send('toggleTapped')}
        className="flex h-[30px] w-[30px] shrink-0 items-center justify-center"
        aria-label={twiddlePointsDown(state) ? 'Show less of the note' : 'Show the whole note'}
      >
        {twiddlePointsDown(state) ? (
          <PiCaretDownBold className="text-[0.8rem]" />
        ) : (
          <PiCaretRightBold className="text-[0.8rem]" />
        )}
      </button>

      {/* N3, on the open chip: beside the text rather than overlaid on a
          control, because here there is no single icon to badge and a mark
          floating over prose would read as punctuation. Top-aligned with the
          first line, which is where the eye already is. */}
      {warned && <NoteWarningMark className="mt-2 shrink-0 text-[0.8rem] text-danger" />}

      {scrollsNoteText(state) ? (
        // Capped, not unbounded: a long note scrolls inside the badge rather
        // than growing into a panel over the staff. ONE scroll region around
        // both blocks, not one each, and deliberately NOT inside a button — a
        // click target wrapping a scroller is how the iOS v2 badge made long
        // notes unscrollable.
        <div
          className="min-w-0 flex-1 overflow-y-auto py-1.5"
          style={{ maxHeight: BADGE_EXPANDED_MAX_HEIGHT }}
          aria-label={summary}
        >
          <div className="flex flex-col gap-2.5">
            {sections.map((section) => (
              <Block key={section.tier} label={section.showsLabel ? badgeTierLabel(section.tier) : null} text={section.text} lineLimit={null} />
            ))}
          </div>
        </div>
      ) : (
        // Clamped text is tappable as a bigger target for the same toggle the
        // twiddle performs — one button over both blocks, because the blocks
        // are not separately actionable (the badge is read-only).
        <button
          type="button"
          onClick={() => send('toggleTapped')}
          className="min-w-0 flex-1 py-1.5 text-left"
          aria-label={summary}
          title="Tap to read the whole note"
        >
          <div className="flex flex-col gap-1.5">
            {sections.map((section) => (
              <Block key={section.tier} label={section.showsLabel ? badgeTierLabel(section.tier) : null} text={section.text} lineLimit={lineLimit} />
            ))}
          </div>
        </button>
      )}

      {/* Zip-left: out of the way, down to the pill. Reversible — the pill tap
          brings the note back (unlike the iOS v2 x, which had no way back
          inside the same viewing). */}
      <button
        type="button"
        onClick={() => send('zipTapped')}
        className="flex h-[30px] w-[30px] shrink-0 items-center justify-center"
        aria-label="Collapse the note to an icon"
      >
        <PiArrowLineLeftBold className="text-[0.75rem]" />
      </button>
    </div>
  );
}

/**
 * One tier's block.
 *
 * The label is drawn here rather than reusing `NoteStack`: that component is
 * styled for a panel's chrome (`text-ink-dim` on a solid surface) and would be
 * invisible over white sheet music, where this badge lives. The label TEXT
 * still comes from `gigNotesLogic` via `badgeTierLabel`, so the two surfaces
 * cannot end up calling the same tier different things.
 */
function Block({
  label,
  text,
  lineLimit,
}: {
  label: string | null;
  text: string;
  lineLimit: number | null;
}) {
  return (
    <div>
      {label && (
        <div className="text-[0.6rem] font-semibold tracking-wider opacity-75" data-note-tier-label={label}>
          {label}
        </div>
      )}
      <p
        className="whitespace-pre-wrap break-words text-[0.8rem] leading-snug"
        // Tailwind's line-clamp utilities are static classes; the limit here is
        // a value from the reducer (2 alone, 1 when both tiers stack), so it
        // goes on as a style rather than a generated class name that the
        // production build would purge.
        style={
          lineLimit == null
            ? undefined
            : {
                display: '-webkit-box',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: lineLimit,
                overflow: 'hidden',
              }
        }
        data-note-line-clamp={lineLimit ?? 'none'}
      >
        {text}
      </p>
    </div>
  );
}
