/**
 * Reader-facing strings for the Settings "Chart Viewing Options" sheet
 * (`ChartOptionsSheet.tsx`): the scope note, the written-pitch row (#197), and
 * the Layout and Hide lyrics rows (#987), including the Groove Sync subline
 * under Layout. The older rows keep their inline text
 * (least change when each row was added). A new row's strings go here, not in
 * the component.
 */
export const CHART_VIEWING_COPY = {
  /** The note above the rows. Layout's one exception (a Groove Sync leader's
   *  layout rides the live share) is not here: it is the subline under the
   *  Layout row, `layoutGrooveSyncNote` below. */
  scopeNote:
    'These options apply to you only. They don’t affect your bandmates, and they aren’t stored on setlists.',
  writtenPitch: {
    /** Row label; also the toggle's accessible name. */
    label: "Show chord charts in my instrument's key",
    subline:
      'Chord symbols on BarStock charts move to the written key for a B♭ or E♭ instrument. Setlists and bandmates keep the concert key.',
    /** Settings-page summary segments, shown only for a transposing instrument. */
    summaryOn: 'Written pitch',
    summaryOff: 'Concert pitch',
  },
  /** The lower-case numerals row (Notation, after written pitch). */
  lowercaseMinorNumerals: {
    /** Row label; also the switch's accessible name. */
    label: 'Lowercase numerals for minor chords',
    subline:
      'When a chart shows chords as numerals, minor and diminished chords read iim7 and viidim. Major chords stay uppercase.',
  },
  /** #987: the Layout row reuses CHART_LAYOUT_COPY for its label and levels;
   *  only the Settings-page summary segments live here. Spacious has none. */
  layoutSummary: {
    compact: 'Compact layout',
    extraCompact: 'Extra compact layout',
  },
  /** #987: the subline under the Layout row, the one exception to the scope
   *  note: a Groove Sync leader's layout rides the live share (and nowhere else). */
  layoutGrooveSyncNote:
    'While you share a chart with your band in Groove Sync, they get your Layout so pages turn together.',
  hideLyrics: {
    /** Row label; also the switch's accessible name. */
    label: 'Hide lyrics',
    /** Settings-page summary segment, shown only when the preference is on. */
    summary: 'Lyrics hidden',
  },
} as const;
