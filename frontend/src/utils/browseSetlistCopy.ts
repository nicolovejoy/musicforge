// Reader-facing strings for making a setlist from the songs Browse shows (#943).
// Kept out of BrowseNewSetlist.tsx and browseSetlistLogic.ts.

/** The button in Browse's filter and sort row. `count` is the number of rows on screen. */
export const newSetlistFromShown = (count: number): string =>
  count === 1 ? 'New setlist from this song' : `New setlist from these ${count} songs`;

/** The accessible name and placeholder of the name field. */
export const NEW_SETLIST_NAME_LABEL = 'Setlist name';

export const NEW_SETLIST_CREATE = 'Create';

/** The Create button's text while the create is pending. Cancel still works then. */
export const NEW_SETLIST_CREATING = 'Creating…';

export const NEW_SETLIST_CANCEL = 'Cancel';

/** The create was refused or never reached the server; the form stays open. */
export const NEW_SETLIST_NOT_CREATED = 'The setlist was not created. Try again.';
