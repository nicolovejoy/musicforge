// Rows for the printable setlist (#204) — the band-facing artifact of the
// setlist data. v1 carries order/key/BPM/notes; intros/outros wait on #196.

import type { SongSummary } from '@/types/catalog';
import { formatKey } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';
import { resolveItemKey } from '@/types/setlist';
import { isTransposable } from '@/types/songFormat';
import { resolveCatalogEntry } from './catalogResolve';
import { tempoBadge } from './setlistTempo';

export type PrintRow =
  | {
      kind: 'song';
      /** 1-based song number; set breaks don't consume a number. */
      number: number;
      title: string;
      /** Display-formatted concert key (item override, else catalog default). */
      key: string | null;
      /** Effective BPM (item override, else catalog default). */
      bpm: number | null;
      bpmIsOverride: boolean;
      notes: string | null;
    }
  | { kind: 'break' };

/** Items are taken in stored (manual) order — the gig order. */
export function buildPrintRows(
  items: SetlistItem[],
  catalog: readonly SongSummary[],
): PrintRow[] {
  const rows: PrintRow[] = [];
  let number = 0;
  for (const item of items) {
    if (item.isSetBreak) {
      rows.push({ kind: 'break' });
      continue;
    }
    number += 1;
    const entry = resolveCatalogEntry(catalog, item);
    // A chart with nothing to transpose (an uploaded PDF) has no key: its
    // summary's default_key is a placeholder, never printed.
    const defaultKey = entry && isTransposable(entry.format) ? entry.default_key : null;
    const concertKey = resolveItemKey(item) ?? defaultKey;
    const badge = tempoBadge(item, entry?.tempo_bpm ?? null);
    const notes = item.notes?.trim();
    rows.push({
      kind: 'song',
      number,
      title: entry?.title ?? item.songTitle,
      key: concertKey ? formatKey(concertKey) : null,
      bpm: badge?.bpm ?? null,
      bpmIsOverride: badge?.hasOverride ?? false,
      notes: notes ? notes : null,
    });
  }
  return rows;
}
