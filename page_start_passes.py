"""Pure pass-decision logic for the page-start clef+key two-pass compile.

Lane A (docs/superpowers/plans/2026-09-26-page-start-clef-key-lane-a.md):
LilyPond can only report where a page's first music system starts (the
`.pagestarts` sidecar written by `lilypond/page-start-clef-key.ily`'s
page-post-process hook) after it has already laid out the pages once, and it
can only force a clef/key signature to show at a page start it already knows
about. So the backend compiles twice: pass one with an empty location list to
discover where the pages actually start, then pass two with those locations
so the engraver forces clef+key there. A page break can move under the
now-wider page-start clef+key, which is why this module supports more than
two passes and a give-up (CAPPED) path.

This module holds only the pure decision logic — parsing the sidecar,
rendering the per-compile settings file, and deciding the next action. No
subprocess, no LilyPond, no filesystem I/O. Task 3 wires this into app.py's
compile path.
"""
from typing import NamedTuple, Tuple

MAX_PASSES = 3

# Final line of every complete `.pagestarts` sidecar (#650 item 4).
END_MARKER = 'end'
# The line a page 2..N with no music system writes in its slot, so a complete
# sidecar always has exactly pages-1 lines between the header and END_MARKER
# (ruled 2026-10-22, #650 item 4).
NO_MUSIC_LINE = 'none'

# One rhythmic-location: (bar number, moment numerator, moment denominator).
Location = Tuple[int, int, int]


class PageStarts(NamedTuple):
    """Parsed contents of a `.pagestarts` sidecar."""
    pages: int
    starts: Tuple[Location, ...]


class Action(NamedTuple):
    """What the caller should do next after a compile pass.

    `kind` is one of the constants below. `locations` is populated only for
    RECOMPILE and PRUNE (the next pass's location list).
    """
    kind: str
    locations: Tuple[Location, ...] = ()


# Ship this pass: it reported exactly the starts it forced.
DONE = 'done'
# A page start is not forced yet: compile again with the union of every start
# seen so far.
RECOMPILE = 'recompile'
# Ship this pass: a page start is still uncovered and no pass is left.
CAPPED = 'capped'
# This pass covered every page start but also forced a location that is no
# longer one (a clef+key mid-page, #650 item 3): compile once more with
# exactly the starts it reported. The caller keeps this pass as the fallback
# and calls next_action for that pass with pruning=True.
PRUNE = 'prune'
# Ship this pass: every page start is covered, but some forced location is not
# a page start and no pass is left to prune it.
COVERED = 'covered'
# The pruned pass has a page start nothing forces: ship the pass before it
# (the one that asked for the prune), which covered every page start.
REVERT = 'revert'


def parse_page_starts(text):
    """Parse a `.pagestarts` sidecar as written by page-start-clef-key.ily.

    First line: 'pages N'. Then exactly N-1 lines, one per page 2..N in
    order: 'BAR NUM DEN' (space-separated ints) for a page whose first system
    carries music, or 'none' for a page with no music system (e.g. a
    lyrics-only or markup page), which contributes no start. Last line:
    'end' (#650 item 4): the include writes it last, to a temp file it then
    renames into place, so a sidecar without it is a write cut short and is
    rejected. Fewer than N-1 page lines is rejected too (ruled 2026-10-22:
    a short report is a failed pass, never a converged one), as are more.
    Blank lines are ignored; anything after 'end' is malformed.

    Raises ValueError on any malformed input.
    """
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        raise ValueError('empty page-starts sidecar: no pages line')
    if lines[-1].strip() != END_MARKER:
        raise ValueError(f'page-starts sidecar has no final {END_MARKER!r} line (truncated?)')
    if sum(1 for line in lines if line.strip() == END_MARKER) != 1:
        raise ValueError(f'page-starts sidecar has more than one {END_MARKER!r} line')
    lines = lines[:-1]

    header_fields = lines[0].split()
    if len(header_fields) != 2 or header_fields[0] != 'pages':
        raise ValueError(f'malformed pages line: {lines[0]!r}')
    try:
        pages = int(header_fields[1])
    except ValueError:
        raise ValueError(f'invalid page count: {header_fields[1]!r}') from None

    starts = []
    for line in lines[1:]:
        fields = line.split()
        if fields == [NO_MUSIC_LINE]:
            continue  # a page without a music system: counted, no location
        if len(fields) != 3:
            raise ValueError(f'malformed start line (expected 3 fields): {line!r}')
        try:
            bar, num, den = (int(field) for field in fields)
        except ValueError:
            raise ValueError(f'invalid ints in start line: {line!r}') from None
        starts.append((bar, num, den))

    page_lines = len(lines) - 1
    expected = max(pages - 1, 0)
    if page_lines > expected:
        raise ValueError(
            f'{page_lines} page lines exceeds pages-1={expected} for pages={pages}'
        )
    if page_lines < expected:
        raise ValueError(
            f'{page_lines} page lines is fewer than pages-1={expected} for pages={pages} '
            f'(report cut short?)'
        )

    return PageStarts(pages=pages, starts=tuple(starts))


def _scheme_string(value):
    """Quote `value` as a Scheme/LilyPond string literal."""
    escaped = value.replace('\\', '\\\\').replace('"', '\\"')
    return f'"{escaped}"'


def render_settings(report_file, locations, include_path):
    """Render the per-compile `.pagestart-settings.ly` text (sidecar contract).

    Defines page-start-report-file and page-start-locations, in that order
    (both must precede the \\include), then includes page-start-clef-key.ily.
    """
    locations_text = ' '.join(f'({bar} {num} . {den})' for bar, num, den in locations)
    locations_form = f"'({locations_text})"
    return (
        f'#(define page-start-report-file {_scheme_string(report_file)})\n'
        f'#(define page-start-locations {locations_form})\n'
        f'\\include {_scheme_string(include_path)}\n'
    )


def next_action(pass_number, input_locations, result, pruning=False):
    """Decide what to do after a compile pass.

    `pass_number` is the pass that just ran (1-based). `input_locations` is
    the location list that pass was given. `result` is that pass's parsed
    PageStarts. `pruning` is True when this pass was the PRUNE pass.

    A pass is *covered* when every start it reports is in its input (each
    page start carries a forced clef+key), and *exact* when the two are
    equal (nothing is forced where no page starts). Priority: a covered PDF
    over an uncovered one (a page top with no clef is the defect the feature
    exists for), then an exact one over a covered one (#650 item 3).

    * exact -> DONE.
    * covered but not exact: PRUNE to exactly the reported starts when a
      pass is left, else COVERED. Pruning to an empty list would rerun pass
      one, which reported starts, so that case is COVERED at once.
    * not covered, after a PRUNE pass -> REVERT (ship the covered pass
      before it; retrying with the union would only restore its extras).
    * not covered otherwise -> RECOMPILE with the union of the input and
      the reported starts (the union rule: a start once seen stays forced,
      which is what stops the page-break oscillation), or CAPPED at the
      last pass.

    The PRUNE pass only ever follows pass two (at pass three none is left),
    so the pass count stays within MAX_PASSES, and a chart whose pass two is
    exact still stops at two passes.
    """
    input_set = frozenset(input_locations)
    reported = frozenset(result.starts)

    if reported == input_set:
        return Action(DONE)

    if reported < input_set:
        if pass_number >= MAX_PASSES or not reported:
            return Action(COVERED)
        return Action(PRUNE, tuple(sorted(reported)))

    if pruning:
        return Action(REVERT)

    if pass_number >= MAX_PASSES:
        return Action(CAPPED)

    return Action(RECOMPILE, tuple(sorted(input_set | reported)))
