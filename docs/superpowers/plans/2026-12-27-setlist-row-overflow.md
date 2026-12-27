# Plan: a long setlist name no longer runs into the row below

Issue: https://github.com/nicolovejoy/musicforge/issues/110. No separate spec; the issue's "Wanted" list is the spec:

- The name stays on one line and is cut with an ellipsis.
- The line under it stays on one line too: the date does not wrap, and the badge's text is cut with an ellipsis inside its outline.
- No row draws outside its own height at 390 px wide, with large text as well.

## Why it happens (checked on main at 2832c68)

`frontend/src/components/SetlistManager.tsx` draws each setlist in a `Row` (`frontend/src/components/ui/Row.tsx`), whose BASE is a fixed `h-[60px]` with `items-center`. The row's text button is `flex-1 text-left` with no `min-w-0`, the name is a bare `div`, the line under it is a `flex` whose date span may wrap, and the `Badge` text is a bare text node. On a 390 px phone the text column under "Mine" is about 180 px (three actions take the rest), so a long name wraps to two lines and the content (68 px or more) spills out of the 60 px row above and below. At a larger root font size even a one-line row is taller than 60 px.

## Global Constraints

- All work in the worktree `/Users/nico/src/musicforge/.claude/worktrees/setlist-row-overflow`, branch `setlist-row-overflow`. No `cd` in Bash: absolute paths, `git -C`, `npm --prefix <worktree>/frontend`. One literal command per Bash call, no shell variables or loops.
- Never touch port 5173. E2E for this lane runs on port 5183 (check `frontend/playwright.config.ts` for how the port is set; do not reuse a server already running from another checkout).
- Browser tests run headless on Edge (`channel: 'msedge'`), never headed, never `--ui` or `--debug`.
- Do not change `Tooltip.tsx`, `FeedbackLauncher.tsx` or `Badge.tsx`'s BASE/SHAPE/TONE.
- The date stays whole; when the line under the name is short of room, the badge's text is the part that is cut.
- A one-line row is still 60 px tall at the default text size (the kit height; `e2e/ui-primitives.spec.ts` asserts a computed 60 px).
- Reader-facing words do not change. No new copy.
- Gates before each commit: `npm --prefix <worktree>/frontend test -- <focused file>` while iterating, the full `npm --prefix <worktree>/frontend test` once, `npm --prefix <worktree>/frontend run lint`, and the typecheck `<worktree>/frontend/node_modules/.bin/tsc -b <worktree>/frontend`. Known failure to ignore on a laptop: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Commit messages are one plain sentence saying what a person sees, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Task 1: the row holds its content on one line each, and grows instead of spilling

Files: `frontend/src/components/SetlistManager.tsx`, `frontend/src/components/ui/Row.tsx`, `frontend/src/components/ui/Row.test.tsx`, new `frontend/src/components/SetlistManager.rowOverflow.test.tsx`.

Test first (new `SetlistManager.rowOverflow.test.tsx`, copying the mocks and render helper of `SetlistManager.duplicate.test.tsx`, which already renders rows under "Mine" and "Shared with me"). With one owned setlist named `Piano House Party final or nearly so` that is shared with a group whose name resolves (so the badge shows), assert:

1. the element holding the name has the class `truncate` and a `title` attribute equal to the full name;
2. the button that contains the name has the class `min-w-0`;
3. the element holding `Updated …` has the classes `whitespace-nowrap` and `shrink-0`;
4. the text `Shared with <group name>` sits in a span with the class `truncate`, and that span is inside the badge.

Also change the Row test `is a 60px row, the kit height` to expect `min-h-[60px]` and not `h-[60px]` (assert both: contains the first, and the class list has no bare `h-[60px]` token).

Then the code:

1. `Row.tsx` BASE: `h-[60px]` becomes `min-h-[60px]`. Update the comment above BASE: the row is at least 60 px and grows with large text; say nothing else new. Do not add vertical padding.
2. `SetlistManager.tsx`, the row's text button (`className="flex-1 text-left"`): `min-w-0 flex-1 text-left`.
3. The name: `<div className="truncate text-ink-strong font-medium" title={setlist.name}>`.
4. The line under it: `className="text-ink-dim text-sm flex min-w-0 items-center gap-2"`; the date becomes `<span className="shrink-0 whitespace-nowrap">Updated …</span>`.
5. The badge: `<Badge tone="accent" className="h-7 min-w-0 text-xs">` with its child `<span className="min-w-0 truncate">Shared with {…}</span>`.
6. Remove the dead `className="gap-4"` on `<Row>` (Row's own `gap-6` already wins in the compiled CSS, so nothing visible changes).

Done when: the new test and Row test pass, the full unit suite, lint and typecheck pass, one commit.

## Task 2: a browser test measures the rows at 390 px, at the default and at a large text size

Files: new `frontend/src/e2e/SetlistManagerRowsHarness.tsx`, a fixture beside it if the data is more than a few lines, one new route in `frontend/src/App.tsx` beside the other `/e2e/…` routes (inside the same `IS_E2E` block), new `frontend/e2e/setlists-row-overflow.spec.ts`.

Why a harness: under `IS_E2E` the real `/setlists` page shows "No setlists yet" (`SetlistContext.tsx` forces an empty list), so rows must be seeded. Follow `frontend/src/e2e/SetlistRowLayoutHarness.tsx` and its routes: mount the real `SetlistManager`, no copied row markup. Read how `SetlistManager` gets its setlists, user and group names (props or context) and seed through that same route in; if it reads a context, wrap it in the provider with fixture values or use the e2e seam that already exists for it (`frontend/src/e2e/seam.ts`, `groupsFixture` `e2eSeededGroups`). If neither is possible without changing production code beyond a prop that already exists, stop and report NEEDS_CONTEXT with what you found.

Route: `/e2e/setlist-manager-rows`. Seed, for the signed-in e2e user:

- owned, shared with a seeded group: `Piano House Party final or nearly so`
- owned, not shared: `Trumpet and flugelhorn tunes`
- owned, short name: `Gig`
- not owned (lands under "Shared with me"), long name: `A setlist somebody else made with a very long name indeed`

Spec `e2e/setlists-row-overflow.spec.ts`, modelled on `e2e/setlists-header.spec.ts`, viewport 390 x 844, run twice: once as is, once after `await page.addStyleTag({ content: 'html{font-size:150%}' })`. In each run, for every row:

1. every descendant's bounding box lies inside the row's bounding box (1 px tolerance);
2. consecutive rows do not overlap (next row's top is at or below this row's bottom, 1 px tolerance);
3. the name is one line: its height is under 1.6 times its computed line height;
4. for the two long owned names, `scrollWidth > clientWidth` on the name element (it is cut, not wrapped);
5. the date is one line and its text reads whole (`scrollWidth <= clientWidth`);
6. the badge's text span does not extend outside the badge's box.

And once per run: `document.documentElement.scrollWidth <= clientWidth`. In the default-size run only: the `Gig` row is 60 px tall (1 px tolerance).

The spec must fail on the code before Task 1: prove it once by running it against the parent of Task 1's commit for the two files Task 1 changed (`git stash` is not allowed; use `git -C <worktree> checkout <task-1-parent> -- frontend/src/components/SetlistManager.tsx frontend/src/components/ui/Row.tsx`, run, then `git -C <worktree> checkout HEAD -- ` the same two paths) and put the failing output in the report.

Done when: the spec passes on Edge headless on port 5183 in both runs, the red run is recorded, unit suite, lint and typecheck pass, one commit.
