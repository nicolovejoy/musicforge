// The chords view of the open LilyPond chart: read its form file on demand (the
// device's copy, else the network), hold
// it, and hand the projected chart to the viewer. State and wiring only; the
// rules are in utils/chordsViewLogic.ts.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import copy from '@/content/chordsView.json';
import type { CoreForm } from '@/lib/coreForm';
import { readCoreForm } from '@/services/coreFormSource';
import type { ScoreMirror } from '@/storage/scoreMirror';
import {
  chordsViewChart, chordsViewContent, isChordsViewAvailable, isChordsViewForm,
} from '@/utils/chordsViewLogic';
import type { DerivedChart } from '@/utils/derivedChart';

export interface ChordsView {
  available: boolean;
  busy: boolean;
  open: () => void;
  /** A link asked for the chords view: if it cannot open, the PDF stays and nothing is said. */
  openFromAddress: () => void;
  content: string | null;
  lyrics: boolean;
  setLyrics: (on: boolean) => void;
}

interface Args {
  chartId: string | undefined;
  chartVersion: string | undefined;
  viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null;
  sheet: { songID?: string | null; composer?: string | null } | null;
  switchToDerivedChart: (chart: DerivedChart) => void;
  onUnavailable: (text: string) => void;
  /** The account's stored Lyrics choice (#1087); absent = on. */
  storedLyrics?: boolean;
  /** Called by setLyrics, after the state change, so the owner can store the choice. */
  onLyricsChange?: (on: boolean) => void;
  /** The device's store: a form held there opens with no network, and a fetched one is kept there. */
  mirror?: ScoreMirror | null;
}

export function useChordsView(args: Args): ChordsView {
  const { chartId, chartVersion, viewer } = args;
  const [held, setHeld] = useState<CoreForm | null>(null);
  const [busy, setBusy] = useState(false);
  // The reader's own choice this session; until then the account's stored one (which may arrive late).
  const [lyricsChoice, setLyricsChoice] = useState<boolean | null>(null);
  const lyrics = lyricsChoice ?? (args.storedLyrics ?? true);
  const busyRef = useRef(false);
  // The latest props, read when a fetch resolves: a closure from the click is stale by then.
  // Assigned at layout time, so a fetch resolving between a commit and its passive
  // effects already reads that commit's chart.
  const latest = useRef(args);
  useLayoutEffect(() => {
    latest.current = args;
  });

  const setLyrics = useCallback((on: boolean) => {
    setLyricsChoice(on);
    latest.current.onLyricsChange?.(on);
  }, []);

  const available = isChordsViewAvailable(chartId, chartVersion);

  // The one body of both opens. `quiet` only drops the "not available" notice.
  const run = useCallback((quiet: boolean) => {
    const version = latest.current.chartVersion;
    if (busyRef.current || !version || !isChordsViewAvailable(latest.current.chartId, version)) return;
    busyRef.current = true;
    setBusy(true);
    const stale = () => latest.current.chartVersion !== version || latest.current.viewer?.kind !== 'pdf';
    void (async () => {
      let form: CoreForm | null = null;
      try {
        form = await readCoreForm(version, latest.current.mirror ?? null, new AbortController().signal);
      } catch {
        form = null;
      }
      busyRef.current = false;
      setBusy(false);
      if (stale()) return;
      // A form the projection cannot draw is not available either: nothing is held.
      let chart: DerivedChart | null = null;
      if (form && isChordsViewForm(form)) {
        try {
          chart = chordsViewChart(form, latest.current.sheet ?? {}, { lyrics });
        } catch {
          chart = null;
        }
      }
      if (form && chart) {
        setHeld(form);
        latest.current.switchToDerivedChart(chart);
      } else if (!quiet) {
        latest.current.onUnavailable(copy.notAvailable);
      }
    })();
  }, [lyrics]);
  const open = useCallback(() => run(false), [run]);
  const openFromAddress = useCallback(() => run(true), [run]);

  // A form held for another chart yields no content: chordsViewContent checks its hash.
  // Projected once per change of its inputs, not on every render of App.
  const content = useMemo(
    () => chordsViewContent(held, viewer, chartVersion, { lyrics }),
    [held, viewer, chartVersion, lyrics],
  );
  return { available, busy, open, openFromAddress, content, lyrics, setLyrics };
}
