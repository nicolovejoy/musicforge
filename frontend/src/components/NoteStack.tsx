/**
 * NoteStack (#290) — the two note tiers, stacked and labelled.
 *
 * A song can carry two notes at once and they are different in kind: the
 * band's gig note ("skip the second chorus"), which lives on the setlist item
 * and is visible to everyone in the band, and your own private note, which
 * follows the song everywhere. Showing them unlabelled next to each other is
 * the exact ambiguity the three-tier model exists to remove
 * (docs/archive.md), so both are always labelled — including when
 * only one of them exists.
 *
 * Order and labels come from `gigNotesLogic`. The order remains shared with
 * the frozen native fixture; Web's "Setlist" label intentionally diverges
 * from that fixture's retained "Band" value.
 *
 * A tier whose node is null is omitted entirely, label and all. That is what
 * makes this safe to drop into a viewer that has no setlist context: pass
 * `band={null}` and the surface is exactly what it was before #290.
 */
import type { ReactNode } from 'react';
import { NOTE_TIER_LABELS, NOTE_TIER_ORDER, type NoteTier } from '@/services/gigNotesLogic';

interface NoteStackProps {
  /** The setlist gig note, or null when this song was not opened from a setlist. */
  band: ReactNode;
  /** The private per-user note. Null only where a note surface is inapplicable. */
  mine: ReactNode;
  className?: string;
  /**
   * The song this stack belongs to, rendered as a heading above the tier
   * captions. Omit at any call site where the surrounding UI already names
   * the song — SetlistViewer's row and BarstockViewer's chart header both do,
   * and repeating it there would be noise. Pass it only where a container
   * detaches the panel from that context, as the PDF viewer's note panel does
   * (portaled to `document.body` and pinned to the viewport edge — the #290
   * defect found in the 2026-08-16 smoke, where nothing on screen named the
   * song a floating note panel belonged to).
   */
  songTitle?: string;
}

export function NoteStack({ band, mine, className, songTitle }: NoteStackProps) {
  const nodes: Record<NoteTier, ReactNode> = { band, mine };
  const shown = NOTE_TIER_ORDER.filter((tier) => nodes[tier] != null);

  if (shown.length === 0) return null;

  return (
    <div className={`flex flex-col gap-2 print:hidden${className ? ` ${className}` : ''}`}>
      {songTitle && (
        <div data-note-stack-title className="text-sm font-medium text-ink-strong truncate">
          {songTitle}
        </div>
      )}
      {shown.map((tier) => (
        <div key={tier} data-note-tier={tier}>
          <div className="text-[0.65rem] uppercase tracking-wide text-ink-dim mb-0.5">
            {NOTE_TIER_LABELS[tier]}
          </div>
          {nodes[tier]}
        </div>
      ))}
    </div>
  );
}
