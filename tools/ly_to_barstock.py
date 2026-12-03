#!/usr/bin/env python3
"""
Convert a LilyPond Core file to BarStock chart format.

Usage:
    python tools/ly_to_barstock.py "lilypond-data/Core/All of Me - Ly Core - C.ly"
"""

import os
import re
import sys

# Reverse of chord_converter.py ROOT_MAP: LilyPond pitch -> display
PITCH_TO_DISPLAY = {
    'c': 'C', 'd': 'D', 'e': 'E', 'f': 'F', 'g': 'G', 'a': 'A', 'b': 'B',
    'cf': 'Cb', 'df': 'Db', 'ef': 'Eb', 'ff': 'Fb', 'gf': 'Gb', 'af': 'Ab', 'bf': 'Bb',
    'cs': 'C#', 'ds': 'D#', 'es': 'E#', 'fs': 'F#', 'gs': 'G#', 'as': 'A#', 'bs': 'B#',
}

# Reverse of chord_converter.py QUALITY_MAP: LilyPond suffix -> display
#
# Longer patterns first: lookup falls back to a PREFIX scan in list order, so a
# shorter entry placed above a longer one would shadow it. Expected display
# strings are the "Barstock today" column of docs/archive.md §3
# (the Brandt-Roemer "Proposed target" column is separate, pinned work).
#
# #282: several qualities Eric actually uses had no entry at all, and a missing
# entry degrades SILENTLY via that prefix fallback rather than failing. `:maj`
# fell through to `:m` and emitted a minor chord. Counts below are occurrences
# in lilypond-data/Core at the time of the fix.
QUALITY_TO_DISPLAY = [
    (':maj13.11+', 'maj13#11'),
    (':maj9.11+', 'maj9#11'),
    (':maj7.11+', 'maj7#11'),   # 26 — was truncating to maj7
    (':maj7.5-', 'maj7b5'),     # 12 — was truncating to maj7
    (':13.11+', '13#11'),
    (':13.9-', '13b9'),
    (':9.11+', '9#11'),
    (':7.9+.5+', '7#9#5'),
    (':7.9+.5-', '7#9b5'),
    (':7.9-.5+', '7b9#5'),
    (':7.9-.5-', '7b9b5'),
    # LilyPond does not fix alteration order; the mirrored spellings below are
    # the same chords written the other way round. Without them they prefix-
    # matched plain `:7.5+` / `:7.5-` and silently lost the ninth (95 chords).
    (':7.5+.9-', '7b9#5'),      # 53
    (':7.5+.9+', '7#9#5'),      # 45
    (':7.5-.9+', '7#9b5'),      # 4
    (':7.5-.9-', '7alt'),
    (':7.9+', '7#9'),
    (':7.9-', '7b9'),
    (':7.13-', '7b13'),         # 28 — was truncating to 7
    (':7.5+', '7#5'),
    (':7.5-', '7b5'),
    (':7.11+', '7#11'),
    (':maj13', 'maj13'),
    (':m13', 'm13'),
    (':13', '13'),
    (':maj11', 'maj11'),
    (':m11', 'm11'),
    (':11', '11'),
    (':maj9', 'maj9'),
    (':m9', 'm9'),
    (':9.5+', '9#5'),           # 39 — was truncating to 9
    (':9.5-', '9b5'),           # 31 — was truncating to 9
    (':1.3.5.9', 'add9'),       # 25 — pitch-set spelling of add9 (§3.2)
    (':5.9', 'add9'),
    (':9sus4', '9sus4'),        # 5
    (':9', '9'),
    (':m7+', 'mM7'),
    (':m7.5-', 'm7b5'),
    (':m7.5+', 'm7#5'),         # 6
    (':m7.11', 'm11'),          # 13 — §3.2: renders as Cm11 today
    (':maj7', 'maj7'),
    (':m7', 'm7'),
    (':dim7', 'dim7'),
    # Suspensions. Eric spells these `:sus7` / `:sus9` / `:sus13`, none of which
    # had an entry — `:sus7` matched nothing and emitted a bare major triad,
    # dropping the suspension AND the seventh across ~450 corpus chords.
    (':7sus4', '7sus4'),
    (':7sus2', '7sus2'),
    (':7sus', '7sus4'),         # 6
    (':sus13', '13sus4'),       # 19
    (':sus9', '9sus4'),         # 144
    (':sus7', '7sus4'),         # 269 — the single largest offender
    (':7', '7'),
    (':m6.9', 'm6/9'),          # 18 — §3.2 line 88
    (':m6', 'm6'),
    (':6.9', '6/9'),
    (':6', '6'),
    (':aug', 'aug'),
    (':5+', 'aug'),             # 14 — §3.1: `c:aug` and `c:5+` are the same
    # Eric occasionally spells a chord as an explicit pitch set. Those
    # containing `3-` (a MINOR third) were falling through to a bare major
    # triad — the same wrong-harmony class as `:maj`, just rarer. Displays are
    # deliberately conservative: truncate an extension rather than invent a
    # symbol, but never misstate the third or fifth.
    (':1.3.5+', 'aug'),         # 11 — root/3rd/#5 = augmented triad
    (':1.3-.5+', 'm#5'),        # 6
    (':3-.5.6-', 'm'),          # 7  — minor triad with b6; b6 dropped, not the third
    (':1.3-.7', 'mM7'),         # 2  — minor triad + major 7
    (':dim', 'dim'),
    (':sus4', 'sus4'),
    (':sus2', 'sus2'),
    (':sus', 'sus4'),           # 12 — bare :sus is sus4 (§3.3)
    # `:maj` is LilyPond for major SEVENTH, not a major triad (§3.1). It must
    # sit above `:m`, which it would otherwise prefix-match into a MINOR chord.
    (':maj', 'maj7'),           # 13 — the wrong-harmony bug in #282
    (':m', 'm'),
]

# Duration in LilyPond -> beats (assuming quarter = 1 beat)
DURATION_TO_BEATS = {
    '1': 4.0,
    '2': 2.0,
    '4': 1.0,
    '8': 0.5,
    '1.': 6.0,
    '2.': 3.0,
    '4.': 1.5,
}


def parse_ly_pitch(token):
    """Parse a LilyPond pitch token, return (display_pitch, remaining)."""
    # Try two-char pitches first (bf, ef, cs, etc.)
    if len(token) >= 2 and token[:2] in PITCH_TO_DISPLAY:
        return PITCH_TO_DISPLAY[token[:2]], token[2:]
    if len(token) >= 1 and token[:1] in PITCH_TO_DISPLAY:
        return PITCH_TO_DISPLAY[token[:1]], token[1:]
    return None, token


def parse_ly_chord(token):
    """
    Parse a single LilyPond chordmode token like 'bf1:7' or 'c2:maj7' or 'a1:m7.5-'.
    Returns (display_chord, beats) or None for non-chord tokens.
    """
    token = token.strip()
    if not token:
        return None

    # Skip LilyPond commands
    if token.startswith('\\'):
        return None
    # Skip bar lines
    if token == '|':
        return None
    # Rests and spacers — contribute beats but no chord
    if token[0] in ('r', 's'):
        dur_str = token[1:]
        beats = DURATION_TO_BEATS.get(dur_str, 0)
        return ('__spacer__', beats)

    # Handle slash chords: split on / after the main chord
    slash_bass = ''
    slash_idx = token.find('/')
    if slash_idx > 0:
        main_part = token[:slash_idx]
        bass_token = token[slash_idx + 1:]
        bass_pitch, _ = parse_ly_pitch(bass_token)
        if bass_pitch:
            slash_bass = f'/{bass_pitch}'
        token = main_part

    # Parse pitch
    pitch, remainder = parse_ly_pitch(token)
    if pitch is None:
        return None

    # Parse duration (digits, possibly with dot)
    dur_match = re.match(r'^(\d+\.?)', remainder)
    dur_str = '1'
    if dur_match:
        dur_str = dur_match.group(1)
        remainder = remainder[len(dur_str):]

    beats = DURATION_TO_BEATS.get(dur_str, 4.0)

    # Parse quality
    quality = ''
    if remainder.startswith(':'):
        ly_quality = remainder
        # Two passes, matching chord_converter.py's lookup: an exact match
        # anywhere in the table beats a prefix match on an earlier (shorter)
        # entry. The old single pass tested both conditions per entry, so a
        # shorter entry listed above an exact one shadowed it — the failure
        # mode behind #282, and a trap for every entry added later.
        for ly_pat, display_pat in QUALITY_TO_DISPLAY:
            if ly_quality == ly_pat:
                quality = display_pat
                break
        else:
            for ly_pat, display_pat in QUALITY_TO_DISPLAY:
                if ly_quality.startswith(ly_pat):
                    quality = display_pat
                    break

    return (f'{pitch}{quality}{slash_bass}', beats)


def extract_block(content, var_name):
    """Extract a LilyPond block assigned to a variable, handling nested braces."""
    pattern = re.compile(
        rf'{re.escape(var_name)}\s*=\s*\\(chordmode|lyricmode|relative)\s*[^\{{]*\{{',
        re.DOTALL
    )
    match = pattern.search(content)
    if not match:
        return None

    start = match.end()
    depth = 1
    i = start
    while i < len(content) and depth > 0:
        if content[i] == '{':
            depth += 1
        elif content[i] == '}':
            depth -= 1
        i += 1

    return content[start:i - 1]


def extract_header_field(content, field):
    """
    Extract a header field value.

    Eric's Core files have used the `header<Field>` convention (headerTitle,
    headerComposer, headerPoet, ...) since commit 2197befd. Try that spelling
    first, then fall back to the older bare field name for any pre-migration
    files still in the corpus.
    """
    header_name = 'header' + field[0].upper() + field[1:]
    pattern = re.compile(rf'\b{re.escape(header_name)}\s*=\s*"([^"]*)"')
    match = pattern.search(content)
    if match:
        return match.group(1)

    pattern = re.compile(rf'\b{re.escape(field)}\s*=\s*"([^"]*)"')
    match = pattern.search(content)
    return match.group(1) if match else ''


def extract_refrain_key(content):
    """Extract refrainKey value."""
    match = re.search(r'refrainKey\s*=\s*(\w+)', content)
    if match:
        key_ly = match.group(1)
        return PITCH_TO_DISPLAY.get(key_ly, key_ly.upper())
    return 'C'


def extract_time_sig(melody_block):
    """Extract time signature from melody block."""
    if not melody_block:
        return '4/4'
    match = re.search(r'\\time\s+(\d+/\d+)', melody_block)
    return match.group(1) if match else '4/4'


def extract_tempo(melody_block):
    """Extract tempo BPM from melody block."""
    if not melody_block:
        return None
    match = re.search(r'\\tempo(?:Four|Eight|Two|TwoDot|FourDot)\s+"[^"]*"\s+(\d+)', melody_block)
    return int(match.group(1)) if match else None


# Any \sect* command (\sect, \sectStart, \sectNoBreak, \sectNoBarNoBreak,
# \sectNoBar, \sectPageBreak, \sectGap, \sectStartRefrain,
# \sectNoBarNoBreakSegno, \sectSegno, \sectNoBarGap, \sectStartSolos,
# \sectNoBarSegno, \sectNoBarPageBreak, \sectStartRefrainSegno, ...) takes a
# plain quoted "Name" argument in this corpus — one pattern covers all of them.
SECT_MARK_RE = re.compile(r'\\sect\w*\s+"([^"]*)"')

# \xTextMark forms seen in the corpus: bare quoted string (`\xTextMark
# "Verse"`), `\markup "Verse"` with no braces, `\markup{ "Verse" }`,
# `\markup{ \bold \box "A1" }`, `\markup{ \italic "text" }`, a descriptive
# label alongside a box letter (`\markup{ "Refrain" \bold \box "A1" }` — the
# first/descriptive quote wins, same as a plain single-quote mark), and —
# rarely — a completely unquoted \box word (`\markup{ \bold \box A1,A2 }`).
_XTEXTMARK_QUOTED_RE = re.compile(r'\\xTextMark\b.*?"([^"]*)"')
_XTEXTMARK_BARE_RE = re.compile(r'\\xTextMark\s+\\markup\s*\{?\s*(?:\\bold\s+)?(?:\\italic\s+)?(?:\\box\s+)?([A-Za-z0-9][\w,]*)')


def _extract_xtextmark_label(line):
    """Best-effort label extraction for a \\xTextMark line, in one of the
    several quoting/markup conventions used across the corpus (see forms
    above). Returns None if the line has no \\xTextMark at all."""
    if '\\xTextMark' not in line:
        return None
    m = _XTEXTMARK_QUOTED_RE.search(line)
    if m:
        return m.group(1)
    m = _XTEXTMARK_BARE_RE.search(line)
    if m:
        return m.group(1)
    return None


def extract_sections_from_melody(melody_block):
    """
    Extract section markers and their bar positions from the melody block.
    Returns list of (bar_number, section_name), in the order they appear in
    the source (= playing order).
    """
    if not melody_block:
        return []

    melody_block = unfold_repeats(melody_block)

    sections = []
    bar_count = 0

    for line in melody_block.split('\n'):
        line = line.strip()

        # Strip \bar "..." before counting — they contain | chars that aren't bar lines
        cleaned = re.sub(r'\\bar\s+"[^"]*"', '', line)
        bar_count += cleaned.count('|')

        # \sect* "Name" — covers \sect, \sectStart, \sectNoBarNoBreak, etc.
        m = SECT_MARK_RE.search(line)
        if m:
            sections.append((bar_count, m.group(1)))
            continue

        label = _extract_xtextmark_label(line)
        if label:
            sections.append((bar_count, label))
            continue

    return sections


def parse_chordmode_block(block):
    """
    Parse a LilyPond chordmode block into a list of (chord_display, beats) tuples.
    Strips LilyPond commands, paren markers, etc.
    """
    # Remove LilyPond paren commands
    block = re.sub(r'\\chordOpenParen\s*\{', '', block)
    block = re.sub(r'\\chordCloseParen\s*\{', '', block)
    block = re.sub(r'\\chordInsideParens\s*\{', '', block)
    block = re.sub(r'\}', '', block)

    # Remove bar checks, breaks, other commands
    block = re.sub(r'\\break', '', block)
    block = re.sub(r'\\bar\s+"[^"]*"', '', block)
    block = re.sub(r'\\time\s+\d+/\d+', '', block)

    tokens = block.split()
    chords = []
    for token in tokens:
        if token == '|':
            continue
        result = parse_ly_chord(token)
        if result:
            chords.append(result)

    return chords


def chords_to_bars(chords, beats_per_bar):
    """
    Group chord list into bars based on beat accumulation.
    Returns (bars, has_pickup) where bars is a list of chord-string lists
    and has_pickup indicates a partial leading bar was discarded.
    """
    bars = []
    current_bar = []
    current_beats = 0.0
    seen_real_chord = False

    for chord, beats in chords:
        if chord == '__spacer__':
            current_beats += beats
            # If we haven't seen a real chord yet and beats fill a partial bar,
            # this is a pickup spacer — discard when bar completes
            if current_beats >= beats_per_bar - 0.01:
                if current_bar:
                    bars.append(current_bar)
                current_bar = []
                current_beats = current_beats % beats_per_bar
            continue

        if not seen_real_chord and current_beats > 0 and current_beats < beats_per_bar - 0.01:
            # Leading spacer didn't fill a bar — discard its beats (pickup)
            current_beats = 0.0

        seen_real_chord = True
        current_bar.append(chord)
        current_beats += beats

        if current_beats >= beats_per_bar - 0.01:
            bars.append(current_bar)
            current_bar = []
            current_beats = current_beats % beats_per_bar

    if current_bar:
        bars.append(current_bar)

    has_pickup = not seen_real_chord or (len(chords) > 0 and chords[0][0] == '__spacer__')
    return bars, has_pickup


def _parse_duration(dur_str):
    """Parse a LilyPond duration string to beats (quarter note = 1)."""
    return DURATION_TO_BEATS.get(dur_str, None)


# \repeat volta N {...} and \repeat percent N {...} are engraved as a single
# copy of the body plus a repeat sign — the printed/lyricsto-aligned note
# sequence only contains the body once.
_REPEAT_ONCE_RE = re.compile(r'\\repeat\s+(?:volta|percent)\s+\d+\s*\{')
# \repeat unfold N {...} is engraved as N literal copies of the body.
_REPEAT_UNFOLD_RE = re.compile(r'\\repeat\s+unfold\s+(\d+)\s*\{')
# \alternative {...} wraps one or more \volta endings; each ending is
# engraved once, in the order it's written (1st-ending bracket, then
# 2nd-ending bracket, ...).
_ALTERNATIVE_RE = re.compile(r'\\alternative\s*\{')
_VOLTA_RE = re.compile(r'\\volta\s+\d+(?:\s*,\s*\d+)*\s*\{')


def _find_matching_brace(text, open_index):
    """Given the index of an opening '{' in text, return the index of its matching '}'."""
    depth = 1
    i = open_index + 1
    n = len(text)
    while i < n and depth > 0:
        if text[i] == '{':
            depth += 1
        elif text[i] == '}':
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return n  # unmatched brace — fall back to end of string rather than crash


def unfold_repeats(text):
    """
    Linearize \\repeat volta/percent/unfold, \\alternative, and \\volta
    wrapper commands into a flat sequence of bars matching how the passage
    is actually engraved:
      - \\repeat volta N {...} / \\repeat percent N {...} — a repeat sign,
        not a literal duplicate — keep the body once.
      - \\repeat unfold N {...} — literally duplicated when engraved —
        keep the body N times.
      - \\alternative { \\volta A {...} \\volta B {...} ... } — each
        ending is printed once, in order — keep each volta's content once,
        in sequence.
    Wrapper commands are stripped; their content (including nested braces
    from tuplets etc.) passes through untouched for downstream parsing.
    Nesting (e.g. \\volta blocks inside \\alternative, inside \\repeat) is
    handled recursively. Previously, a naive single-pass regex here dropped
    the first \\volta ending's bars entirely whenever \\alternative appeared
    — this is the fix for that (#267 P1).
    """
    result = []
    i = 0
    n = len(text)
    while i < n:
        m = _REPEAT_UNFOLD_RE.match(text, i)
        if m:
            open_brace = m.end() - 1
            close = _find_matching_brace(text, open_brace)
            inner = unfold_repeats(text[open_brace + 1:close])
            count = int(m.group(1))
            result.append((' ' + inner) * max(count, 0))
            i = close + 1
            continue

        m = (_REPEAT_ONCE_RE.match(text, i)
             or _ALTERNATIVE_RE.match(text, i)
             or _VOLTA_RE.match(text, i))
        if m:
            open_brace = m.end() - 1
            close = _find_matching_brace(text, open_brace)
            inner = unfold_repeats(text[open_brace + 1:close])
            result.append(inner)
            i = close + 1
            continue

        result.append(text[i])
        i += 1
    return ''.join(result)


def parse_melody_bars(melody_block):
    """
    Parse melody block into per-bar note data with beat offsets.
    Returns (bar_data, has_pickup) where bar_data is a list of dicts:
        {'notes': int, 'beat_offsets': [float, ...]}
    beat_offsets has one entry per syllable-consuming note.
    """
    if not melody_block:
        return [], False

    has_pickup = bool(re.search(r'\\partial', melody_block))

    # Clean melody but preserve tuplet info
    cleaned = unfold_repeats(melody_block)
    cleaned = re.sub(r'\\partial\s+\d+\.?', '', cleaned)
    cleaned = re.sub(r'\\bar\s+"[^"]*"', '', cleaned)
    cleaned = re.sub(r'\\tempo\w*\s+"[^"]*"\s+\d+', '', cleaned)
    cleaned = re.sub(r'\\key\s+\\?\w+\s+\\?\w+', '', cleaned)
    cleaned = re.sub(r'\\clef\s+\\?\w+', '', cleaned)
    cleaned = re.sub(r'\\time\s+\d+/\d+', '', cleaned)
    for cmd in ['break', 'sect', 'sectStart', 'sectNoBreak', 'segnoSign',
                'textToCoda', 'textCodaBreak', 'dalSegno', 'xTextMark',
                'repeatTie', 'repeatTie_']:
        cleaned = re.sub(rf'\\{cmd}\b[^|]*?(?=[\n|])', '', cleaned)
    cleaned = re.sub(r'\\markup\s*\{[^}]*\}', '', cleaned)

    # Extract tuplet ratios before removing them, tracking positions
    # We'll handle tuplets inline during token parsing
    # For now, replace \tuplet N/M { with a marker token
    cleaned = re.sub(r'\\tuplet\s+(\d+)/(\d+)\s*\{', r'__TUPLET_\1_\2__ ', cleaned)
    cleaned = cleaned.replace('{', '').replace('}', ' __ENDTUPLET__ ')

    raw_bars = cleaned.split('|')

    note_re = re.compile(r'^([a-g][sf]*[,\']*)(\d*\.?)(~?)$')
    rest_re = re.compile(r'^r(\d*\.?)$')

    bar_data = []
    prev_tied = False
    prev_duration = '4'  # LilyPond default: quarter note
    tuplet_stack = []  # stack of (numerator, denominator) ratios

    for bar_content in raw_bars:
        bar_content = bar_content.strip()
        if not bar_content:
            continue

        beat_offset = 0.0
        beat_offsets = []
        note_count = 0
        tokens = bar_content.split()

        for token in tokens:
            # Tuplet start marker
            if token.startswith('__TUPLET_'):
                tm = re.match(r'__TUPLET_(\d+)_(\d+)__', token)
                if tm:
                    num, den = int(tm.group(1)), int(tm.group(2))
                    tuplet_stack.append((num, den))
                continue

            if token == '__ENDTUPLET__':
                if tuplet_stack:
                    tuplet_stack.pop()
                continue

            # Calculate tuplet multiplier
            tuplet_mult = 1.0
            for num, den in tuplet_stack:
                tuplet_mult *= den / num  # 3/2 tuplet: each note is 2/3 duration

            # Rest
            rm = rest_re.match(token)
            if rm:
                dur_str = rm.group(1) or prev_duration
                dur_beats = _parse_duration(dur_str)
                if dur_beats is not None:
                    beat_offset += dur_beats * tuplet_mult
                    prev_duration = dur_str
                prev_tied = False
                continue

            # Note
            m = note_re.match(token)
            if m:
                dur_str = m.group(2) or prev_duration
                dur_beats = _parse_duration(dur_str)
                if dur_beats is None:
                    dur_beats = _parse_duration(prev_duration) or 1.0
                else:
                    prev_duration = dur_str

                actual_beats = dur_beats * tuplet_mult

                if prev_tied:
                    # Tied from previous — advances clock but no syllable
                    beat_offset += actual_beats
                    prev_tied = bool(m.group(3))
                    continue

                # Syllable-consuming note: record beat offset
                beat_offsets.append(beat_offset)
                note_count += 1
                beat_offset += actual_beats
                prev_tied = bool(m.group(3))

        bar_data.append({'notes': note_count, 'beat_offsets': beat_offsets})

    return bar_data, has_pickup


def extract_syllables(lyrics_block):
    """
    Parse LilyPond lyricmode block into an ordered list of syllable entries.
    Each entry is (text, is_melisma, line_num, continues_prev) where:
    - text: the syllable text (or '__' for melisma)
    - is_melisma: True if this extends previous syllable over a note
    - line_num: which lyrics line (phrase) this syllable came from
    - continues_prev: True if this syllable joins with the previous (was after --)
    """
    if not lyrics_block:
        return []

    syllables = []
    line_num = 0

    for raw_line in lyrics_block.split('\n'):
        stripped = raw_line.strip()
        if not stripped:
            continue

        tokens = stripped.split()
        has_content = False
        next_continues = False  # set True when we see --

        i = 0
        while i < len(tokens):
            token = tokens[i]

            if token.startswith('\\') or token.startswith('"'):
                i += 1
                continue

            if token == '__':
                # Melisma extender — display-only, doesn't consume a note
                has_content = True
                i += 1
                continue

            if token == '_':
                i += 1
                continue

            if token == '--':
                next_continues = True
                i += 1
                continue

            syllables.append((token, False, line_num, next_continues))
            has_content = True
            next_continues = False
            i += 1

        if has_content:
            line_num += 1

    return syllables


def map_syllables_to_bars(syllables, bar_data, has_pickup):
    """
    Map each syllable to its bar based on melody note counts.
    Returns (mapped, leftover) where:
      - mapped: list of (bar_index, text, line_num, continues_prev, beat_offset).
        bar_index -1 = pickup measure.
      - leftover: syllables that ran out of melody notes to attach to
        (syllables[syl_idx:]) — non-empty means the lyric text is longer than
        the melody could account for (alignment couldn't complete), which the
        caller should surface as a warning rather than dropping silently.
    """
    mapped = []
    syl_idx = 0

    for bar_idx, data in enumerate(bar_data):
        actual_bar = bar_idx - 1 if has_pickup else bar_idx
        note_count = data['notes']
        beat_offsets = data['beat_offsets']
        notes_consumed = 0

        while notes_consumed < note_count and syl_idx < len(syllables):
            text, _is_melisma, line_num, continues_prev = syllables[syl_idx]
            syl_idx += 1
            beat_offset = beat_offsets[notes_consumed] if notes_consumed < len(beat_offsets) else 0.0
            notes_consumed += 1
            mapped.append((actual_bar, text, line_num, continues_prev, beat_offset))

    leftover = syllables[syl_idx:]
    return mapped, leftover


def build_phrase_groups(mapped_syllables, bars_per_line):
    """
    Group mapped syllables by their lyrics line (phrase), then determine
    which output bar-line each phrase belongs to.

    Returns dict: output_line_idx -> {
        'pickup': [(text, continues_prev)],
        'bars': {bar_idx: [(text, continues_prev)]}
    }
    """
    # Group syllables by lyrics line
    lines = {}
    for bar_idx, text, line_num, continues_prev, beat_offset in mapped_syllables:
        if line_num not in lines:
            lines[line_num] = []
        lines[line_num].append((bar_idx, text, continues_prev, beat_offset))

    # For each lyrics line, find its "home" output line using median bar
    result = {}
    for line_num in sorted(lines.keys()):
        syls = lines[line_num]
        bars = [bar_idx for bar_idx, _, _, _ in syls]

        # Median bar (excluding pickup bar -1 for median calc)
        real_bars = [b for b in bars if b >= 0]
        if real_bars:
            median_bar = sorted(real_bars)[len(real_bars) // 2]
            home_output_line = median_bar // bars_per_line
        else:
            home_output_line = 0

        home_bar_start = home_output_line * bars_per_line

        if home_output_line not in result:
            result[home_output_line] = {'pickup': [], 'bars': {}}

        entry = result[home_output_line]
        for bar_idx, text, continues_prev, beat_offset in syls:
            if bar_idx < home_bar_start:
                entry['pickup'].append((text, continues_prev))
            else:
                if bar_idx not in entry['bars']:
                    entry['bars'][bar_idx] = {'syls': [], 'first_beat': None}
                bar_entry = entry['bars'][bar_idx]
                bar_entry['syls'].append((text, continues_prev))
                if bar_entry['first_beat'] is None:
                    bar_entry['first_beat'] = beat_offset

    return result


def dehyphenate_group(syllable_tuples):
    """
    Join syllables into words. Input is [(text, continues_prev), ...].
    Syllables with continues_prev=True are joined to the previous syllable.
    Also handles trailing-hyphen syllables (e.g., "good-" + "bye" → "goodbye").
    """
    if not syllable_tuples:
        return ''

    words = []
    current = ''
    join_next = False  # previous syllable ended with -, join next to it

    for text, continues_prev in syllable_tuples:
        if (continues_prev or join_next) and current:
            current = current.rstrip('-') + text
        else:
            if current:
                words.append(current.rstrip('-'))
            current = text
        join_next = text.endswith('-') and len(text) > 1

    if current:
        words.append(current.rstrip('-'))

    return ' '.join(words)


def format_phrase_lyrics(phrase_data, bar_start, bar_count):
    """
    Format a phrase's syllables as caret-aligned lyrics with beat-offset dots.
    Dots before lyrics text indicate beats of rest before singing starts:
      ^word     = beat 1
      ^. word   = beat 2
      ^.. word  = beat 3
      ^... word = beat 4
    """
    if not phrase_data:
        return ''

    pickup = phrase_data.get('pickup', [])
    bars_dict = phrase_data.get('bars', {})

    if not pickup and not bars_dict:
        return ''

    parts = []

    # Leading text (pickup)
    if pickup:
        parts.append(dehyphenate_group(pickup) + ' ')

    # Per-bar text with carets and beat-offset dots
    for bar_idx in range(bar_start, bar_start + bar_count):
        bar_entry = bars_dict.get(bar_idx)
        if bar_entry:
            syls = bar_entry['syls']
            first_beat = bar_entry.get('first_beat', 0.0) or 0.0
            text = dehyphenate_group(syls)
            dots = '.' * int(round(first_beat)) if first_beat >= 0.5 else ''
            if dots:
                parts.append(f'^{dots} {text} ')
            else:
                parts.append(f'^{text} ')
        else:
            parts.append('^ ')

    # Strip trailing empty carets
    while parts and parts[-1].strip() in ('^', ''):
        parts.pop()

    if not parts:
        return ''

    result = ''.join(parts).rstrip()

    # If no pickup and only one bar has text, skip carets
    if not pickup:
        non_empty = [p for p in parts if p.strip().lstrip('^').lstrip('.').strip()]
        if len(non_empty) <= 1:
            return result.replace('^', '').strip()

    return result


def format_bars_line(bars, chords_per_line=4):
    """Format a list of bars into barstock bar lines, N bars per line."""
    lines = []
    for i in range(0, len(bars), chords_per_line):
        chunk = bars[i:i + chords_per_line]
        bar_strs = [' '.join(bar) for bar in chunk]
        line = '| ' + ' | '.join(bar_strs) + ' |'
        lines.append(line)
    return lines


def detect_key_minor(content, key_display):
    """Check if the key is minor based on melody block."""
    if re.search(r'\\key\s+\\refrainKey\s+\\minor', content):
        return key_display + 'm'
    return key_display


def _find_chordmode_var(content, name):
    """extract_block(), but only if `name` is directly assigned \\chordmode."""
    if re.search(rf'\b{re.escape(name)}\s*=\s*\\chordmode', content):
        return extract_block(content, name)
    return None


def _resolve_assoc_default_chords(content):
    """
    Resolve a Scheme `assoc` chord-set picker to the block it yields by default.

    Shape in the corpus:

        alternateChords = #(if (and (defined? 'alternateChords) alternateChords)
                            alternateChords
                            "hlrb")
        refrainChords = #(let ((v (assoc alternateChords
                                   (list
                                    (cons "hlrb" halLeonardRefrainChords)
                                    (cons "monk" monkFakeBookRefrainChords)))))
                          (if v (cdr v) #{ \\chordmode { } #}))

    Scheme names carry no backslash and need not start with "refrain"
    (Round Midnight's do not), so neither the alias scan nor the prefix
    fallback in choose_chord_block() can see them. Read the pairs, take the
    one keyed by alternateChords's default — the chord set the chart renders
    with when nobody picks one — and fall back to the first pair that names
    a real \\chordmode block.
    """
    picker = re.search(
        r'\brefrainChords\s*=\s*#\(.*?\bassoc\b(.+?)(?:\n\s*\n|\Z)', content, re.DOTALL)
    if not picker:
        return None
    pairs = re.findall(r'\(cons\s+"([^"]+)"\s+([A-Za-z_]\w*)\s*\)', picker.group(1))
    if not pairs:
        return None

    default_key = None
    default = re.search(
        r'\balternateChords\s*=\s*#\(if\b(.+?)(?:\n\s*\n|\Z)', content, re.DOTALL)
    if default:
        literals = re.findall(r'"([^"]+)"', default.group(1))
        if literals:
            default_key = literals[-1]

    ordered = [name for key, name in pairs if key == default_key]
    ordered += [name for key, name in pairs if key != default_key]
    for name in ordered:
        block = _find_chordmode_var(content, name)
        if block:
            return block
    return None


def choose_chord_block(content):
    """
    Pick the best chord block from the file.
    Prefer refrainHLChords (Hal Leonard), fall back to first refrainChords definition.

    The corpus has many ad hoc chord-variable names beyond the well-known
    ones (refrainUGChords, refrainChordsRay, refrainSimpleChords, ...), used
    either as a plain alias (`refrainChords = \\someName`), an alias wrapped
    in \\transpose (`refrainChords = \\transpose bf ef { \\someName }`), or
    picked by a Scheme `assoc` conditional (same pattern `alternateChords`
    uses in All of Me). Rather than enumerate every name seen in the corpus,
    resolve the alias generically: read whatever identifier(s) refrainChords/
    refrainHLChords's assignment references and use the first one that's
    actually defined as a \\chordmode block in the file. If that still comes
    up empty (e.g. an opaque Scheme conditional referencing names indirectly),
    fall back to the first refrain*-prefixed \\chordmode block in the file —
    on this corpus that's always the block one of those variables resolves to.
    """
    # Try HL chords first
    block = extract_block(content, 'refrainHLChords')
    if block:
        return block

    # Try direct refrainChords (not a Scheme conditional)
    block = extract_block(content, 'refrainChords')
    if block:
        return block

    # Try alternate names seen in the corpus
    for name in ['refrainRBOneChords', 'refrainAlternateChords', 'refrainNRChords']:
        block = extract_block(content, name)
        if block:
            return block

    # Alias resolution: refrainChords/refrainHLChords assigned to some other
    # identifier (bare, or wrapped e.g. in \transpose {...}). Pull every
    # backslash-identifier out of the assignment's right-hand side (up to the
    # next blank line or top-level assignment) and use the first one that's
    # actually a \chordmode block.
    for alias_var in ('refrainChords', 'refrainHLChords'):
        m = re.search(rf'\b{alias_var}\s*=\s*(.+?)(?:\n\s*\n|\Z)', content, re.DOTALL)
        if not m:
            continue
        rhs = m.group(1)
        if '\\chordmode' in rhs:
            continue  # handled above already; this is the literal-block case
        for ref_name in re.findall(r'\\([A-Za-z_][\w]*)', rhs):
            block = _find_chordmode_var(content, ref_name)
            if block:
                return block

    # Generic fallback: first refrain*-prefixed \chordmode block in the file
    # (covers Scheme `assoc` conditionals whose branches aren't textually
    # reachable from a simple alias scan above).
    for match in re.finditer(r'\b(refrain\w*)\s*=\s*\\chordmode', content):
        block = extract_block(content, match.group(1))
        if block:
            return block

    # Last resort: a Scheme `assoc` picker whose chord sets are not named
    # refrain* (Round Midnight: halLeonardRefrainChords, ...). Runs after the
    # steps above so no chart they already resolve changes its chords.
    return _resolve_assoc_default_chords(content)


def convert_ly_to_barstock(filepath, report_warnings=False):
    """
    Convert a LilyPond Core file to BarStock format string.

    If report_warnings is True, returns (barstock_text, warnings) where
    warnings is a list of human-readable strings describing anything the
    converter could not confidently handle (missing lyric alignment, bar
    count mismatches, etc.) — nothing is dropped silently; either it's in
    the chart or it's in this list.
    """
    with open(filepath, 'r') as f:
        content = f.read()

    # A few Core files are pure delegates: the whole file is just
    # `\include "../Core/<other file>.ly"` pointing at the real content
    # (e.g. "Round Midnight - Ly Core - Eb.ly" -> "... - Eb both.ly"). Follow
    # a single hop so these don't fall through as "no chord block found".
    delegate = re.search(r'\\include\s+"(\.\./Core/[^"]+\.ly)"', content)
    if delegate and not choose_chord_block(content) and not extract_block(content, 'refrainMelody'):
        delegate_path = os.path.normpath(os.path.join(os.path.dirname(filepath), delegate.group(1)))
        if os.path.isfile(delegate_path) and os.path.abspath(delegate_path) != os.path.abspath(filepath):
            with open(delegate_path, 'r') as f:
                content = f.read()

    warnings = []

    title = extract_header_field(content, 'title')
    composer = extract_header_field(content, 'composer')
    poet = extract_header_field(content, 'poet')
    key = extract_refrain_key(content)

    if not title:
        # A few delegate files (e.g. "Round Midnight - Ly Core - Eb.ly")
        # \include another Core file that carries all the musical content
        # but no header of its own — the title lives only in the *original*
        # filename, following the corpus's "<Title> - Ly Core - <Key>.ly"
        # convention.
        basename = os.path.basename(filepath)
        marker = ' - Ly Core - '
        if marker in basename:
            title = basename.split(marker)[0]
        if not title:
            warnings.append('no Title header found (checked headerTitle, title, and filename)')

    author_parts = []
    if composer:
        author_parts.append(composer)
    if poet:
        author_parts.append(f'(lyrics: {poet})')
    author = ' '.join(author_parts)

    melody_block = extract_block(content, 'refrainMelody')
    time_sig = extract_time_sig(melody_block)
    tempo = extract_tempo(melody_block)
    sections = extract_sections_from_melody(melody_block)

    key = detect_key_minor(content, key)

    chord_block = choose_chord_block(content)
    if not chord_block:
        error = f"# ERROR: No chord block found in {filepath}"
        return (error, ['no chord block found']) if report_warnings else error

    chords = parse_chordmode_block(chord_block)
    numerator = int(time_sig.split('/')[0])
    bars, has_pickup = chords_to_bars(chords, numerator)

    # Parse lyrics with melody-aware alignment
    lyrics_block = extract_block(content, 'refrainLyrics')
    melody_bar_data, melody_has_pickup = parse_melody_bars(melody_block)
    syllables = extract_syllables(lyrics_block)

    if lyrics_block and not melody_block:
        warnings.append('refrainLyrics present but refrainMelody missing — cannot align, no lyrics emitted')
    if lyrics_block and not syllables:
        warnings.append('refrainLyrics present but no syllables extracted from it')

    mapped, leftover = map_syllables_to_bars(syllables, melody_bar_data, melody_has_pickup)
    if leftover:
        preview = ' '.join(text for text, *_ in leftover[:8])
        warnings.append(
            f'{len(leftover)} lyric syllable(s) had no melody note left to align to '
            f'and were dropped: "{preview}{"..." if len(leftover) > 8 else ""}"'
        )

    # Adjust section bar numbers: if there's a pickup, melody bar counting
    # includes the pickup bar but chord bars don't, so offset by -1
    pickup_offset = 1 if has_pickup else 0
    section_starts = [(max(0, bar_num - pickup_offset), name) for bar_num, name in sections]

    if not section_starts:
        section_starts = [(0, '')]

    # Sanity check: the melody's total bar count should roughly match the
    # chord track's bar count. A large mismatch usually means the melody and
    # the chosen chord variant don't share the same bar structure (e.g. a
    # different chord voicing was written with a different rhythm), which
    # would otherwise silently misalign chords under section labels.
    melody_bar_total = len(melody_bar_data) - (1 if melody_has_pickup else 0)
    if bars and abs(len(bars) - melody_bar_total) > max(2, len(bars) // 8):
        warnings.append(
            f'bar count mismatch: melody sections imply {melody_bar_total} bar(s), '
            f'chosen chord block has {len(bars)} bar(s) — section/chord alignment may be off'
        )

    # Build phrase groups: lyrics lines mapped to output bar-lines
    bars_per_line = 4
    phrase_groups = build_phrase_groups(mapped, bars_per_line)

    # Emit barstock
    lines = []
    if warnings:
        for w in warnings:
            lines.append(f'# WARNING: {w}')
    # An empty "Title: " line would be misparsed by the barstock parser as a
    # stray lyrics line (HEADER_PATTERN requires a non-empty value) — only
    # emit header lines that actually have a value.
    if title:
        lines.append(f'Title: {title}')
    if author:
        lines.append(f'Author: {author}')
    lines.append(f'Key: {key}')
    if tempo:
        lines.append(f'Tempo: {tempo}')
    lines.append(f'Time: {time_sig}')
    lines.append('')

    output_line_idx = 0
    for sec_idx, (start_bar, sec_name) in enumerate(section_starts):
        if sec_idx > 0:
            lines.append('')

        if sec_name:
            lines.append(f'[{sec_name}]')

        if sec_idx + 1 < len(section_starts):
            end_bar = section_starts[sec_idx + 1][0]
        else:
            end_bar = len(bars)

        section_bars = bars[start_bar:end_bar]
        bar_lines = format_bars_line(section_bars, bars_per_line)
        for line_idx, bar_line in enumerate(bar_lines):
            lines.append(bar_line)
            bar_offset = start_bar + line_idx * bars_per_line
            bar_count = min(bars_per_line, end_bar - bar_offset)
            phrase = phrase_groups.get(output_line_idx)
            if phrase:
                lyric_line = format_phrase_lyrics(phrase, bar_offset, bar_count)
                if lyric_line:
                    lines.append(lyric_line)
            output_line_idx += 1

    text = '\n'.join(lines)
    return (text, warnings) if report_warnings else text


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print("Usage: python tools/ly_to_barstock.py <core-file.ly> [<core-file.ly> ...]")
        sys.exit(1)

    for filepath in sys.argv[1:]:
        result = convert_ly_to_barstock(filepath)
        print(result)
        print()
        print('---')
        print()
