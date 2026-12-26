import { useId } from 'react';
import { choiceClasses } from '@/components/ui/choiceClasses';
// #410 A1: the Settings-level Chart Viewing Options, in two groups. Notation:
// print note names (#140C), chords on change (#524), and BarStock chords in
// the player's written pitch (#197, shown only for a B♭ or E♭ instrument; its
// strings are in chartViewingCopy.ts). Listen with (#328). Which buttons sit in
// the chart toolbar is no longer a setting: the row is fixed.
//
// NOTE: the chart viewer's key chip carries aria-label="Chart Options"
// (PDFViewer.tsx) and six e2e specs select it by that exact name — nothing in
// this file may be a button with that accessible name.
import { useUserProfile } from '@/contexts/UserProfileContext';
import { getInstrumentById } from '@/types/catalog';
import { ToggleSwitch } from '../ToggleSwitch';
import { CHART_VIEWING_COPY } from './chartViewingCopy';
import { CHART_LAYOUT_COPY } from '../chartLayoutCopy';
import type { ChartLayout } from '@/utils/chartLayout';
import { LISTEN_SERVICES } from '@/utils/listenLink';
import { SettingsSheet } from './SettingsSheet';
import { AppearanceRow } from './AppearanceRow';

export function ChartOptionsSheet({ onClose }: { onClose: () => void }) {
  const {
    profile,
    printNoteNames, setPrintNoteNames,
    multiMeasureChords, setMultiMeasureChords,
    barstockWrittenPitch, setBarstockWrittenPitch,
    lowercaseMinorNumerals, setLowercaseMinorNumerals,
    listenService, setListenService,
    chartLayout, setChartLayout,
    hideLyricsPreference, setHideLyricsPreference,
  } = useUserProfile();
  // #197: a C instrument reads concert pitch whatever the setting says, so
  // the row is only offered when it would change something.
  const transposition = profile?.instrument ? getInstrumentById(profile.instrument)?.transposition : undefined;
  const transposes = transposition !== undefined && transposition !== 'C';
  const layoutNoteId = useId();

  return (
    <SettingsSheet title="Chart Viewing Options" onClose={onClose}>
      {/* The name and this note carry the whole distinction from the per-song
          "Chart Options" modal (ChartOptionsModal.tsx, opened from the viewer's
          key chip). That one holds the rendition — key, octave, voicings — and
          IS shared: stored on setlist items, sent through Groove Sync. Nothing
          in this sheet enters a ChartRendition or a setlist. Verified, not
          assumed: a Groove Sync follower renders with its own instrument and
          clef (GrooveSyncFollower.tsx) and its own personal params merge in
          inside api.generatePDF. The one exception (#987) is stated as a
          subline under the Layout row, not in this note: while leading, the
          leader's resolved Layout rides the live share as `layout`
          (PDFViewer.tsx), and a follower renders with it while following
          (followerRenderParams); it is stored nowhere else. Hide lyrics stays
          personal on both sides. */}
      <p className="text-xs text-ink-muted px-1">{CHART_VIEWING_COPY.scopeNote}</p>

      <h4 className="text-xs uppercase tracking-wide text-ink-muted px-1">Notation</h4>

      <label className="flex items-center justify-between p-4 bg-surface rounded-none border-2 border-line cursor-pointer select-none">
        <span className="text-sm text-ink-hover">Print note names above the staff</span>
        <ToggleSwitch
          checked={!!printNoteNames}
          onChange={setPrintNoteNames}
          ariaLabel="Print note names above the staff"
        />
      </label>

      <label className="flex items-center justify-between gap-4 p-4 bg-surface rounded-none border-2 border-line cursor-pointer select-none">
        <span>
          <span className="block text-sm text-ink-hover">Show chord symbols only when the chord changes</span>
          <span className="block text-xs text-ink-muted mt-1">
            Repeated chords are only printed once.
          </span>
        </span>
        <ToggleSwitch
          checked={!!multiMeasureChords}
          onChange={setMultiMeasureChords}
          ariaLabel="Show chord symbols only when the chord changes"
        />
      </label>

      {transposes && (
        <label className="flex items-center justify-between gap-4 p-4 bg-surface rounded-none border-2 border-line cursor-pointer select-none">
          <span>
            <span className="block text-sm text-ink-hover">{CHART_VIEWING_COPY.writtenPitch.label}</span>
            <span className="block text-xs text-ink-muted mt-1">
              {CHART_VIEWING_COPY.writtenPitch.subline}
            </span>
          </span>
          <ToggleSwitch
            checked={barstockWrittenPitch}
            onChange={setBarstockWrittenPitch}
            ariaLabel={CHART_VIEWING_COPY.writtenPitch.label}
          />
        </label>
      )}

      <label className="flex items-center justify-between gap-4 p-4 bg-surface rounded-none border-2 border-line cursor-pointer select-none">
        <span>
          <span className="block text-sm text-ink-hover">{CHART_VIEWING_COPY.lowercaseMinorNumerals.label}</span>
          <span className="block text-xs text-ink-muted mt-1">
            {CHART_VIEWING_COPY.lowercaseMinorNumerals.subline}
          </span>
        </span>
        <ToggleSwitch
          checked={lowercaseMinorNumerals}
          onChange={setLowercaseMinorNumerals}
          ariaLabel={CHART_VIEWING_COPY.lowercaseMinorNumerals.label}
        />
      </label>

      {/* #987: the player's own layout and lyrics defaults for LilyPond
          charts. Like every row here they never enter a ChartRendition; the
          per-song Chart Options modal can override them for one chart. */}
      <div className="p-4 bg-surface rounded-none border-2 border-line">
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm text-ink-hover">{CHART_LAYOUT_COPY.rowLabel}</span>
          <div
            className="flex flex-wrap gap-1 justify-end"
            role="radiogroup"
            aria-label={CHART_LAYOUT_COPY.rowLabel}
            aria-describedby={layoutNoteId}
          >
            {(Object.keys(CHART_LAYOUT_COPY.levels) as ChartLayout[]).map(level => (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={chartLayout === level}
                onClick={() => setChartLayout(level)}
                className={`px-3 py-1.5 text-sm border-2 transition-colors ${
                  choiceClasses(chartLayout === level)
                }`}
              >
                {CHART_LAYOUT_COPY.levels[level]}
              </button>
            ))}
          </div>
        </div>
        <p id={layoutNoteId} className="text-xs text-ink-muted mt-2">
          {CHART_VIEWING_COPY.layoutGrooveSyncNote}
        </p>
      </div>

      <label className="flex items-center justify-between p-4 bg-surface rounded-none border-2 border-line cursor-pointer select-none">
        <span className="text-sm text-ink-hover">{CHART_VIEWING_COPY.hideLyrics.label}</span>
        <ToggleSwitch
          checked={hideLyricsPreference}
          onChange={setHideLyricsPreference}
          ariaLabel={CHART_VIEWING_COPY.hideLyrics.label}
        />
      </label>

      <h4 className="text-xs uppercase tracking-wide text-ink-muted px-1">Listen with</h4>

      <div className="flex items-center justify-between p-4 bg-surface rounded-none border-2 border-line">
        <div className="flex gap-1" role="radiogroup" aria-label="Listen with">
          {LISTEN_SERVICES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={listenService === id}
              onClick={() => setListenService(id)}
              className={`px-3 py-1.5 text-sm border-2 transition-colors ${
                choiceClasses(listenService === id)
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* #563 Appearance: last, and a device preference rather than an account
          one (utils/theme.ts, localStorage; it says so itself). Like every
          other block here it never enters a ChartRendition. */}
      <AppearanceRow />
    </SettingsSheet>
  );
}
