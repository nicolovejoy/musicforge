// Render on device, Task 3.2 (the prefetch wiring owed from Phase 2b): which
// of a setlist's Drive-held LilyPond rows this device engraves here. True only
// while the render switch is on and the score mirror holds the row's score
// (`drv:<fileId>`) with the Include set that score names: the same condition
// renderChart's mirror path needs. Off the switch, or with no mirror, the
// predicate is always false and the mirror is never read.
//
// The snapshot is loaded when the setlist opens and whenever the switch, the
// mirror or the setlist's Drive rows change; renderChart still decides at
// render time, so a stale snapshot costs only a prefetch, never a wrong chart.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { mirrorKeyOf, type ScoreMirror } from '@/storage/scoreMirror';
import type { SongSummary } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';
import { driveFileIdOf } from '@/types/chartRef';
import { routeRow, type StandInContext } from './setlistRowLogic';

function driveFileOf(entry: SongSummary): string | null {
  return entry.ly_file_id ?? driveFileIdOf(entry.song_id);
}

/** The mirror keys among `fileIds` whose score is a LilyPond score with its Include set held. */
async function engravableKeys(mirror: ScoreMirror, fileIds: readonly string[]): Promise<Set<string>> {
  const heads = new Set((await mirror.listHeads()).map((h) => h.key));
  const includeHeld = new Map<string, boolean>();
  const keys = new Set<string>();
  for (const fileId of fileIds) {
    const key = mirrorKeyOf({ id: fileId });
    if (!heads.has(key)) continue;
    const score = await mirror.getScore(key);
    if (!score || score.form !== 'lilypond' || !score.includeVersion) continue;
    let held = includeHeld.get(score.includeVersion);
    if (held === undefined) {
      held = (await mirror.getInclude(score.includeVersion)) !== undefined;
      includeHeld.set(score.includeVersion, held);
    }
    if (held) keys.add(key);
  }
  return keys;
}

export function useEngravesHere(
  items: readonly SetlistItem[],
  catalog: readonly SongSummary[],
  driveListed: boolean,
  /** The reader's own chart of the song for a row they do not hold (chart import Phase 3, Part B), as the row's open finds it. */
  standIn?: StandInContext,
): (entry: SongSummary) => boolean {
  const switchOn = useRenderSwitch();
  const mirror = useScoreMirror();
  const live = switchOn && mirror !== null;

  // The setlist's render rows, as a stable string so a Firestore re-emission
  // of the same items does not reread the mirror.
  const fileIdsKey = useMemo(() => {
    if (!live) return '';
    const ids = new Set<string>();
    for (const item of items) {
      if (item.isSetBreak) continue;
      const route = routeRow(item, catalog, undefined, { driveListed, standIn });
      const id = route.route === 'render' ? driveFileOf(route.entry) : null;
      if (id) ids.add(id);
    }
    return [...ids].sort().join('\n');
  }, [live, items, catalog, driveListed, standIn]);

  const [snapshot, setSnapshot] = useState<{ mirror: ScoreMirror; fileIdsKey: string; keys: ReadonlySet<string> } | null>(null);

  useEffect(() => {
    if (!switchOn || !mirror || fileIdsKey === '') return;
    let cancelled = false;
    engravableKeys(mirror, fileIdsKey.split('\n'))
      .then((keys) => { if (!cancelled) setSnapshot({ mirror, fileIdsKey, keys }); })
      .catch((err: unknown) => { console.warn('Could not read the score mirror for prefetch:', err); });
    return () => { cancelled = true; };
  }, [switchOn, mirror, fileIdsKey]);

  // Only a snapshot taken from this mirror, for these rows, while the switch is on.
  const keys = live && snapshot?.mirror === mirror && snapshot.fileIdsKey === fileIdsKey ? snapshot.keys : null;
  return useCallback((entry: SongSummary) => {
    if (!keys) return false;
    const id = driveFileOf(entry);
    return id !== null && keys.has(mirrorKeyOf({ id }));
  }, [keys]);
}
