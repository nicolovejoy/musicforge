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
  /** The chords on screen are the current catalog version's: the held copy is older and has no form file. */
  fromCurrentVersion: boolean;
  /** The version whose form is on screen when it stands in for the open chart's (a Groove Sync leader names it). */
  formVersion: string | undefined;
  lyrics: boolean;
  setLyrics: (on: boolean) => void;
}

interface Args {
  chartId: string | undefined;
  chartVersion: string | undefined;
  /** The versions whose form is tried, in order (chordsFormVersions of the open row). Used only when it starts
   *  with `chartVersion`; otherwise, and when absent, `chartVersion` alone is tried. */
  formVersions?: readonly string[];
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
  // The form held, the chart version it was opened for, and whether it is another version's form standing in.
  const [held, setHeld] = useState<{ form: CoreForm; version: string; standIn: boolean; formVersion: string } | null>(null);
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
      // The row's own version first; a later one is tried only when the one before has no form to read.
      // A form that is there but cannot be drawn ends the search.
      const listed = latest.current.formVersions;
      const versions = listed && listed[0] === version ? listed : [version];
      let form: CoreForm | null = null;
      let standIn = false;
      let formVersion = version;
      for (const tried of versions) {
        try {
          form = await readCoreForm(tried, latest.current.mirror ?? null, new AbortController().signal);
        } catch {
          form = null;
        }
        if (form) {
          standIn = tried !== version;
          formVersion = tried;
          break;
        }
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
        setHeld({ form, version, standIn, formVersion });
        latest.current.switchToDerivedChart(chart);
      } else if (!quiet) {
        latest.current.onUnavailable(copy.notAvailable);
      }
    })();
  }, [lyrics]);
  const open = useCallback(() => run(false), [run]);
  const openFromAddress = useCallback(() => run(true), [run]);

  // A form held for another chart yields no content: it is held with the chart version it was opened for
  // (a stand-in form carries another hash than the chart's), and chordsViewContent checks the form's own.
  // Projected once per change of its inputs, not on every render of App.
  const content = useMemo(() => {
    const form = held && held.version === chartVersion ? held.form : null;
    return chordsViewContent(form, viewer, form?.coreSha256, { lyrics });
  }, [held, viewer, chartVersion, lyrics]);
  const fromCurrentVersion = content !== null && !!held?.standIn;
  const formVersion = fromCurrentVersion ? held?.formVersion : undefined;
  return { available, busy, open, openFromAddress, content, fromCurrentVersion, formVersion, lyrics, setLyrics };
}
