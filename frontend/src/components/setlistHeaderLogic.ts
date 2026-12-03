// The Setlists page's header: the page title in the same voice as Settings,
// History and Song Forge, and the two actions (New, Import) on the same line at
// the small, secondary size Song Forge's "New Draft" uses. Below the `md`
// breakpoint they keep a 44 px tap height (`max-md:h-11`); from `md` up they
// are the compact 36 px of Button's `sm`.

export const SETLISTS_TITLE = 'Setlists';

/** What the create button shows: short enough that title and both buttons share one line at 375 px. */
export const CREATE_BUTTON_LABEL = 'New';

/** Its accessible name stays the long one (the visible word is inside it); e2e specs and tests select it. */
export const CREATE_BUTTON_NAME = 'Create New Setlist';

/** Same classes as Settings, History and Song Forge: one title style across the pages. */
export const PAGE_TITLE_CLASS = 'text-xl font-bold text-ink-hover';

/** Appended to <Button size="sm">: a 44 px tap target on a phone, 36 px otherwise. */
export const HEADER_ACTION_CLASS = 'max-md:h-11 gap-2';
