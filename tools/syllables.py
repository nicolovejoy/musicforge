"""Orthographic syllable boundaries for chord-anchor snapping.

Eric, #304: "Can we put the chords on syllable boundaries? That makes more
sense than random letters. But we don't want extra space between syllables in
a word." A chord's measured position lands wherever Word's geometry puts it --
often one character into a word -- and snapping that to the onset of the
syllable it falls in is both closer to the author's intent and stable against
sub-character measurement noise.

HYBRID, by design. `pyphen`'s Hunspell dictionaries get polysyllabic structure
right where they fire ("what-ev-er", "wednes-day", "ev-ery-thing") but refuse
any boundary that would strand a single letter, so they leave "again", "away",
"about" -- and, less explicably, "prison" -- whole. The vowel-group heuristic
below fills in exactly those, and takes over entirely when pyphen is absent
(it arrives transitively via weasyprint; nothing here requires it).

Neither source is authoritative English syllabification -- that needs stress,
which orthography does not carry. See #304 for Eric's stress-placement ask,
which would need phonemic data (CMUdict) plus grapheme alignment.
"""

try:                                            # pragma: no cover - env-dependent
    import pyphen
    _DIC = pyphen.Pyphen(lang="en_US")
except Exception:                               # pragma: no cover - env-dependent
    _DIC = None

_VOWELS = set("aeiou")

# Consonant pairs that behave as one sound and must not be split between.
_DIGRAPHS = ("th", "ch", "sh", "ph", "wh", "ck", "ng", "gh", "qu")


def _is_vowel(word, i):
    """`y` counts as a vowel except word-initially ("you", "yes")."""
    ch = word[i].lower()
    if ch in _VOWELS:
        return True
    return ch == "y" and i > 0


def _vowel_groups(word):
    """(start, end) of each run of vowel letters, silent final `e` removed."""
    groups = []
    i = 0
    while i < len(word):
        if _is_vowel(word, i):
            j = i
            while j < len(word) and _is_vowel(word, j):
                j += 1
            groups.append((i, j))
            i = j
        else:
            i += 1

    # Silent final "e": "time" is one syllable, not "ti-me". Kept when it is
    # the word's only vowel ("the") or forms a "-le" syllable ("lit-tle").
    if len(groups) > 1:
        start, end = groups[-1]
        if end == len(word) and word[start:end].lower() == "e":
            preceded_by_l = start >= 1 and word[start - 1].lower() == "l"
            if not preceded_by_l:
                groups.pop()
    return groups


def _heuristic_starts(word):
    """Syllable onsets from vowel groups and the consonant runs between them."""
    groups = _vowel_groups(word)
    if len(groups) < 2:
        return [0]

    starts = [0]
    for (_, prev_end), (next_start, _) in zip(groups, groups[1:]):
        gap = next_start - prev_end                  # consonants between vowels
        if gap == 0:
            boundary = next_start                    # "cre-ate"
        elif gap == 1:
            boundary = prev_end                      # V-CV: "a-gain", "pri-son"
        else:
            pair = word[prev_end:prev_end + 2].lower()
            if gap == 2 and pair in _DIGRAPHS:
                boundary = prev_end                  # keep "th"/"ck" together
            else:
                boundary = prev_end + 1              # VC-CV: "gon-na", "lit-tle"
        if boundary > starts[-1]:
            starts.append(boundary)
    return starts


def _pyphen_starts(word):
    """Syllable onsets from the hyphenation dictionary, or None if it declines."""
    if _DIC is None:
        return None
    marked = _DIC.inserted(word, hyphen="\x00")
    if "\x00" not in marked:
        return None                                  # dictionary offers no split
    starts, pos = [0], 0
    for piece in marked.split("\x00")[:-1]:
        pos += len(piece)
        starts.append(pos)
    return starts


def syllable_starts(word):
    """Character offsets within `word` that begin a syllable. Always starts [0].

    Offsets index `word` itself, so they can be added to a word's position in
    a lyric line to get absolute indices.
    """
    if not word:
        return [0]
    return _pyphen_starts(word) or _heuristic_starts(word)


def snap_to_syllable_start(word, offset):
    """Largest syllable onset at or before `offset`. Never moves right."""
    if not word or offset <= 0:
        return 0
    best = 0
    for start in syllable_starts(word):
        if start <= offset:
            best = start
        else:
            break
    return best
