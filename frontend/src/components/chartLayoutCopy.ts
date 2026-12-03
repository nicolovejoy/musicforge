/**
 * Reader-facing strings for the Layout and Lyrics rows in Chart Options
 * (`ChartOptionsModal.tsx`, #987). A row label is also its radiogroup's
 * accessible name; each level name is its radio's accessible name.
 */
export const CHART_LAYOUT_COPY = {
  rowLabel: 'Layout',
  lyricsRowLabel: 'Lyrics',
  /** The leading radio of both rows: follow the preference until a choice is made. */
  myDefault: (current: string) => `My default (${current})`,
  levels: {
    spacious: 'Spacious',
    compact: 'Compact',
    extraCompact: 'Extra compact',
  },
  lyrics: {
    show: 'Show',
    hide: 'Hide',
  },
} as const;
