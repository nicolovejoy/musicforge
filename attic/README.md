# attic/

Complete, working code that nothing calls any more, kept out of the live tree.

Not a graveyard for anything unused — `git log` already holds that. A file
belongs here when all three are true:

1. **Verified zero call sites.** Not "probably dead" — checked, and the check
   written down in the file's header.
2. **A plausible future.** It answers a question the project has open, so
   reviving it would be cheaper than rewriting it. If nobody would ever want it
   back, delete it instead.
3. **Nothing live depends on it.** Dependencies run attic → live, never the
   other way. A live module importing from here would defeat the whole point.

Nothing in `attic/` is maintained, tested by CI, shipped in the Docker image, or
covered by the deselect lists in `.github/workflows/ci.yml`. Treat anything here
as a starting point to review, not code to trust: it was correct against the app
as it stood on the day it moved, and the app has moved since.

Each file's header records what was verified, when, and why it was kept rather
than deleted.

## Contents

- **`chart_to_lilypond_render.py`** (2026-08-07) — barstock → LilyPond Core file
  generation. Split out of `chart_to_lilypond.py`, whose `parse_chart` is still
  the live barstock parser. Kept because a print/engraving path that runs
  barstock through LilyPond is a live option in the barstock meta rethink
  (`docs/archive.md`, posture 3), and `tools/ly_to_barstock.py` already
  converts the other way for #267.
