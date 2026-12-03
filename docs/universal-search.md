# Universal Search — User Stories

## Core Principle

Search is context-independent. You can find songs from anywhere in the app
without leaving your current context. Actions are context-aware — what you
can do with a search result depends on where you are.

## Keyboard Shortcuts

- `f` — Open search / focus search input (when not in text field)
- `c` — Go to Song Forge (compose)
- `s` — Spin (random song from current context)
- `Esc` — Close search overlay / dismiss

## User Stories

### 1. Find a song from anywhere

> I'm in a setlist and want to find "Autumn Leaves" to add it.
> I press `f`, type "aut", see results instantly. I click "Add to setlist"
> and it's added to the setlist I'm viewing. I never left the setlist.

### 2. Search by composer

> I want to play a Miles Davis tune. I press `f`, type "miles",
> see all Miles Davis songs. I click one to open the PDF viewer.

### 3. Search within a setlist

> I'm viewing a 30-song setlist and need to find "Blue Bossa".
> I press `f`, type "blue", and the setlist filters to show matching songs.
> I'm still in the setlist, just filtered.

### 4. Search in Song Forge

> I'm on the Song Forge landing page. I press `f`, type "monday",
> and my drafts/compositions filter to show matches.
> I click to edit one — opens the editor.

### 5. Spin in context

> I'm viewing a setlist. I press `s`. It picks a random song from
> that setlist (not the full catalog) and opens the PDF.
>
> I'm in browse with "miles" typed in search. I press `s`.
> It picks a random song from the filtered results.

### 6. Filter by metadata

> I want slow songs in a minor key for a mellow set. I use filter
> controls (not the search box) to select: tempo < 100 BPM, minor keys.
> The song list narrows. I can combine filters with text search.
>
> Search = text (title, composer). Filters = structured metadata
> (key, tempo range, meter, format). They compose together.

## UX Design

### Search overlay

- Full-width overlay that appears at the top of the current view
- Doesn't navigate away — sits on top of current context
- Auto-focuses input on open
- Results appear below as you type (instant, client-side)
- Each result shows: title, key, composer, tempo
- Esc or clicking outside dismisses

### Context-aware actions

Each search result has actions based on current route:

| Context      | Primary action | Secondary |
| ------------ | -------------- | --------- |
| /browse      | Open PDF       | —         |
| /setlist/:id | Add to setlist | Open PDF  |
| /songforge   | Edit draft     | Open PDF  |
| PDF viewer   | Open this song | —         |

### Implementation approach

1. `SearchOverlay` component — renders above current content via portal
2. `useSearch` hook — manages open/close state, query, results
3. Results from in-memory catalog (already instant via `useCatalog`)
4. Context detection via `useLocation` to determine available actions
5. Action handlers passed in from App.tsx

### Phase 1

- `f` opens search overlay from any page
- Filter by title + composer (already done in useSongBrowser)
- Open PDF from results
- Esc to close

### Phase 2

- Context-aware actions (add to setlist, edit draft)
- `s` spins within filtered results
- Search within setlist view

### Phase 3

- Metadata filters (separate from text search, composable)
  - Key filter (major/minor, specific keys)
  - Tempo range slider (ballad / medium / up)
  - Meter filter (3/4, 4/4, etc.)
  - Format filter (lead sheet, chord chart)
- Filters + search compose together ("miles" + minor key + slow)
