"""BarStock chord transposition — Python port of frontend chartParser.ts transposeChord/transposeContent."""

import re

CHROMATIC_FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
CHROMATIC_SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

KEY_PREFERS_FLATS = {
    'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb',
    'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm',
}

NOTE_TO_SEMITONE = {
    'C': 0, 'B#': 0,
    'C#': 1, 'Db': 1,
    'D': 2,
    'D#': 3, 'Eb': 3,
    'E': 4, 'Fb': 4,
    'F': 5, 'E#': 5,
    'F#': 6, 'Gb': 6,
    'G': 7,
    'G#': 8, 'Ab': 8,
    'A': 9,
    'A#': 10, 'Bb': 10,
    'B': 11, 'Cb': 11,
}

# LilyPond key name -> chart display format
_LILY_TO_DISPLAY = {
    'c': 'C', 'cs': 'C#', 'df': 'Db', 'd': 'D', 'ds': 'D#', 'ef': 'Eb',
    'e': 'E', 'f': 'F', 'fs': 'F#', 'gf': 'Gb', 'g': 'G', 'gs': 'G#',
    'af': 'Ab', 'a': 'A', 'as': 'A#', 'bf': 'Bb', 'b': 'B',
}

_CHORD_RE = re.compile(r'([A-G][b#]?[^\s|]*)')
_ROOT_RE = re.compile(r'^([A-G][b#]?)')
_BASS_RE = re.compile(r'^(.*/)([A-G][b#]?)(.*)$')
_KEY_HEADER_RE = re.compile(r'^(\s*[Kk]ey\s*:\s*).+$')


def lily_to_display(lily_key: str) -> str:
    """Convert LilyPond key name to chart display format, minor-aware.
    e.g. 'ef' -> 'Eb', 'efm' -> 'Ebm' (#264)."""
    k = lily_key.lower()
    if len(k) > 1 and k.endswith('m') and k[:-1] in _LILY_TO_DISPLAY:
        return _LILY_TO_DISPLAY[k[:-1]] + 'm'
    return _LILY_TO_DISPLAY.get(k, lily_key)


# Inverse mapping: display format -> LilyPond key name
_DISPLAY_TO_LILY = {v: k for k, v in _LILY_TO_DISPLAY.items()}


def display_to_lily(display_key: str) -> str:
    """Convert chart display key to LilyPond format.

    Handles display format ('Eb' -> 'ef'), already-LilyPond ('ef' -> 'ef'),
    and lowercased display ('eb' -> 'ef'). Strips minor 'm' suffix.
    """
    display_key = fold_accidentals(display_key)
    base = re.sub(r'\s*(minor|min|major|maj)$', '', display_key, flags=re.IGNORECASE).rstrip('m')
    # Try direct lookup (display format like 'Eb', 'C#')
    if base in _DISPLAY_TO_LILY:
        return _DISPLAY_TO_LILY[base]
    # Try as already-LilyPond format
    if base.lower() in _LILY_TO_DISPLAY:
        return base.lower()
    # Try normalizing: lowercase, # -> s, b -> f (mirrors frontend normalizeKey)
    k = base.lower().replace('#', 's')
    if len(k) == 2 and k[1] == 'b':
        k = k[0] + 'f'
    if k in _LILY_TO_DISPLAY:
        return k
    return base.lower()


def fold_accidentals(key: str) -> str:
    """Trim surrounding space and fold Unicode accidentals to ASCII.

    Display code emits 'E♭'/'F♯'; stored fields occasionally carry those and
    padded values. Folding here keeps every reader on one alphabet (#240).
    """
    return key.strip().replace('♭', 'b').replace('♯', '#')


def normalize_lily_key(key: str) -> str:
    """Normalize a stored key name to LilyPond format, preserving minor-ness.

    The canonical stored form for #240: every reader routes a stored key
    through this so the two spellings that reach the same field resolve
    alike. display_to_lily() strips the mode — right for chord roots, wrong
    for key names ('cm' must stay 'cm', not become 'c'; #264). Accepts display
    ('Ebm', 'Eb'), already-LilyPond ('efm', 'ef'), word forms ('F min',
    'A minor'), Unicode accidentals ('E♭m') and padded values. Unknown roots
    come back lowercased with their mode intact rather than as garbage.

    Contract fixture: tests/fixtures/key-form-contracts.json.
    """
    key = fold_accidentals(key)
    wordless = re.sub(r'\s*(minor|min|major|maj)$', '', key, flags=re.IGNORECASE)
    word = key[len(wordless):].strip().lower()
    is_minor = word in ('minor', 'min') or \
        (word == '' and len(wordless) > 1 and wordless.endswith('m'))
    base = display_to_lily(key)
    return base + 'm' if is_minor else base


def normalize_concert_key(key: str) -> str:
    """Normalize a stored key for the concert-key API parameter (mode dropped).

    The render path transposes by pitch, so /api/v2/generate takes a plain
    root ('ef') and VALID_KEYS carries no minor forms. Mirrors the web client's
    normalizeKey(): tolerate every stored spelling, then drop the mode.
    """
    normalized = normalize_lily_key(key)
    return normalized[:-1] if len(normalized) > 1 and normalized.endswith('m') else normalized


def transpose_chord(chord: str, from_key: str, to_key: str) -> str:
    """Transpose a chord symbol from one key to another.

    Handles root + quality (e.g. "Cmaj7"), bass notes (e.g. "C/E"), and repeat signs.
    Keys should be in display format: 'C', 'Eb', 'F#', 'Am', etc.
    """
    if not chord or chord in ('%', '-'):
        return chord

    m = _ROOT_RE.match(chord)
    if not m:
        return chord

    root = m.group(1)
    rest = chord[len(root):]

    from_base = from_key.rstrip('m')
    to_base = to_key.rstrip('m')

    from_semi = NOTE_TO_SEMITONE.get(from_base, 0)
    to_semi = NOTE_TO_SEMITONE.get(to_base, 0)
    delta = (to_semi - from_semi + 12) % 12

    if delta == 0:
        return chord

    root_semi = NOTE_TO_SEMITONE.get(root)
    if root_semi is None:
        return chord

    chromatic = CHROMATIC_FLATS if to_key in KEY_PREFERS_FLATS else CHROMATIC_SHARPS
    new_root = chromatic[(root_semi + delta) % 12]

    # Transpose bass note if present (e.g. /E in Cmaj7/E)
    bass_m = _BASS_RE.match(rest)
    if bass_m:
        before_bass, bass, after_bass = bass_m.group(1), bass_m.group(2), bass_m.group(3)
        bass_semi = NOTE_TO_SEMITONE.get(bass)
        if bass_semi is not None:
            new_bass = chromatic[(bass_semi + delta) % 12]
            return new_root + before_bass + new_bass + after_bass

    return new_root + rest


def transpose_content(content: str, from_key: str, to_key: str) -> str:
    """Transpose all chords in raw chart text and update the Key: header.

    Keys should be in display format: 'C', 'Eb', 'F#', 'Am', etc.
    """
    if from_key == to_key:
        return content

    lines = []
    for line in content.split('\n'):
        # Update Key: header
        if _KEY_HEADER_RE.match(line):
            line = _KEY_HEADER_RE.sub(rf'\g<1>{to_key}', line)
            lines.append(line)
            continue

        # Transpose chords in bar lines
        if '|' in line:
            line = _CHORD_RE.sub(lambda m: transpose_chord(m.group(1), from_key, to_key), line)

        lines.append(line)

    return '\n'.join(lines)
