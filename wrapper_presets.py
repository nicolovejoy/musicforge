"""Wrapper-level preset ingestion (issue #140, Part A — data only).

Eric authors a Core .ly per song plus N wrappers that re-render the song at
other (key, octave, clef) combinations. Each wrapper carries hand-curated
metadata in its header that the catalog build currently throws away:

    subtitle        — singer/voice/standard-key classification (free-form-ish)
    whatKey         — concert key + octave (octave already used elsewhere)
    whatClef        — clef
    tempoIndication — free-form tempo string, e.g. "Medium [Bill Holman ...]"
    tempoBPM        — integer, e.g. 112

Eric's model (confirmed 2026-05-28, refined 2026-05-30 on #140): a preset is
one row in "a catalog of predefined subtitles for certain keys of songs —
basically what the Wrappers folder is." A preset is a FULL render recipe:
{key, octave, clef, subtitle, options}, where `subtitle` is an ARBITRARY
free-form string and `options` carries every user-settable chart option the
wrapper sets (alternateChords, lyricsLanguage, hideLyrics, singerGender, ...).
Eric: "Any choice or option that could be supplied by a user should be
available as part of a wrapper." The structured fields derived from the
subtitle (isStandard / singers / notes) are a secondary index for the future
singer-key filter (#140 Part D / #92), never the source of truth —
`subtitleRaw` is canonical and always retained.

Two corrections from Eric's 2026-05-30 reply, baked in here:
  - VOICE TYPE IS NOT MODELED. "Alto Voice" / "Baritone Voice" are just
    gender-neutral stand-ins for Female / Male Singer, and even that is
    unreliable ("sometimes the alto singers are sopranos"). Eric: "There
    really isn't a good reason to be concerned with voice-type per se." The
    authoritative gender signal, when wanted, is the explicit `singerGender`
    wrapper variable (captured in `options`), never a string parsed out of the
    subtitle. So no `voiceType` field is emitted.
  - "STANDARD KEY" IS NOT PRIMARY. It is "an arbitrary designation"; there is
    no canonical key to flag. The default-key signal is POPULARITY — the count
    of singers who recorded a song in a key. `isStandard` survives only as a
    weak descriptive label; `singers` is the popularity counter.

`printNoteNames` is intentionally NOT captured: Eric confirmed it is a
per-USER setting ("always or never, nothing to do with the song"), so it lives
with clef in the profile / PersonalPresentation layer, not in a song preset.

This module is the pure, side-effect-free ingestion layer: parse one wrapper
into a preset dict, classify its subtitle, and group a directory of wrappers
by their Core file into per-song preset lists. No catalog/DB/Firestore writes
happen here — that wiring is deferred until the persisted shape is settled.

Design notes grounded in the real corpus (5,745 wrappers, 888 distinct
subtitles, surveyed 2026-05-28):

  - Transposing-instrument outputs ("Bb for Standard Key", "Standard Key for
    Viola", "Transposed for Eb instruments", "for Concert Key instruments")
    are NOT song presets — they feed the existing instrument-selector logic.
    They are parsed but flagged `isInstrumentOutput=True` and excluded by
    `build_presets_by_core`.
  - A comma BEFORE " Key" separates a multi-singer list
    ("Ella Fitzgerald, Sarah Vaughan Key"). A comma AFTER it introduces a
    trailing note ("Standard Key, Bill Evans Chords"). The two never collide.
  - tempoIndication is free-form with attribution, not a controlled
    Adagio/Moderato vocabulary (answers #140 Q4 from the data).
"""

from __future__ import annotations

import re
from pathlib import Path


# Base (non-singer) classification labels, matched as the core label that
# precedes " Key". Order matters: longer/more-specific first.
_STANDARD_LABELS = (
    "Original Standard",
    "Standard",
    "Django Fakebook",
    "Django",
)
_ALTERNATE_LABELS = (
    "Alternate",
)

# Transposing-instrument output markers. If the subtitle contains "<X> for "
# with one of these transposition tokens, or ends in a "for Viola"/instrument
# tail, it is an instrument render, not a song preset.
_TRANSPOSE_TOKENS = ("Bb", "Eb", "Bass", "F", "C", "A")

# Field extraction regexes (operate on raw wrapper text).
_RE_SUBTITLE = re.compile(r'^\s*subtitle\s*=\s*"([^"]*)"', re.MULTILINE)
_RE_WHATCLEF = re.compile(r'^\s*whatClef\s*=\s*"([^"]*)"', re.MULTILINE)
_RE_WHATKEY = re.compile(r"^\s*whatKey\s*=\s*([a-gA-G][sf]*[',]*)", re.MULTILINE)
_RE_TEMPO_IND = re.compile(r'^\s*tempoIndication\s*=\s*"([^"]*)"', re.MULTILINE)
_RE_TEMPO_BPM = re.compile(r"^\s*tempoBPM\s*=\s*(\d+)", re.MULTILINE)
_RE_CORE_INCLUDE = re.compile(r'\\include\s+"\.\./Core/([^"]+)"')
_RE_FILENAME = re.compile(r"^(.+?) - Ly - ([A-Ga-g][#bsf]?m?)(?:\s|$)")

# User-settable chart options a wrapper may carry. Per Eric (2026-05-30), any
# option a user could supply belongs on the preset so it is a full render
# recipe, not just a key. String-valued unless listed as bool. These are the
# four found in the surveyed corpus; add to these tuples as Eric adds options.
_OPTION_STR_FIELDS = ("alternateChords", "lyricsLanguage", "singerGender")
_OPTION_BOOL_FIELDS = ("hideLyrics",)
_RE_OPT_STR = {
    n: re.compile(r'^\s*%s\s*=\s*"([^"]*)"' % n, re.MULTILINE) for n in _OPTION_STR_FIELDS
}
_RE_OPT_BOOL = {
    n: re.compile(r"^\s*%s\s*=\s*##([tf])" % n, re.MULTILINE) for n in _OPTION_BOOL_FIELDS
}


def extract_options(content: str) -> dict:
    """Pull the user-settable chart options a wrapper sets into a recipe dict.
    Only present keys are included (feature-detected). String options keep
    their raw value ('billevans', 'french', 'female'); boolean options
    (hideLyrics) become real bools. `printNoteNames` is deliberately excluded —
    it is a per-user setting, not a per-song option."""
    opts: dict = {}
    for name, rx in _RE_OPT_STR.items():
        m = rx.search(content)
        if m:
            opts[name] = m.group(1)
    for name, rx in _RE_OPT_BOOL.items():
        m = rx.search(content)
        if m:
            opts[name] = m.group(1) == "t"
    return opts


def wrapper_tempo_override(content: str) -> dict:
    """Pull the tempo variables a wrapper sets, feature-detected.

    Eric's `lilypond-data/Include/tempo.ily` defines \\tempoFour, \\tempoEight,
    \\tempoTwo, \\tempoTwoDot and \\tempoFourDot. Each takes the Core's own
    indication + BPM as arguments but *overrides* them, independently, from the
    wrapper-level variables when those are defined:

        (if (defined? 'tempoIndication) (set! indication tempoIndication))
        (if (defined? 'tempoBPM)        (set! bpm tempoBPM))

    So absence and emptiness are different: no `tempoIndication` line means
    "keep the Core's text", while `tempoIndication = ""` means "render no text"
    (tempo.ily's `(not (string= indication ""))` guard). Likewise `tempoBPM = 0`
    means "render no BPM" (`(not (eqv? bpm 0))`), not "0 beats per minute".

    Returns a dict containing only the keys actually present in the wrapper —
    `{}` for the overwhelming majority of wrappers, which set neither. Callers
    must use `in` rather than truthiness to tell "absent" from "explicitly
    cleared".
    """
    out: dict = {}
    m = _RE_TEMPO_IND.search(content)
    if m:
        out["tempoIndication"] = m.group(1)
    m = _RE_TEMPO_BPM.search(content)
    if m:
        out["tempoBPM"] = int(m.group(1))
    return out


def normalize_key(raw: str) -> str:
    """Normalize a filename key token to LilyPond notation (mirrors
    build_catalog.extract_song_info): 'F#' -> 'fs', 'Bb' -> 'bf', 'Am' -> 'am'.
    """
    k = raw.lower()
    k = k.replace("#", "s")
    if len(k) >= 2 and k[1] == "b" and (len(k) == 2 or k[2:] == "m"):
        k = k[0] + "f" + k[2:]
    return k


_RE_CORE_KEY = re.compile(r" - Ly Core - (.+)\.ly$")


def core_filename_key(core_file: str) -> str | None:
    """Key from a Core filename ('X - Ly Core - Eb.ly' -> 'ef'), normalized to
    LilyPond notation. None when the name doesn't carry a key."""
    m = _RE_CORE_KEY.search(core_file)
    return normalize_key(m.group(1).strip()) if m else None


def core_filename_key_label(core_file: str) -> str | None:
    """Display key from a Core filename; Eric's s-spelled sharps display as #."""
    match = _RE_CORE_KEY.search(core_file)
    token = match.group(1).strip() if match else ''
    if not re.fullmatch(r'[A-Ga-g][#bs]?m?', token):
        return None
    return token.replace('s', '#')


def whatkey_octave(content: str) -> int:
    """Octave modifier from a wrapper's whatKey line: trailing `'` = +1 each,
    `,` = -1 each. Returns 0 when no whatKey or no modifier. Treble-relevant
    only (callers ignore bass wrappers)."""
    m = _RE_WHATKEY.search(content)
    if not m:
        return 0
    pitch = m.group(1)
    return pitch.count("'") - pitch.count(",")


def classify_subtitle(subtitle: str) -> dict:
    """Classify a raw subtitle string into structured preset fields.

    Returns a dict with keys:
        subtitleRaw       — the input, verbatim
        isInstrumentOutput— True for transposing-instrument renders (not a preset)
        isStandard, isAlternate — bool (weak labels; "Standard" is NOT primary)
        singers           — list[str] (named singers, split on commas) — the
                            per-key popularity signal
        notes             — free-form remainder | None

    Per Eric (#140, 2026-05-30): voice-type is not modeled (Alto/Baritone Voice
    are gender stand-ins, not a classification); the authoritative gender, when
    wanted, is the `singerGender` wrapper option, not the subtitle. subtitleRaw
    is always retained so re-classification is a pure recompute.
    """
    raw = (subtitle or "").strip()
    out = {
        "subtitleRaw": raw,
        "isInstrumentOutput": False,
        "isStandard": False,
        "isAlternate": False,
        "singers": [],
        "notes": None,
    }
    if not raw:
        return out

    # Instrument-output detection. These render the chart for a transposing
    # instrument and are consumed by the instrument selector, not surfaced as
    # song presets.
    #   "<token> for ... Key"            e.g. "Bb for Standard Key", "Bass for Alto Voice Key"
    #   "... Key for Viola" / other inst e.g. "Standard Key for Viola"
    #   "Transposed for ... instruments"
    #   "for Concert Key instruments" / "for Bb instruments"
    lowered = raw.lower()
    if (
        # "<token> ... for ..." — the ".*?" tolerates High/Low and source
        # typos ("Bb Hgh for ...") between the token and "for".
        re.match(r"^(%s)\b.*?\bfor\b" % "|".join(_TRANSPOSE_TOKENS), raw, re.IGNORECASE)
        or " key for viola" in lowered
        or lowered.startswith("transposed for")
        or re.match(r"^for\s+.*instruments?$", lowered)
        or lowered.endswith(" instruments")
        or lowered.endswith(" instrument")
    ):
        out["isInstrumentOutput"] = True
        return out

    # Split a trailing note that follows " Key, ...". Comma AFTER "Key".
    note = None
    m_keynote = re.match(r"^(.*?\bKey)\s*,\s*(.+)$", raw)
    core_label = raw
    if m_keynote:
        core_label = m_keynote.group(1)
        note = m_keynote.group(2).strip()

    # Strip a trailing parenthetical onto notes: "Neil Young Key (Capo 4)".
    m_paren = re.match(r"^(.*?)\s*\(([^)]*)\)\s*(Key)?\s*$", core_label)
    if m_paren and m_paren.group(2):
        paren = m_paren.group(2).strip()
        before = m_paren.group(1).strip()
        tail = (m_paren.group(3) or "").strip()
        core_label = (before + (" " + tail if tail else "")).strip()
        note = f"{note}; {paren}" if note else paren

    # Drop the trailing " Key" token to isolate the label.
    label = re.sub(r"\s*\bKey\s*$", "", core_label).strip()

    if not label:
        # Bare "Key" or unparseable — treat whole thing as a note.
        out["notes"] = note or raw
        return out

    # Real song presets are always "<label> Key". A subtitle with no "Key"
    # token at all is a free-form descriptor ("Waltz", "Bass Transcription",
    # "Quintuple Meter") — keep it as a note, never a singer/voice.
    if "key" not in lowered:
        out["notes"] = note or label
        return out

    # Voice-type labels ("Alto Voice", "Baritone Voice", ...) are recognized
    # only so they are NOT mis-parsed as a named singer. Eric: voice-type isn't
    # meaningful — don't classify it. The raw subtitle still carries the label.
    if re.match(r"^.*\bVoice$", label):
        out["notes"] = note
        return out

    # Standard / Alternate base labels.
    for std in _STANDARD_LABELS:
        if label == std:
            out["isStandard"] = True
            out["notes"] = note
            return out
    for alt in _ALTERNATE_LABELS:
        if label == alt:
            out["isAlternate"] = True
            out["notes"] = note
            return out

    # Otherwise: named singer(s). Comma BEFORE "Key" separates a list.
    singers = [s.strip() for s in label.split(",") if s.strip()]
    if singers:
        out["singers"] = singers
        out["notes"] = note
        return out

    out["notes"] = note or label
    return out


def parse_wrapper_content(content: str) -> dict:
    """Extract all preset-relevant fields from one wrapper's text.

    Returns a dict; missing fields are None (feature-detected). `coreFile` is
    the first `../Core/...` include, used to group wrappers by song.
    """
    subtitle_m = _RE_SUBTITLE.search(content)
    clef_m = _RE_WHATCLEF.search(content)
    tempo_ind_m = _RE_TEMPO_IND.search(content)
    tempo_bpm_m = _RE_TEMPO_BPM.search(content)
    core_m = _RE_CORE_INCLUDE.search(content)

    classified = classify_subtitle(subtitle_m.group(1) if subtitle_m else "")

    return {
        **classified,
        "clef": clef_m.group(1) if clef_m else None,
        "octave": whatkey_octave(content),
        "options": extract_options(content),
        "tempoIndication": tempo_ind_m.group(1) if tempo_ind_m else None,
        "tempoBPM": int(tempo_bpm_m.group(1)) if tempo_bpm_m else None,
        "coreFile": core_m.group(1) if core_m else None,
    }


def parse_wrapper_file(path: Path) -> dict:
    """Parse a wrapper file into a preset dict, adding `key` (from the
    filename) and `wrapperFile` (the stem). Raises ValueError on an
    unparseable filename."""
    stem = path.stem
    m = _RE_FILENAME.match(stem)
    if not m:
        raise ValueError(f"Cannot parse wrapper filename: {stem}")
    parsed = parse_wrapper_content(path.read_text())
    parsed["key"] = normalize_key(m.group(2))
    parsed["wrapperFile"] = stem
    return parsed


# Fields persisted per preset in the catalog. `subtitle` is canonical (the raw
# wrapper subtitle); `options` is the user-settable render recipe; the rest are
# the derived classification index + tempo. `coreFile`/`isInstrumentOutput`/
# `wrapperFile` are build-time only and dropped.
_CATALOG_PRESET_FIELDS = (
    "key",
    "octave",
    "clef",
    "options",
    "isStandard",
    "isAlternate",
    "singers",
    "notes",
    "tempoIndication",
    "tempoBPM",
)


def to_catalog_preset(preset: dict, base_octave: int = 0) -> dict:
    """Project a parsed wrapper preset onto the shape persisted in the catalog:
    `subtitle` (canonical raw subtitle) + `options` (render recipe) + the
    derived classification + tempo. Build-time-only keys (coreFile,
    isInstrumentOutput, wrapperFile) are dropped.

    `base_octave` is the song's default wrapper whatKey octave. Preset octaves
    are stored relative to it because the app's octave control is relative to
    the default wrapper base (the renderer adds `whatkey_octave` on top of the
    requested offset) — an absolute preset octave would double-count on songs
    whose default wrapper sits above octave 0 (#170).
    """
    out = {"subtitle": preset.get("subtitleRaw", "")}
    for f in _CATALOG_PRESET_FIELDS:
        out[f] = preset.get(f)
    if out.get("options") is None:
        out["options"] = {}
    out["octave"] = (preset.get("octave") or 0) - base_octave
    return out


def build_presets_by_core(wrappers_dir: Path) -> dict[str, list[dict]]:
    """Read every `*.ly` wrapper in `wrappers_dir` once and group song presets
    by Core file.

    Returns {coreFile: [preset, ...]} containing only real song presets
    (instrument-output renders excluded). Presets are sorted by key then
    wrapperFile for determinism. Wrappers with an unparseable filename or no
    Core include are skipped.
    """
    by_core: dict[str, list[dict]] = {}
    for f in sorted(wrappers_dir.glob("*.ly")):
        try:
            preset = parse_wrapper_file(f)
        except ValueError:
            continue
        if preset.get("isInstrumentOutput"):
            continue
        # A real song preset always carries a subtitle. Empty-subtitle
        # wrappers are bass-line / viola transcriptions that lack a header.
        if not preset.get("subtitleRaw"):
            continue
        core = preset.get("coreFile")
        if not core:
            continue
        by_core.setdefault(core, []).append(preset)
    for core in by_core:
        by_core[core].sort(key=lambda p: (p.get("key") or "", p.get("wrapperFile") or ""))
    return by_core
