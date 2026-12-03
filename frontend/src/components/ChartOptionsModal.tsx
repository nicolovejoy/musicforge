import { choiceClasses } from '@/components/ui/choiceClasses';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  formatKey,
  type AvailableOptions,
  type ChartOptionsRegistry,
  type Instrument,
  type OptionDef,
  type WrapperPreset,
} from '@/types/catalog';
import { writtenKey } from '@/utils/writtenKey';
import { presetChipLabels, bestPresetIndex, applyPreset } from './presetsLogic';
import type { ChartRendition } from '@/types/chartRendition';
import { useUserProfile } from '@/contexts/UserProfileContext';
import {
  getPianoWhiteKeys,
  getPianoBlackKeys,
  normalizeKey,
  semitoneOffset,
} from './transposeLogic';
import {
  describeChoice,
  getChartOptionsRegistry,
  getOptionDef,
  optionLabel,
} from '@/services/chartOptionsRegistry';
import { isMinorKey, keyLabelForSong } from '@/utils/keyMode';
import { setPersonalRenderParams } from '@/services/api';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import { transposeOctave } from '@/utils/placement';
import { placementOctaveEnabled } from '@/config/flags';
import {
  buildRenditionPatch,
  layoutChoiceOf,
  lyricsChoiceOf,
  withLayoutChoice,
  withLyricsChoice,
  type ChartOptionsFormState,
  type LayoutChoice,
  type LyricsChoice,
} from './chartOptionsLogic';
import { PianoKeyGrid, type PianoKeyCell } from './PianoKeyGrid';
import { clampBpm, DEFAULT_BPM } from './metronomeReducer';
import { barstockKeyCells } from './barstockKeyCells';
import { ChartOptionsFrame } from './chartOptions/ChartOptionsFrame';
import { OctaveRow } from './chartOptions/OctaveRow';
import { clampOctave } from './chartOptions/octaveLogic';
import { TempoRow } from './chartOptions/TempoRow';
import { TimeSignatureRow } from './chartOptions/TimeSignatureRow';
import { ToggleRow } from './chartOptions/ToggleRow';
import { YourViewSection, type YourViewSettings } from './chartOptions/YourViewSection';
import { CHART_LAYOUT_COPY } from './chartLayoutCopy';
import { LAYOUT_PARAM_NAMES } from '@/utils/chartLayout';

interface ChartOptionsModalProps {
  songTitle: string;
  /** #223 Phase 1: songID-first per-song-prefs keying (preferred key). */
  songID?: string | null;
  /** The concert key of the arrangement currently open in the viewer. This
   *  is distinct from defaultConcertKey, which remains the catalog/Edition
   *  standard used for the marker and placement calculations. */
  currentConcertKey?: string;
  defaultConcertKey?: string;
  /** Optional. A LilyPond caller passes the player's instrument and the modal
   *  works out the written key itself. A BarStock caller passes none: the
   *  viewer draws written pitch when the setting and instrument say so (#197)
   *  and hands the result in as `barstock.writtenKey`, so there is one
   *  computation; the grid stays concert either way. */
  instrument?: Instrument;
  songRange?: { low: number; high: number } | null;
  availableOptions: AvailableOptions;
  /** Wrapper presets (#140 Part D) — chip row below the octave control. Empty/absent = no row. */
  presets?: WrapperPreset[];
  currentOctaveOffset?: number;
  /** Features plan 2026-09-25: the tempo currently applied to this song
   *  (viewer.rendition.tempoBpm). Seeds the tempo row. */
  currentTempoBpm?: number | null;
  /** The chart's catalog tempo; the seed when the rendition has none. */
  defaultTempoBpm?: number | null;
  /** Hydrate enabled toggles from a previous selection (e.g. setlist item params). */
  initialEnabledToggles?: Set<string>;
  /** Hydrate choice values from a previous selection. Overrides the per-choice defaults. */
  initialChoiceValues?: Record<string, string>;
  /** Hydrate explicit offs: option names stored as `false` (#987). Carried in the
   *  form so a rebuilt patch keeps them; the Layout and Lyrics rows write them. */
  initialExplicitOff?: Set<string>;
  /** False for instrumental Core files — suppresses the universal Hide lyrics toggle. */
  hasLyrics?: boolean;
  /** True for barstock songs — suppresses Hide lyrics (barstock has its own lyric flow). */
  isBarstock?: boolean;
  onClose: () => void;
  /** R-1f: canonical entry point. Every control applies immediately — the
   *  modal dispatches the rendition patch per change; the hook drives
   *  api.generatePDF and dispatches PDF_REFRESHED. Resolves when the chart
   *  has actually re-rendered so the modal can show progress/errors. */
  onUpdateRendition: (patch: Partial<ChartRendition>) => Promise<void>;
  /** BarStock mode. Presence switches the modal to the BarStock field set. */
  barstock?: {
    /** Chart-form, mode-carrying key currently shown, e.g. "Am", "Db". */
    viewKey: string;
    /** The chart's published key, chart form. */
    defaultKey: string;
    /** Called with a chart-form key. The modal closes first, as a LilyPond key tap does. */
    onKeyChange: (key: string) => void;
    timeSignature: string | null;
    /** #197: the key the chords are drawn in, chart form, set only while the
     *  viewer draws written pitch (a transposing instrument, the setting on,
     *  a chart with a Key: header). The grid stays concert; the label reads
     *  "Concert Key" and the caption gains "Written key: D (Concert C)". */
    writtenKey?: string;
  };
  /** Personal settings shown under "Your view". Never part of a rendition. */
  yourView?: YourViewSettings;
  /** Test-only: skip the registry fetch and inject a fixture directly. */
  registryOverride?: ChartOptionsRegistry;
  /** #660: docked beside the chart in a landscape split. The frame becomes a
   *  full-height right column with no scrim, and a key tap keeps the panel
   *  open (ruling 5): seeing the change land on the chart is the point. The
   *  centred modal still closes on a key tap. */
  docked?: boolean;
}

const LAYOUT_CHOICES: LayoutChoice[] = ['default', 'spacious', 'compact', 'extraCompact'];
const LYRICS_CHOICES: LyricsChoice[] = ['default', 'show', 'hide'];

const CATEGORY_ORDER: OptionDef['category'][] = ['chords', 'language', 'gender', 'structure'];
const CATEGORY_LABELS: Record<OptionDef['category'], string> = {
  chords: 'Chords',
  language: 'Lyrics',
  gender: 'Voice',
  structure: 'Structure',
};

/**
 * Pull the default value (first array element) for each choice option.
 */
function initialChoiceState(opts: AvailableOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, values] of Object.entries(opts.choices)) {
    if (values.length > 0) out[name] = values[0];
  }
  return out;
}

export function ChartOptionsModal({
  songTitle,
  songID,
  currentConcertKey,
  defaultConcertKey = 'c',
  instrument,
  songRange,
  availableOptions,
  presets,
  currentOctaveOffset = 0,
  currentTempoBpm,
  defaultTempoBpm,
  initialEnabledToggles,
  initialChoiceValues,
  initialExplicitOff,
  hasLyrics = true,
  isBarstock = false,
  onClose,
  onUpdateRendition,
  registryOverride,
  barstock,
  yourView,
  docked = false,
}: ChartOptionsModalProps) {
  // The LilyPond branch transposes here. The BarStock grid is always concert;
  // its written key, when the viewer draws one (#197), arrives ready-made in
  // `barstock.writtenKey`, so this stays 'C' for BarStock.
  const transposition = barstock ? 'C' : instrument?.transposition ?? 'C';
  const queryClient = useQueryClient();
  const {
    getPreferredKey,
    printNoteNames,
    setPrintNoteNames,
    multiMeasureChords,
    chartLayout: preferredLayout,
    hideLyricsPreference,
  } = useUserProfile();

  const [registry, setRegistry] = useState<ChartOptionsRegistry | null>(registryOverride ?? null);

  useEffect(() => {
    if (registryOverride) return;
    let cancelled = false;
    getChartOptionsRegistry().then((r) => {
      if (!cancelled) setRegistry(r);
    });
    return () => {
      cancelled = true;
    };
  }, [registryOverride]);

  // Tolerant (#275): the default key may arrive as 'am', 'Am' or 'A minor'.
  // In BarStock mode defaultConcertKey is chart form ("Am", "Db"), not lily
  // form, so none of the lily-form helpers may see it.
  const isMinor = barstock ? false : isMinorKey(defaultConcertKey);
  const whiteKeys = getPianoWhiteKeys();
  const blackKeys = barstock ? [] : getPianoBlackKeys(defaultConcertKey);
  const standardKeyNormalized = barstock ? '' : normalizeKey(defaultConcertKey);

  const storedPreference = barstock
    ? ''
    : getPreferredKey({ songID, title: songTitle }, defaultConcertKey);
  // The viewer has already resolved the arrangement it is displaying. That
  // must win over a per-song preference: a setlist item can legitimately be
  // open in G while the catalog and stored preference are C. Resolve an
  // enharmonic incoming key to the spelling used by this piano grid so it is
  // selected visually and non-key edits preserve the same pitch in their
  // rendition patch.
  const initialKey = barstock
    ? ''
    : currentConcertKey === undefined
    ? (storedPreference.endsWith('m') ? storedPreference.slice(0, -1) : storedPreference)
    : (() => {
      const currentKeyNormalized = normalizeKey(currentConcertKey);
      return [...whiteKeys, ...blackKeys]
        .filter((key): key is NonNullable<typeof key> => key !== null)
        .find((key) => normalizeKey(key.value) === currentKeyNormalized)?.value
        ?? currentKeyNormalized;
    })();

  const [selectedConcertKey, setSelectedConcertKey] = useState(initialKey);
  const [octaveOffset, setOctaveOffset] = useState(currentOctaveOffset);
  const [enabledToggles, setEnabledToggles] = useState<Set<string>>(
    () => new Set(initialEnabledToggles ?? []),
  );
  // Seeded once on mount, like the toggles. The Layout and Lyrics rows write it.
  const [explicitOff, setExplicitOff] = useState<Set<string>>(() => new Set(initialExplicitOff ?? []));
  // Each choice's default (its first value). A preset tap puts a choice that
  // only a sibling preset sets back here, and preset matching reads it (#1054).
  const choiceDefaults = useMemo(() => initialChoiceState(availableOptions), [availableOptions]);
  const [choiceValues, setChoiceValues] = useState<Record<string, string>>(() => ({
    ...initialChoiceState(availableOptions),
    ...(initialChoiceValues ?? {}),
  }));
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tempo row (features plan 2026-09-25): seeded once on mount like every
  // other control; the commit rules live in TempoRow.
  const initialTempo = clampBpm(currentTempoBpm ?? defaultTempoBpm ?? DEFAULT_BPM);

  // BarStock time signature: a rendition field like tempo, so it goes through
  // onUpdateRendition as a raw patch and bypasses the form runner. Local state
  // so the radio updates at once.
  const [timeSig, setTimeSig] = useState<string | null>(barstock?.timeSignature ?? null);

  // Placement octave (Edition + Overlay, Phase 2c) — default-off flag, read once
  // on mount. When on, tapping a key adopts the Edition's nearest-pitch staff
  // octave (carrying the user's nudge); when off the octave holds constant.
  // The recompute lives in the key-tap handler (not an effect) because one-click
  // keys must build their patch synchronously from the adopted value.
  const placementOn = useMemo(() => placementOctaveEnabled(), []);

  // ---------------------------------------------------------------------
  // One-click apply: every control change fires a re-render immediately.
  // A coalescing runner serializes in-flight updates — while one render is
  // in flight, further changes just replace the latest desired form state,
  // and the runner applies the newest state once the current one settles.
  // This keeps PDF_REFRESHED ordered (never an older render landing last).
  // ---------------------------------------------------------------------
  const latestFormRef = useRef<ChartOptionsFormState | null>(null);
  const runningRef = useRef(false);
  // The hook recreates onUpdateRendition when viewer state changes mid-flight;
  // the runner loop reads the freshest one through this ref. Updated in an
  // effect (never during render); applyForm only runs from event handlers,
  // which always fire after effects have committed.
  const onUpdateRenditionRef = useRef(onUpdateRendition);
  useEffect(() => {
    onUpdateRenditionRef.current = onUpdateRendition;
  }, [onUpdateRendition]);

  const applyForm = (form: ChartOptionsFormState) => {
    latestFormRef.current = form;
    if (runningRef.current) return;
    runningRef.current = true;
    setIsGenerating(true);
    setError(null);
    void (async () => {
      let lastError: unknown = null;
      while (latestFormRef.current) {
        const next = latestFormRef.current;
        latestFormRef.current = null;
        try {
          await onUpdateRenditionRef.current(buildRenditionPatch(next, { isMinor, presets, choiceDefaults }));
          lastError = null;
        } catch (err) {
          lastError = err;
        }
      }
      runningRef.current = false;
      setIsGenerating(false);
      setError(
        lastError === null
          ? null
          : lastError instanceof Error
          ? lastError.message
          : 'Update failed',
      );
      queryClient.invalidateQueries({ queryKey: ['cachedKeys', songTitle] });
    })();
  };

  const currentForm = (): ChartOptionsFormState => ({
    concertKey: selectedConcertKey,
    octaveOffset,
    enabledToggles,
    explicitOff,
    choiceValues,
  });

  // Key tap: apply + close in one click, like the barstock picker and the iOS
  // sheet. The re-render continues in the background via the hook; a failure
  // there logs (and holds the viewer on the old chart) rather than reopening.
  //
  // #302: the close comes FIRST and is unconditional — a key tap is the user's
  // own action, never an accidental dismissal, so it must not run through (or
  // ever grow a dependency on) the isGenerating guard that protects the
  // backdrop and the X button. Closing before the apply also keeps the close
  // structurally independent of anything the apply path does now or later
  // (dispatches, synchronous prefixes of the async runner, in-flight
  // coalescing). Both orders batch into one React flush today; the order is
  // the invariant, not a behavior change.
  //
  // #660 ruling 5: docked beside the chart, the panel stays open across key
  // taps — the whole page is in view, so the change is watched as it lands.
  const handleKeySelect = (value: string) => {
    let nextOctave = octaveOffset;
    if (placementOn && value !== selectedConcertKey) {
      nextOctave = clampOctave(
        transposeOctave(selectedConcertKey, value, octaveOffset, defaultConcertKey, presets),
      );
    }
    if (!docked) onClose();
    setSelectedConcertKey(value);
    setOctaveOffset(nextOctave);
    applyForm({ ...currentForm(), concertKey: value, octaveOffset: nextOctave });
  };

  // Octave / preset / toggle / choice changes apply immediately but keep the
  // modal open — multi-toggle sessions shouldn't need reopening.
  const handleOctaveNudge = (delta: number) => {
    const next = clampOctave(octaveOffset + delta);
    if (next === octaveOffset) return;
    setOctaveOffset(next);
    applyForm({ ...currentForm(), octaveOffset: next });
  };

  const handlePresetClick = (preset: WrapperPreset) => {
    const next = applyPreset(preset, { enabledToggles, explicitOff, choiceValues }, presets, choiceDefaults);
    // selectedConcertKey is the major-letter portion; the patch re-adds the
    // 'm' via isMinor. Strip a trailing 'm' on the preset key so the piano-key
    // buttons resolve to the right element. A preset carries its own authored
    // octave, so no nearest-pitch recompute happens here.
    const majorOnly = next.concertKey.endsWith('m')
      ? next.concertKey.slice(0, -1)
      : next.concertKey;
    setSelectedConcertKey(majorOnly);
    setOctaveOffset(next.octaveOffset);
    setEnabledToggles(next.enabledToggles);
    setExplicitOff(next.explicitOff);
    setChoiceValues(next.choiceValues);
    // The patch and the modal's state carry the same sets, so the next change
    // from any control does not bring back an explicit off this click removed.
    applyForm({
      concertKey: majorOnly,
      octaveOffset: next.octaveOffset,
      enabledToggles: next.enabledToggles,
      explicitOff: next.explicitOff,
      choiceValues: next.choiceValues,
    });
  };

  const toggleHandler = (name: string) => {
    const next = new Set(enabledToggles);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setEnabledToggles(next);
    applyForm({ ...currentForm(), enabledToggles: next });
  };

  // Layout and Lyrics (#987) are three-state: 'default' follows the personal
  // preference (the names are absent from the rendition); a level, Show or Hide
  // is an explicit choice stored as `true` or `false`. Both go through applyForm
  // like every other control.
  const sets = { enabledToggles, explicitOff };
  const layoutChoice = layoutChoiceOf(sets);
  const lyricsChoice = lyricsChoiceOf(sets);

  const sameSet = (a: Set<string>, b: Set<string>) =>
    a.size === b.size && [...a].every((n) => b.has(n));

  // A re-tap of the checked radio changes nothing: send no patch. For Layout
  // the true names are compared as well as the choice, so a stored set that is
  // not canonical for its level (only `noSectionBreaks` true, which reads as
  // Extra compact) still normalizes when its displayed level is tapped, while a
  // phase 2 Compact (two true names, no `false` name) stays untouched.
  const handleLayoutSelect = (choice: LayoutChoice) => {
    const next = withLayoutChoice(sets, choice);
    if (choice === layoutChoice && sameSet(next.enabledToggles, enabledToggles)) return;
    setEnabledToggles(next.enabledToggles);
    setExplicitOff(next.explicitOff);
    applyForm({ ...currentForm(), enabledToggles: next.enabledToggles, explicitOff: next.explicitOff });
  };

  const handleLyricsSelect = (choice: LyricsChoice) => {
    if (choice === lyricsChoice) return;
    const next = withLyricsChoice(sets, choice);
    setEnabledToggles(next.enabledToggles);
    setExplicitOff(next.explicitOff);
    applyForm({ ...currentForm(), enabledToggles: next.enabledToggles, explicitOff: next.explicitOff });
  };

  const handleChoiceSelect = (optionName: string, value: string) => {
    const next = { ...choiceValues, [optionName]: value };
    setChoiceValues(next);
    applyForm({ ...currentForm(), choiceValues: next });
  };

  // A tempo commit sends ONLY `{ tempoBpm }`, never the full form. The form
  // patch always carries `options` built from choiceValues, which
  // initialChoiceState seeds with every choice's first value. A catalog open's
  // rendition has no options, so a full-form tempo commit would count as an
  // options change: it would regenerate the PDF and write default choices to
  // the setlist item. It bypasses the coalescing runner on purpose: the runner
  // keeps only the latest FORM, and `currentForm()` never carries tempoBpm —
  // so a form patch queued behind a tempo commit can never revert it. (Fix
  // round 1: an earlier version had `currentForm()` re-assert the last
  // committed tempo, which meant a queued form patch could ship a stale
  // tempoBpm and undo a commit made while it was in flight. UPDATE_RENDITION
  // merges a patch over the prior rendition, so omitting tempoBpm from form
  // patches preserves whatever tempo was last committed.)
  const applyTempoPatch = (tempoBpm: number) => {
    setError(null);
    onUpdateRenditionRef.current({ tempoBpm }).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Update failed');
    });
  };

  const handleTimeSignature = (value: string) => {
    if (value === timeSig) return;
    setTimeSig(value);
    setError(null);
    onUpdateRenditionRef.current({ timeSignature: value }).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Update failed');
    });
  };

  // BarStock key tap: close first (as a LilyPond key tap does; stays open when
  // docked, #660), then hand the chart-form key to the viewer. Never a
  // rendition patch.
  const handleBarstockKeySelect = (value: string) => {
    if (!docked) onClose();
    barstock?.onKeyChange(value);
  };

  const togglesByCategory = useMemo(() => {
    if (!registry) return [];
    // hideLyrics became universal post-92c357d3 — it is the Lyrics row below
    // (#987: My default, Show, Hide), not a per-song switch. Filter it out here
    // so any stale catalog entries that still list it as a per-song toggle don't
    // double-render. The three layout
    // variables (#987) are filtered the same way, and this filter is the only
    // thing keeping them off the screen as three raw switches: the registry
    // route and catalog rows pass Wrappers/options.json through unfiltered.
    // Filtering songToggles also keeps them out of the `unknown` group below.
    const layoutNames: readonly string[] = LAYOUT_PARAM_NAMES;
    const songToggles = availableOptions.toggles.filter(
      (t) => t !== 'hideLyrics' && !layoutNames.includes(t),
    );
    const groups = CATEGORY_ORDER.map((cat) => ({
      category: cat,
      toggles: songToggles.filter((t) => getOptionDef(registry, t)?.category === cat),
    })).filter((g) => g.toggles.length > 0);

    const known = new Set(groups.flatMap((g) => g.toggles));
    const unknown = songToggles.filter((t) => !known.has(t));
    if (unknown.length > 0) {
      groups.push({ category: 'structure', toggles: unknown });
    }
    return groups;
  }, [registry, availableOptions.toggles]);

  const showLyricsRow = hasLyrics !== false && !isBarstock && !barstock;
  const showLayoutRow = !isBarstock && !barstock;

  // printNoteNames is a per-user global setting. Surface a contextual switch
  // here only when it was on when the modal opened, so a cluttered chart can
  // drop note names without a trip to Settings (#140). Captured once — with
  // live-apply the persisted pref flips immediately, and the row must not
  // vanish mid-session (the user may want to flip it back).
  const [showNoteNamesRowAtOpen] = useState(printNoteNames);
  const showNoteNamesRow = showNoteNamesRowAtOpen && !barstock;
  const showYourView = !!yourView || showNoteNamesRow;
  const [noteNamesOn, setNoteNamesOn] = useState(printNoteNames);

  const handleNoteNamesToggle = () => {
    const next = !noteNamesOn;
    setNoteNamesOn(next);
    // Sync the api render-param holder synchronously so THIS re-render
    // reflects the change (the profile→effect→holder path is async).
    setPersonalRenderParams(personalRenderParamsFrom({
      printNoteNames: next,
      multiMeasureChords,
      chartLayout: preferredLayout,
      hideLyrics: hideLyricsPreference,
    }));
    applyForm(currentForm());
    // Persist the global preference; if it fails the holder still carries the
    // session value and the next profile load reconciles.
    void setPrintNoteNames(next).catch(() => {});
  };

  const choiceEntries = useMemo(
    () => Object.entries(availableOptions.choices),
    [availableOptions.choices],
  );

  const effectiveKey = isMinor ? `${selectedConcertKey}m` : selectedConcertKey;

  // Visible chip text for the Presets row; twins that differ only in hideLyrics
  // get ", No Lyrics" so they read differently. Display only: the engraved
  // subtitle still comes from presetChipLabel via currentPresetLabel.
  const presetChipTexts = useMemo(() => presetChipLabels(presets ?? []), [presets]);
  // #1054: one chip lights, the best match, never every chip at the key.
  // A chip lights only when tapping it would leave the chart as drawn (layout
  // aside); My default lyrics resolve through the profile's Hide lyrics setting,
  // read live from useUserProfile like the Lyrics row's "My default" label.
  const currentPresetIndex = bestPresetIndex(
    presets,
    { concertKey: effectiveKey, octaveOffset, enabledToggles, explicitOff, choiceValues },
    choiceDefaults,
    hideLyricsPreference,
  );

  const writtenKeyCaption = (written: string, concertKey: string) =>
    `${formatKey(written)} (Concert ${formatKey(concertKey)})`;

  const getWrittenKeyDisplay = (concertKey: string) => {
    // #397: one spelling rule everywhere. No C short-circuit needed — at
    // interval 0 writtenKey is the identity for canonical roots. The only
    // caller is already gated on transposition !== 'C' (see below), so this
    // helper never needs to handle the C case itself.
    return writtenKeyCaption(writtenKey(concertKey, transposition), concertKey);
  };

  const keyCell = (keyObj: { value: string; label: string }): PianoKeyCell => {
    const offset = semitoneOffset(defaultConcertKey, keyObj.value);
    return {
      value: keyObj.value,
      label: keyLabelForSong(keyObj.label, defaultConcertKey),
      isSelected: selectedConcertKey === keyObj.value,
      isStandard: normalizeKey(keyObj.value) === standardKeyNormalized,
      ambitus: songRange
        ? { low: songRange.low + offset, high: songRange.high + offset }
        : null,
      // #764: the value stays major-form lily ('g'); the staff spells by the
      // song's mode ('gm' on a minor song).
      spellingKey: isMinor ? `${keyObj.value}m` : keyObj.value,
    };
  };

  const barstockCells = barstock ? barstockKeyCells(barstock.viewKey, barstock.defaultKey) : null;

  return (
    <ChartOptionsFrame songTitle={songTitle} isGenerating={isGenerating} error={error} onClose={onClose} docked={docked}>
        {barstock ? (
          <div className="mb-6">
            {/* #197: the grid is concert whatever is drawn; "Concert Key" is
                the LilyPond branch's word for the same situation. */}
            <label className="block text-sm text-ink-muted mb-2">{barstock.writtenKey ? 'Concert Key' : 'Key'}</label>
            <PianoKeyGrid
              blackKeys={barstockCells!.blackKeys}
              whiteKeys={barstockCells!.whiteKeys}
              onSelect={handleBarstockKeySelect}
              showClefGlyph={false}
            />
            <p className="text-xs text-ink-dim mt-2 text-center">
              Published key: {barstockCells!.publishedKey}
            </p>
            {barstock.writtenKey && (
              <p className="text-xs text-ink-dim mt-1 text-center">
                Written key: {writtenKeyCaption(barstock.writtenKey, barstock.viewKey)}
              </p>
            )}
          </div>
        ) : (
          // Key Selection — one click applies and closes (iOS/barstock parity)
          <div className="mb-6">
            <label className="block text-sm text-ink-muted mb-2">
              {transposition === 'C' ? 'Key' : 'Concert Key'}
              {isMinor && <span className="text-orange-400 ml-1">(Minor)</span>}
              {songRange && <span className="text-ink-dim ml-2">(range shown)</span>}
            </label>
            <PianoKeyGrid
              blackKeys={blackKeys.map((keyObj) => (keyObj ? keyCell(keyObj) : null))}
              whiteKeys={whiteKeys.map(keyCell)}
              onSelect={handleKeySelect}
              showClefGlyph={!!songRange}
            />
            {transposition !== 'C' && (
              <p className="text-xs text-ink-dim mt-2">
                Written key: {getWrittenKeyDisplay(effectiveKey)}
              </p>
            )}
          </div>
        )}

        {!barstock && <OctaveRow octaveOffset={octaveOffset} onNudge={handleOctaveNudge} />}

        <TempoRow initialTempo={initialTempo} onCommit={applyTempoPatch} />

        {barstock && <TimeSignatureRow value={timeSig} onChange={handleTimeSignature} />}

        {/* Presets (#140 Part D) — one-tap key/octave/options combos from
            Eric's wrappers. Applies immediately; options a sibling preset sets
            go back to their defaults, options no preset mentions stay as the
            user set them (#1054). Placed after the octave
            control to match the iOS sheet order. */}
        {!barstock && presets && presets.length > 0 && (
          <div className="mb-6">
            <label className="block text-xs text-ink-dim mb-1.5 uppercase tracking-wide">
              Presets
            </label>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset, i) => {
                const isCurrent = i === currentPresetIndex;
                return (
                  <button
                    key={`${preset.subtitle}-${i}`}
                    onClick={() => handlePresetClick(preset)}
                    aria-pressed={isCurrent}
                    className={`px-2.5 py-1 text-xs rounded-none border-2 transition-all ${
                      choiceClasses(isCurrent)
                    }`}
                  >
                    {presetChipTexts[i]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Lyrics (#987) — universal, three-state: My default follows the personal
            Hide lyrics setting until Show or Hide is picked. Replaces the old
            Hide lyrics switch (post-92c357d3). */}
        {showLyricsRow && (
          <div className="mb-6">
            <label className="block text-xs text-ink-dim mb-1.5 uppercase tracking-wide">
              {CHART_LAYOUT_COPY.lyricsRowLabel}
            </label>
            <div role="radiogroup" aria-label={CHART_LAYOUT_COPY.lyricsRowLabel} className="grid grid-cols-3 gap-1">
              {LYRICS_CHOICES.map((choice) => {
                const isOn = lyricsChoice === choice;
                return (
                  <button
                    key={choice}
                    type="button"
                    role="radio"
                    aria-checked={isOn}
                    onClick={() => handleLyricsSelect(choice)}
                    className={`py-1.5 text-sm rounded-none border-2 transition-all ${choiceClasses(isOn)}`}
                  >
                    {choice === 'default'
                      ? CHART_LAYOUT_COPY.myDefault(
                          hideLyricsPreference ? CHART_LAYOUT_COPY.lyrics.hide : CHART_LAYOUT_COPY.lyrics.show,
                        )
                      : CHART_LAYOUT_COPY.lyrics[choice]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Layout (#987) — one row for the three layout variables, which never
            show as three separate switches. Same radio pattern as the Time row;
            the leading My default radio follows the personal Layout setting. */}
        {showLayoutRow && (
          <div className="mb-6">
            <label className="block text-xs text-ink-dim mb-1.5 uppercase tracking-wide">
              {CHART_LAYOUT_COPY.rowLabel}
            </label>
            <div role="radiogroup" aria-label={CHART_LAYOUT_COPY.rowLabel} className="grid grid-cols-2 gap-1">
              {LAYOUT_CHOICES.map((choice) => {
                const isOn = layoutChoice === choice;
                return (
                  <button
                    key={choice}
                    type="button"
                    role="radio"
                    aria-checked={isOn}
                    onClick={() => handleLayoutSelect(choice)}
                    className={`py-1.5 text-sm rounded-none border-2 transition-all ${choiceClasses(isOn)}`}
                  >
                    {choice === 'default'
                      ? CHART_LAYOUT_COPY.myDefault(CHART_LAYOUT_COPY.levels[preferredLayout])
                      : CHART_LAYOUT_COPY.levels[choice]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Choices */}
        {!barstock && choiceEntries.length > 0 && (
          <div className="mb-6 space-y-3">
            {choiceEntries.map(([optionName, values]) => {
              return (
                <div key={optionName}>
                  <label className="block text-xs text-ink-dim mb-1.5 uppercase tracking-wide">
                    {registry ? optionLabel(registry, optionName) : optionName}
                  </label>
                  <div className="grid grid-cols-2 gap-1">
                    {values.map((value) => {
                      const isOn = choiceValues[optionName] === value;
                      const label = registry
                        ? describeChoice(registry, optionName, value)
                        : value;
                      return (
                        <button
                          key={value}
                          onClick={() => handleChoiceSelect(optionName, value)}
                          aria-pressed={isOn}
                          className={`py-1.5 text-sm rounded-none border-2 transition-all ${
                            choiceClasses(isOn)
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Toggles */}
        {!barstock && togglesByCategory.length > 0 && (
          <div className="mb-6">
            {togglesByCategory.map((group) => (
              <div key={group.category} className="mb-3">
                <label className="block text-xs text-ink-dim mb-1.5 uppercase tracking-wide">
                  {CATEGORY_LABELS[group.category]}
                </label>
                <div className="space-y-1">
                  {group.toggles.map((name) => (
                    <ToggleRow
                      key={name}
                      label={registry ? optionLabel(registry, name) : name}
                      on={enabledToggles.has(name)}
                      onToggle={() => toggleHandler(name)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Your view — personal settings. Nothing here ever enters a
            ChartRendition or calls onUpdateRendition; it is not applyForm. */}
        {showYourView && (
          <YourViewSection
            noteNames={showNoteNamesRow ? { on: noteNamesOn, onToggle: handleNoteNamesToggle } : undefined}
            yourView={yourView}
          />
        )}
    </ChartOptionsFrame>
  );
}
