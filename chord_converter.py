r"""
Convert user chord notation to LilyPond \chordmode syntax.

Handles:
- Root notes: C, Db, F#, etc. -> c, df, fs
- Quality: m, 7, maj7, dim, m7b5, sus4, 7#9, etc.
- Slash chords: C/E -> c/e
- Duration inference from time sig + chords per bar
- % repeat -> re-emit previous chord

REACHABILITY, as of the 2026-08-07 quarantine of the barstock -> LilyPond
render surface (attic/chart_to_lilypond_render.py):

- `ROOT_MAP` / `parse_root` are LIVE — `tools/docx_to_barstock_qa.py` validates
  every chord cell in Eric's docx corpus with `parse_root`. Root parsing only;
  it never touches QUALITY_MAP.
- Everything else (`QUALITY_MAP`, `parse_quality`, `convert_chord`,
  `convert_bar`, `convert_bars_line`, `infer_duration`, `parse_time_sig`,
  `format_chord_with_duration`, `DURATION_MAP`) is reachable ONLY from the attic
  module and from this file's own tests. Nothing in the running app calls it.

The file stays in the live tree rather than following the renderer into attic/
because splitting one live symbol out of a 292-line module would be
barstock-parser-adjacent surgery during the pre-camp freeze, for no functional
gain. `test_quality_lookup_is_exact_before_prefix` in test_chord_converter.py
pins the property that makes the dormant table safe to leave here — see its
comment.
"""

import re

# Root note mapping: user notation -> LilyPond
ROOT_MAP = {
    'C': 'c', 'D': 'd', 'E': 'e', 'F': 'f', 'G': 'g', 'A': 'a', 'B': 'b',
    'Cb': 'cf', 'Db': 'df', 'Eb': 'ef', 'Fb': 'ff', 'Gb': 'gf', 'Ab': 'af', 'Bb': 'bf',
    'C#': 'cs', 'D#': 'ds', 'E#': 'es', 'F#': 'fs', 'G#': 'gs', 'A#': 'as', 'B#': 'bs',
}

# Quality mapping: user notation -> LilyPond chordmode suffix
# Order matters: longer patterns must come first to avoid partial matches
QUALITY_MAP = [
    # Extended altered chords
    ('maj13#11', ':maj13.11+'),
    ('maj9#11', ':maj9.11+'),
    ('13#11', ':13.11+'),
    ('13b9', ':13.9-'),
    ('9#11', ':9.11+'),
    ('7#9#5', ':7.9+.5+'),
    ('7#9b5', ':7.9+.5-'),
    ('7b9#5', ':7.9-.5+'),
    ('7b9b5', ':7.9-.5-'),
    ('7alt', ':7.5-.9-'),
    ('7#9', ':7.9+'),
    ('7b9', ':7.9-'),
    ('7#5', ':7.5+'),
    ('7b5', ':7.5-'),
    # 13ths
    ('maj13', ':maj13'),
    ('m13', ':m13'),
    ('13', ':13'),
    # 11ths
    ('maj11', ':maj11'),
    ('m11', ':m11'),
    ('11', ':11'),
    # 9ths
    ('maj9', ':maj9'),
    ('m9', ':m9'),
    ('add9', ':5.9'),
    ('9', ':9'),
    # 7ths
    ('maj7', ':maj7'),
    ('mmaj7', ':m7+'),
    ('mM7', ':m7+'),
    ('m7b5', ':m7.5-'),
    ('m7', ':m7'),
    ('dim7', ':dim7'),
    ('aug7', ':7.5+'),
    ('7sus4', ':7sus4'),
    ('7sus2', ':7sus2'),
    ('7', ':7'),
    # 6ths
    ('m6', ':m6'),
    ('6/9', ':6.9'),
    ('69', ':6.9'),
    ('6', ':6'),
    # Triads and sus
    ('aug', ':aug'),
    ('dim', ':dim'),
    ('+5', ':aug'),
    ('+', ':aug'),
    ('sus4', ':sus4'),
    ('sus2', ':sus2'),
    ('sus', ':sus4'),
    ('m', ':m'),
    ('min', ':m'),
    ('-', ':m'),
    ('o', ':dim'),
    # Empty = major
    ('', ''),
]

# Duration values: beats_per_chord -> LilyPond duration string
# LilyPond: 1 = whole note (4 beats), 2 = half (2 beats), 4 = quarter (1 beat)
DURATION_MAP = {
    4: '1',     # 4 beats per chord = whole note
    2: '2',     # 2 beats per chord = half note
    1: '4',     # 1 beat per chord = quarter note
    0.5: '8',   # half beat per chord = eighth note
}


def parse_root(chord_str):
    """
    Parse the root note from a chord string.
    Returns (lilypond_root, remaining_string) or (None, chord_str) if no match.
    """
    # Try two-char roots first (Bb, F#, etc.)
    if len(chord_str) >= 2 and chord_str[:2] in ROOT_MAP:
        return ROOT_MAP[chord_str[:2]], chord_str[2:]
    # Single char root
    if len(chord_str) >= 1 and chord_str[:1] in ROOT_MAP:
        return ROOT_MAP[chord_str[:1]], chord_str[1:]
    return None, chord_str


def parse_quality(quality_str):
    """
    Parse chord quality suffix into LilyPond chordmode notation.
    Returns the LilyPond quality string.
    """
    for pattern, ly_quality in QUALITY_MAP:
        if quality_str == pattern:
            return ly_quality
    # If no exact match, try prefix matching (longest first, already sorted)
    for pattern, ly_quality in QUALITY_MAP:
        if pattern and quality_str.startswith(pattern):
            return ly_quality
    return ''


def convert_chord(chord_str):
    """
    Convert a single chord string to LilyPond chordmode notation (without duration).
    Examples:
        'Bb7' -> 'bf:7'
        'C/E' -> 'c/e'
        'F#m7b5' -> 'fs:m7.5-'
        'Dm' -> 'd:m'
        'G' -> 'g'
    """
    chord_str = chord_str.strip()
    if not chord_str:
        return ''

    # Handle slash chords: split on / and convert bass note
    slash_bass = ''
    if '/' in chord_str:
        parts = chord_str.split('/', 1)
        chord_str = parts[0]
        bass_root, _ = parse_root(parts[1])
        if bass_root:
            slash_bass = f'/{bass_root}'

    # Parse root
    root, remainder = parse_root(chord_str)
    if root is None:
        return chord_str.lower()  # Unknown, pass through

    # Parse quality
    quality = parse_quality(remainder)

    return f'{root}{quality}{slash_bass}'


def infer_duration(beats_per_bar, chords_in_bar):
    """
    Infer LilyPond duration from time signature and number of chords in a bar.
    Returns duration string ('1', '2', '4', '2.', etc.).
    """
    if chords_in_bar == 0:
        return '1'

    beats_per_chord = beats_per_bar / chords_in_bar

    # Check for exact match
    if beats_per_chord in DURATION_MAP:
        return DURATION_MAP[beats_per_chord]

    # Dotted notes: 3 beats per chord in 3/4 = dotted half, 6 beats = dotted whole
    if beats_per_chord == 3:
        return '2.'
    if beats_per_chord == 6:
        return '1.'
    if beats_per_chord == 1.5:
        return '4.'

    # Fallback: closest standard duration
    closest = min(DURATION_MAP.keys(), key=lambda x: abs(x - beats_per_chord))
    return DURATION_MAP[closest]


def parse_time_sig(time_sig_str):
    """Parse time signature string like '4/4' into (numerator, denominator)."""
    parts = time_sig_str.strip().split('/')
    if len(parts) == 2:
        try:
            return int(parts[0]), int(parts[1])
        except ValueError:
            pass
    return 4, 4  # default


def format_chord_with_duration(ly_chord, duration):
    """
    Insert duration between root and quality in a LilyPond chord.
    LilyPond syntax: root + duration + quality, e.g. 'bf1:7' not 'bf:71'.
    Slash chords: 'c1:7/e' — duration before quality, slash at end.
    """
    if not ly_chord:
        return ly_chord

    # Split off slash bass if present
    slash = ''
    chord_part = ly_chord
    slash_idx = ly_chord.find('/')
    if slash_idx > 0 and ':' in ly_chord:
        # Slash after quality: bf:7/f -> need bf1:7/f
        chord_part = ly_chord[:slash_idx]
        slash = ly_chord[slash_idx:]
    elif slash_idx > 0:
        # Slash without quality: c/e -> c1/e
        root_part = ly_chord[:slash_idx]
        return f'{root_part}{duration}{ly_chord[slash_idx:]}'

    # Split on quality marker
    if ':' in chord_part:
        root, quality = chord_part.split(':', 1)
        return f'{root}{duration}:{quality}{slash}'
    else:
        return f'{chord_part}{duration}{slash}'


def convert_bar(chords, beats_per_bar):
    """
    Convert a list of chord strings in a bar to LilyPond chordmode with durations.
    Handles % repeat markers.

    Returns list of LilyPond chord strings with durations.
    """
    if not chords:
        return []

    duration = infer_duration(beats_per_bar, len(chords))
    result = []
    for chord in chords:
        chord = chord.strip()
        if chord == '%':
            result.append(None)  # Placeholder for repeat
        elif chord == '':
            continue
        else:
            ly_chord = convert_chord(chord)
            result.append(format_chord_with_duration(ly_chord, duration))
    return result


def convert_bars_line(bar_line, beats_per_bar, prev_chord=None):
    """
    Convert a line of bars (pipe-separated) to LilyPond chordmode.

    Args:
        bar_line: Raw bar line string like "| Bb7 | Eb7 | Bb7 | % |"
        beats_per_bar: Number of beats per bar
        prev_chord: Previous chord for % repeat resolution

    Returns:
        (lilypond_string, last_chord) tuple
    """
    # Split on | and extract chord cells
    cells = bar_line.split('|')
    cells = [c.strip() for c in cells if c.strip()]

    all_chords = []
    last_chord = prev_chord

    for cell in cells:
        # Split cell by whitespace to handle multiple chords per bar
        chord_tokens = cell.split()
        if not chord_tokens:
            continue

        bar_chords = convert_bar(chord_tokens, beats_per_bar)

        for ly_chord in bar_chords:
            if ly_chord is None:
                # % repeat: re-emit previous chord
                if last_chord:
                    all_chords.append(last_chord)
            else:
                all_chords.append(ly_chord)
                # Track last chord (strip duration for comparison)
                last_chord = ly_chord

        all_chords.append('|')

    # Remove trailing |
    if all_chords and all_chords[-1] == '|':
        all_chords.pop()

    return ' '.join(all_chords), last_chord
