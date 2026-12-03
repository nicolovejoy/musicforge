# History

## Overview

Track recently viewed charts with full context. Available as a top-level tab alongside Spin, Browse, and Setlists.

## What Gets Recorded

History is a **sequential log**: every view-time produces a new row, including
opens, key changes, octave bumps, and chart-options changes. There is no
data-layer dedupe-by-title — collapsing same-title rows visually is a UI-layer
concern only. See `data-model.md`.

Each time you open a chart (or change key/instrument/octave/options), an entry is created with:
- Song title
- Key (concert key)
- Instrument
- Octave offset
- Source (browse, setlist, spin, grooveSync, history)
- Setlist name (if from setlist)
- Metronome BPM (if used)
- Timestamp
- Duration (future: filled on close)

## Storage

- Local only (browser localStorage)
- Clears when cache is cleared
- Last 100 entries
- Not synced across devices

## UI

**History Tab** (top-level, alongside Spin/Browse/Setlists)
- Reverse chronological order (most recent first)
- Shows song title, key, instrument, timestamp
- Tap to reopen chart with same settings

## Current Limitations

- Duration modeled (`durationSeconds`) but not yet populated on view close

## Future

- Search/filter by date
- "Today" / "This Week" groupings
- Populate duration on view close

## Implementation

**Files:**
- `historyService.ts` - localStorage management
- `HistoryView.tsx` - History tab component

**Storage:** localStorage with JSON array
