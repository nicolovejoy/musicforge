/**
 * Reader-facing strings for the SongForge title field (#984,
 * `SongwriterView.tsx`). `fieldLabel` is also the field's accessible name.
 */
export const SONGFORGE_TITLE_COPY = {
  fieldLabel: 'Title',
  placeholder: 'Name this chart',
  /** Shown above the editor while the text has no `Title:` line. */
  noTitleLine: 'This chart has no title. Type one in the Title field above.',
} as const;
