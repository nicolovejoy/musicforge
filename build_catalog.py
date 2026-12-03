#!/usr/bin/env python3
"""
Build Jazz Picker catalog from LilyPond wrapper files.

This script:
1. Scans lilypond-data/Wrappers/*.ly files
2. Extracts song title, default key, and core file references
3. Reads note ranges from pre-parsed range file (or generates via MIDI)
4. Stores everything in catalog.db (SQLite)

Usage:
    python build_catalog.py --ranges-file PATH  # Read ranges from Eric's parsed output (recommended)
    python build_catalog.py --skip-ranges       # Skip note ranges entirely (fast, no ranges)
    python build_catalog.py --limit 10          # Process only 10 songs (for testing)
    python build_catalog.py --custom-dir PATH   # Include custom charts from PATH/Wrappers/
"""

import sqlite3
import os
import re
import subprocess
import sys
import hashlib
import json
from pathlib import Path
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from utc_stamp import iso_utc_ms, parse_iso_utc
from chart_ids import ChartIdMap, ambiguous_stamps, extract_core_stamp, resolve_ambiguous
from wrapper_presets import (
    build_presets_by_core,
    core_filename_key,
    core_filename_key_label,
    parse_wrapper_file,
    to_catalog_preset,
    wrapper_tempo_override,
)
from tools.select_public_domain_songs import parse_headers, public_domain_cutoff_year, select_songs

# =============================================================================
# CONFIGURATION
# =============================================================================

# Paths
LILYPOND_DATA = Path(__file__).parent / "lilypond-data"
WRAPPERS_DIR = LILYPOND_DATA / "Wrappers"
CATALOG_DB = Path(__file__).parent / "catalog.db"

# Known wrapper parameters (from lilypond-data/Wrappers/parameters.txt)
# These are LilyPond variables that can be set to customize output
KNOWN_PARAMS = [
    'showLyrics',
    'withPianoAndBass',
    'objectGenderMale',
    'objectGenderFemale',
    'femaleSinger',
    'maleSinger',
    'useSimpleChords',
    'useAlternateChords',
    'useFirehouseChords',
    'useBillEvansChords',
    'useNOJamChords',
    'useNicoChords',
    'useDFBChords',
    'useDFBVersion',
    'noIntro',
]

# Known wrapper parameters that take string values (not booleans)
KNOWN_STRING_PARAMS = [
    'lyricsLanguage',
]


def load_registry_toggle_params(wrappers_dir: Path = WRAPPERS_DIR) -> set[str]:
    """Toggle names declared in Eric's Wrappers/options.json (#616).

    The list above is the pre-overhaul floor. Eric's options.json is the live
    source of truth for what the Chart Options dialog offers, so it has to be
    the source of truth here too: extract_available_params() filters each Core
    file's `(defined? 'x)` matches to the known set, and a toggle missing from
    that set means no song ever advertises it — which is half of why flipping
    his new `isMinor` toggle 400d.

    Fails soft: a missing or malformed options.json leaves only the hard-coded
    names, which is exactly the pre-#616 behaviour.
    """
    path = Path(wrappers_dir) / 'options.json'
    try:
        options = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        print(f"⚠️  Could not read {path} ({type(e).__name__}); "
              f"falling back to the hard-coded toggle list")
        return set()
    if not isinstance(options, list):
        print(f"⚠️  {path} is not a list of options; "
              f"falling back to the hard-coded toggle list")
        return set()
    return {o['name'] for o in options
            if isinstance(o, dict) and o.get('type') == 'toggle' and o.get('name')}


REGISTRY_TOGGLE_PARAMS = load_registry_toggle_params()

# =============================================================================
# CACHE INVALIDATION - Git dates and Include versioning
# =============================================================================

def get_git_commit_date(file_path: Path) -> str | None:
    """
    Get the ISO timestamp of the last git commit that modified a file.
    Returns None if file is not in git or git command fails.

    Runs git from the file's directory to handle submodules correctly.
    """
    try:
        # Run git from the file's directory (important for submodules)
        result = subprocess.run(
            ['git', 'log', '-1', '--format=%cI', '--', file_path.name],
            capture_output=True,
            text=True,
            timeout=5,
            cwd=file_path.parent
        )
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except (subprocess.TimeoutExpired, FileNotFoundError):
        pass
    return None


def get_first_commit_date(file_path: Path) -> str | None:
    """
    #882: when a Core file first entered git, as utc_stamp.iso_utc_ms.
    `--follow` carries the date across a rename; `--diff-filter=A` keeps only
    the commits that added the file, the last line being the oldest. None when
    the file has no history, the directory is not a git checkout, or git fails.
    """
    try:
        result = subprocess.run(
            ['git', 'log', '--follow', '--diff-filter=A', '--format=%cI', '--', file_path.name],
            capture_output=True,
            text=True,
            timeout=10,
            cwd=file_path.parent
        )
    except (subprocess.TimeoutExpired, FileNotFoundError, NotADirectoryError):
        return None
    lines = [line for line in result.stdout.splitlines() if line.strip()] if result.returncode == 0 else []
    parsed = parse_iso_utc(lines[-1]) if lines else None
    return iso_utc_ms(parsed) if parsed else None


def earliest_first_commit_date(file_paths) -> str | None:
    """The oldest get_first_commit_date across a song's Core files: when the
    song first appeared. None when no file has one."""
    dates = [d for d in map(get_first_commit_date, file_paths) if d]
    return min(dates, default=None)  # one fixed-width UTC form, so min by string is min by time


def latest_git_commit_date(file_paths) -> str | None:
    """
    The newest get_git_commit_date across a song's Core files, so a change to
    any of them stales its cached PDFs, not only a change to the first (#647).
    Compared as datetimes (offsets differ), returned as that file's own git
    string. Files with no git date are skipped; None when none has one.
    """
    dates = [d for d in map(get_git_commit_date, file_paths) if d]
    return max(dates, key=_git_date_sort_key, default=None)


def _git_date_sort_key(value: str) -> datetime:
    # git >= 2.45 prints a +00:00 commit as "...Z"; Python 3.10's
    # fromisoformat rejects the Z (3.11 accepts it).
    return datetime.fromisoformat(value[:-1] + '+00:00' if value.endswith('Z') else value)


def include_version_files(include_dir: Path) -> list[Path]:
    """The files the Include version covers: the top-level *.ily files, sorted by name."""
    return sorted(include_dir.glob("*.ily"))


def compute_include_version(include_dir: Path) -> str:
    """
    Compute a hash of all Include/*.ily files for cache invalidation.
    Returns first 12 chars of SHA256 hash.
    """
    if not include_dir.exists():
        return "unknown"

    hasher = hashlib.sha256()

    # Sort files for deterministic ordering
    ily_files = include_version_files(include_dir)

    for f in ily_files:
        # Hash filename and content
        hasher.update(f.name.encode())
        hasher.update(f.read_bytes())

    return hasher.hexdigest()[:12]

# =============================================================================
# RANGE FILE PARSING (Eric's parsed ambitus output)
# =============================================================================

def dutch_note_to_midi(note_str: str) -> int:
    """
    Convert Dutch LilyPond notation to MIDI note number.

    Format: [note][accidental][octave_marks]
    - Notes: c=0, d=2, e=4, f=5, g=7, a=9, b=11
    - Accidentals: 'is'=+1 (sharp), 'es'=-1 (flat), 'isis'=+2, 'eses'=-2
    - Octave: each "'" = +12, each "," = -12
    - Base: C (no marks) = MIDI 48 (C3)

    Examples: c'=60, b=59, d''=74, fis'=66, bes=58
    """
    NOTE_VALUES = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}
    BASE_OCTAVE = 48  # C with no octave marks = MIDI 48 (C3)

    if not note_str or note_str == 'none':
        return None

    note_str = note_str.strip()

    # Extract base note (first character)
    base_note = note_str[0].lower()
    if base_note not in NOTE_VALUES:
        raise ValueError(f"Invalid note: {note_str}")

    midi = BASE_OCTAVE + NOTE_VALUES[base_note]

    # Process rest of string for accidentals and octave marks
    rest = note_str[1:]

    # Count accidentals (Dutch: is=sharp, es=flat)
    # Handle 'isis', 'eses', 'is', 'es'
    while rest.startswith('isis'):
        midi += 2
        rest = rest[4:]
    while rest.startswith('eses'):
        midi -= 2
        rest = rest[4:]
    while rest.startswith('is'):
        midi += 1
        rest = rest[2:]
    while rest.startswith('es'):
        midi -= 1
        rest = rest[2:]
    # Handle 'as' as A-flat (Dutch quirk: aes -> as)
    if base_note == 'a' and note_str[1:].startswith('s') and not note_str[1:].startswith('is'):
        # 'as' means A-flat in Dutch
        midi -= 1
        rest = rest[1:] if rest.startswith('s') else rest

    # Count octave marks
    midi += rest.count("'") * 12
    midi -= rest.count(",") * 12

    return midi


def parse_ranges_file(filepath: Path) -> dict[str, tuple[int, int]]:
    """
    Parse Eric's range-data.txt file.

    Format (4 lines per entry, blank line between entries):
        filename.ly
        section_name
        low_note (Dutch notation)
        high_note (Dutch notation)

    Returns dict mapping filename -> (low_midi, high_midi).
    For files with multiple sections, returns overall min/max.
    """
    ranges = {}

    content = filepath.read_text()
    entries = content.strip().split('\n\n')

    for entry in entries:
        lines = entry.strip().split('\n')
        if len(lines) < 4:
            continue

        filename = lines[0].strip()
        # section = lines[1].strip()  # Not used, we combine sections
        low_str = lines[2].strip()
        high_str = lines[3].strip()

        if low_str == 'none' or high_str == 'none':
            continue

        try:
            low_midi = dutch_note_to_midi(low_str)
            high_midi = dutch_note_to_midi(high_str)
        except ValueError as e:
            print(f"  Warning: Could not parse range for {filename}: {e}")
            continue

        if low_midi is None or high_midi is None:
            continue

        # Combine with existing (for multi-section files)
        if filename in ranges:
            existing_low, existing_high = ranges[filename]
            ranges[filename] = (min(existing_low, low_midi), max(existing_high, high_midi))
        else:
            ranges[filename] = (low_midi, high_midi)

    return ranges

def midi_note_to_name(note: int) -> str:
    """Convert MIDI note number to note name (e.g., 60 -> 'C4')."""
    names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    octave = (note // 12) - 1
    name = names[note % 12]
    return f"{name}{octave}"


# =============================================================================
# WRAPPER FILE PARSING
# =============================================================================

def extract_title_from_core(core_filename: str, core_dir: Path = None) -> str | None:
    """
    Extract title from a Core LilyPond file's header block.

    Returns title string (whitespace-normalized) or None if not found.
    """
    base = core_dir if core_dir else LILYPOND_DATA / "Core"
    core_path = base / core_filename
    if not core_path.exists():
        return None

    content = core_path.read_text()

    # headerTitle since lilypond-lead-sheets 2197befd (header vars moved
    # inside scores); bare title for older/custom charts
    match = re.search(r'headerTitle\s*=\s*"([^"]+)"', content) or \
        re.search(r'title\s*=\s*"([^"]+)"', content)
    if match:
        # Normalize whitespace (some Core files have double spaces)
        return re.sub(r'\s+', ' ', match.group(1)).strip()

    return None


def extract_composer_from_core(core_filename: str, core_dir: Path = None) -> str | None:
    """
    Extract composer from a Core LilyPond file's header block.

    Returns composer name or None if not found.
    """
    base = core_dir if core_dir else LILYPOND_DATA / "Core"
    core_path = base / core_filename
    if not core_path.exists():
        return None

    content = core_path.read_text()

    # Match: composer = "Name" or composer = "Name Name"
    match = re.search(r'headerComposer\s*=\s*"([^"]+)"', content) or \
        re.search(r'composer\s*=\s*"([^"]+)"', content)
    if match:
        return match.group(1)

    return None


def extract_song_id_from_core(core_path: Path) -> str | None:
    """
    Extract the songID stamp from a Core LilyPond file (#88). The reader now
    lives in chart_ids.py (stage 2) so the catalog and the zip tool agree.

    Eric writes one of these into each Core file and never changes it:
        songID = "2026-06-01T22:14:05.720278Z"

    Format is an ISO 8601 UTC microsecond timestamp (27 chars). The stamp is
    per Core *file*, not per song: key-variant Core files for the same song
    each get their own stamp (e.g. "Stumbling - Ly Core - F.ly" and
    "- G.ly" carry two different songIDs, ~46ms apart — evidently authored
    together but stamped independently), so songID cannot be used to tell
    "same song, different key" apart from "different song, same filename
    title" — Core identity decides arrangement retention; composer comparison
    still rejects genuinely different songs. For unstamped legacy Cores,
    return None and rely on title fallback for resolution.
    """
    return extract_core_stamp(core_path)


def _normalize_composer(composer: str | None) -> str | None:
    """Light normalisation for composer-string comparison: strip, casefold,
    collapse internal whitespace. Returns None for missing/blank input."""
    if not composer:
        return None
    normalized = ' '.join(composer.split()).casefold()
    return normalized or None


def classify_title_collision(first: dict, current: dict) -> str:
    """Compare composers without deciding whether two wrappers are one chart.

    Equal composers ('same') or missing composers ('suspect') still require
    Core identity checks. Only wrappers of the same Core can be deduplicated;
    Stumbling F/G are distinct arrangements. Authored distinct header titles
    (such as the two 'Round Midnight editions) never reach this comparison.
    Two present, unequal composers remain a 'different' hard build failure.
    """
    first_composer = _normalize_composer(first.get('composer'))
    current_composer = _normalize_composer(current.get('composer'))
    if first_composer and current_composer:
        return 'different' if first_composer != current_composer else 'same'
    return 'suspect'


def classify_core_collision(first: dict, current: dict) -> tuple[str, bool]:
    """Return (skip/qualify/different, warn) for an original-title collision."""
    composer = classify_title_collision(first, current)
    if composer == 'different':
        return 'different', False
    same_core = (bool(first['core_identity']) and
                 first['core_identity'] == current['core_identity'])
    return ('skip' if same_core else 'qualify'), composer == 'suspect'


class CoreTitleCollisions:
    """Retained arrangements keyed by original titles, then resolved Core paths.

    Both builder loops share this state. A post-rename catalog title cannot
    hide subsequent duplicate wrappers, and identical basenames in standard
    and custom directories cannot accidentally collapse distinct files.
    Register only successfully inserted rows and rename by database row id,
    so the legacy filename-variant renames cannot invalidate our references.
    """

    def __init__(self):
        self.groups = {}
        self.rows = {}
        self.generated_titles = {}
        self.authored_titles = {}
        self.by_core = {}  # resolved Core set -> record of the row built from it

    @staticmethod
    def record(song: dict, wrapper: Path, core_dir: Path) -> dict:
        return dict(song=song, composer=song.get('composer'), wrapper=str(wrapper),
                    core_identity=tuple(sorted(str((core_dir / c).resolve())
                                               for c in song['core_files'])))

    @staticmethod
    def describe(record: dict) -> str:
        song = record['song']
        return (f"{record['wrapper']} (composer {record['composer']!r}, "
                f"songID {song.get('song_id')}, Cores {record['core_identity']})")

    def apply(self, conn: sqlite3.Connection, song: dict, wrapper: Path,
              core_dir: Path) -> bool:
        """Qualify distinct arrangements, return True only for an existing Core.

        Ambiguous labels and conflicting composers raise into main's existing
        error accumulator, so no successful build silently loses a chart.
        """
        group = self.groups.get((song['work_title'], song['filename_title']), {})
        current = self.record(song, wrapper, core_dir)
        # One row per Core (Nico, 2026-11-11): a wrapper of a Core set some
        # row is already built from adds no row, whatever its file name. Its
        # options still reach that row as a preset (build_presets_by_core
        # indexes every wrapper by Core). A new file name is worth a line in
        # the build log; another key under the same name is not.
        built = self.by_core.get(current['core_identity']) if current['core_identity'] else None
        if built is not None:
            if built['song']['filename_title'] != song['filename_title']:
                print(f"  WARNING: one row per Core: {wrapper.name} adds no row; its Core is "
                      f"already the row {built['song']['title']!r} from {Path(built['wrapper']).name}. "
                      "Its options stay a preset on that row.")
            return True
        if song['work_title'] in self.generated_titles:
            first = self.generated_titles[song['work_title']]
            raise ValueError(f"Generated qualifier conflicts with an authored header title: "
                             f"{self.describe(first)} vs {self.describe(current)} — "
                             "give the second arrangement its own header title")
        duplicate = False
        for first in group.values():
            decision, warn = classify_core_collision(first, current)
            pair = f"{self.describe(first)} vs {self.describe(current)}"
            if decision == 'different':
                raise ValueError(f"DIFFERENT SONGS share filename title "
                                 f"{song['filename_title']!r}: {pair} — give each "
                                 "song a distinguishing filename and header title")
            if warn:
                print(f"  WARNING: {pair} — composer missing or blank on at least "
                      "one side; deciding by Core identity")
            duplicate |= decision == 'skip'
        if duplicate:
            return True
        if not group:
            return False

        records = [*group.values(), current]
        labels = []
        for record in records:
            cores = record['song']['core_files']
            labels.append(core_filename_key_label(cores[0]) if len(cores) == 1 else None)
        # Case-insensitive uniqueness prevents F/f from masquerading as two keys.
        if None in labels or len({label.casefold() for label in labels}) != len(labels):
            details = ' vs '.join(self.describe(record) for record in records)
            raise ValueError(f"Cannot uniquely qualify distinct Cores: {details} — "
                             "give the second arrangement its own header title")

        for record, label in zip(records, labels):
            title = f"{record['song']['work_title']} ({label})"
            if title in self.authored_titles:
                first = self.authored_titles[title]
                raise ValueError(f"Generated qualifier conflicts with an authored header title: "
                                 f"{self.describe(first)} vs {self.describe(record)} — "
                                 "give the second arrangement its own header title")
            occupied = conn.execute('SELECT id FROM songs WHERE title = ?', (title,)).fetchone()
            if occupied and occupied[0] != record.get('row_id'):
                first = self.rows[occupied[0]]
                raise ValueError(f"Generated qualifier conflicts with an existing header title: "
                                 f"{self.describe(first)} vs {self.describe(record)} — "
                                 "give the second arrangement its own header title")

        # Validate every label before changing any row. The original work title
        # stays untouched, including for the retroactively renamed first row.
        for record, label in zip(records, labels):
            entry = record['song']
            title = f"{entry['work_title']} ({label})"
            if record is not current:
                conn.execute('UPDATE songs SET title = ?, title_qualifier = ? WHERE id = ?',
                             (title, label, record['row_id']))
            entry['title'] = title
            entry['title_qualifier'] = label
            self.generated_titles[title] = record
        return False

    def remember(self, conn: sqlite3.Connection, song: dict, wrapper: Path, core_dir: Path):
        record = self.record(song, wrapper, core_dir)
        record['row_id'] = conn.execute(
            'SELECT id FROM songs WHERE title = ?', (song['title'],)).fetchone()[0]
        self.rows[record['row_id']] = record
        self.authored_titles.setdefault(song['work_title'], record)
        self.groups.setdefault((song['work_title'], song['filename_title']), {})[
            record['core_identity']] = record
        if record['core_identity']:
            self.by_core.setdefault(record['core_identity'], record)


class CatalogTitles:
    """The build's title pass: a row's title is its Core's header title
    (extract_song_info), qualified when it collides with an earlier row.

    Two Cores with one header title and one filename title take their key
    labels (CoreTitleCollisions); two with different filename titles each take
    the part of the filename the other lacks ("We Three Kings of Orient Are
    (Waltz)"), renaming the first row in place. Both builder loops share one
    instance; tools/build_eric_bundle.py runs the same pass so a bundle chart
    carries the title of the catalog row built from its Core. The bundle runs
    it over Eric's Standard wrappers only, so a custom chart whose title
    collides with one of Eric's renames the hosted row here but not the
    bundle's chart.

    A Core set makes one row: a later wrapper of it, under any file name, is
    dropped (CoreTitleCollisions.by_core), so a title qualifier only ever
    separates distinct Cores.
    """

    def __init__(self):
        self.core_collisions = CoreTitleCollisions()
        self.seen_titles = {}  # header title -> filename_title of first song
        self.retroactively_renamed = set()  # header titles whose first entry was already renamed

    def qualify(self, conn: sqlite3.Connection, song: dict, wrapper: Path, core_dir: Path) -> bool:
        """Set song's work_title, title and title_qualifier; False when the build drops it.

        Dropped: a wrapper of a Core set already built (any file name), or a variant with no
        filename words to qualify it by. A qualifier may rename an earlier row
        in `conn` (by title or by row id).
        """
        # work_title is the title as the composer/header gave it, captured
        # before any disambiguation below may append a qualifier suffix to
        # song['title']. Always populated; title_qualifier stays None
        # unless a collision disambiguates this song.
        song['work_title'] = song['title']
        song['title_qualifier'] = None

        # Handle title collisions: when header title matches an existing song,
        # disambiguate variants or skip same-song-different-key duplicates
        if self.core_collisions.apply(conn, song, wrapper, core_dir):
            return False
        if song['title_qualifier'] is None and song['title'] in self.seen_titles:
            # Variant song — disambiguate using filename suffix
            original_title = song['title']
            first_fn = self.seen_titles[original_title]
            first_words = first_fn.split()
            current_words = song['filename_title'].split()
            common_len = sum(1 for a, b in zip(first_words, current_words) if a == b)

            # Retroactively disambiguate the first song (only once per collision group)
            if original_title not in self.retroactively_renamed:
                first_suffix = ' '.join(first_words[common_len:])
                first_suffix = first_suffix.strip('()') if first_suffix.startswith('(') else first_suffix
                if first_suffix:
                    first_new_title = f"{original_title} ({first_suffix})"
                    # work_title of the first row is already original_title
                    # (untouched); only title and title_qualifier change.
                    conn.execute("UPDATE songs SET title = ?, title_qualifier = ? WHERE title = ?",
                                 (first_new_title, first_suffix, original_title))
                    conn.commit()
                    print(f"  -> Retroactively disambiguated: {original_title} -> {first_new_title}")
                self.retroactively_renamed.add(original_title)

            # Disambiguate the current song
            current_suffix = ' '.join(current_words[common_len:])
            current_suffix = current_suffix.strip('()') if current_suffix.startswith('(') else current_suffix
            if current_suffix:
                song['title'] = f"{original_title} ({current_suffix})"
                song['title_qualifier'] = current_suffix
                print(f"  -> Disambiguated to: {song['title']}")
            else:
                print(f"  Skipping duplicate: {song['title']}")
                return False
        self.seen_titles[song['title']] = song['filename_title']
        return True

    def remember(self, conn: sqlite3.Connection, song: dict, wrapper: Path, core_dir: Path):
        """Register a row once it is inserted, so later Cores can collide with it."""
        self.core_collisions.remember(conn, song, wrapper, core_dir)


# A lyric variable assignment whose name starts with a real song-section word.
# This deliberately excludes Eric's disable-renames (xrefrainLyrics,
# NotRefrainLyrics, unsyncedrefrainLyrics, unsynchronizedRefrainLyrics) — those
# are defined-but-never-referenced and produce no rendered lyrics. (#140)
LYRIC_ASSIGN_RE = re.compile(
    r'^((?:refrain|verse|intro|outro|coda|bridge)[A-Za-z]*[Ll]yrics[A-Za-z]*)\s*=',
    re.MULTILINE,
)
# Start of the next top-level variable assignment — bounds a variable's value.
_NEXT_TOPLEVEL_RE = re.compile(r'^[A-Za-z][A-Za-z]*\s*=', re.MULTILINE)
_COMMENT_RE = re.compile(r'%.*')
_SCHEME_HEAD_RE = re.compile(r'#\([^)]*')
_LILY_CMD_RE = re.compile(r'\\[a-zA-Z]+')
_LYRIC_WORD_RE = re.compile(r"[A-Za-z][A-Za-z']{2,}")
# LilyPond/Scheme keywords that appear inside lyric value regions but aren't
# lyric syllables — don't let them count as content.
_LYRIC_NONWORDS = {
    'lyricmode', 'if', 'and', 'or', 'not', 'defined', 'equal',
    'set', 'override', 'markup', 'new', 'context',
}


def _region_has_lyric_words(region: str) -> bool:
    """True if a variable's value region contains real lyric syllables (≥2
    word tokens after stripping comments, Scheme heads, and \\commands)."""
    r = _COMMENT_RE.sub('', region)
    r = _SCHEME_HEAD_RE.sub(' ', r)
    r = _LILY_CMD_RE.sub(' ', r)
    words = [w for w in _LYRIC_WORD_RE.findall(r) if w.lower() not in _LYRIC_NONWORDS]
    return len(words) >= 2


def extract_has_lyrics(core_path: Path) -> bool:
    """A Core .ly file has lyrics iff it defines a section-prefixed lyric
    variable (refrain/verse/intro/outro/coda/bridge) whose value carries real
    syllables.

    Catches multi-part refrains (`refrainLyricsOne`), gendered/wrapped blocks
    (`refrainLyrics = #(if singerGender …)`), and verse/coda-only songs that the
    old `^refrainLyrics =` rule missed. Excludes empty `refrainLyrics = {}`
    scaffolds (chords-only lead sheets) and disable-renamed variables.

    Used to decide whether to surface the universal `hideLyrics` toggle. Defaults
    to True if the file is missing/unreadable (safer to show than silently hide).
    """
    if not core_path.exists():
        return True
    try:
        content = core_path.read_text(encoding='utf-8', errors='ignore')
    except OSError:
        return True
    for m in LYRIC_ASSIGN_RE.finditer(content):
        nxt = _NEXT_TOPLEVEL_RE.search(content, m.end())
        region = content[m.end():nxt.start() if nxt else len(content)]
        if _region_has_lyric_words(region):
            return True
    return False


def extract_available_params(core_path: Path) -> list[str]:
    """
    Scan a Core LilyPond file for available wrapper parameters.

    Looks for patterns like: (defined? 'paramName)
    Returns list of parameter names that are supported by this song.
    """
    if not core_path.exists():
        return []

    content = core_path.read_text()

    # Find all (defined? 'paramName) patterns
    # These indicate the song checks for and responds to this parameter
    matches = re.findall(r"\(defined\?\s+'(\w+)\)", content)

    # Filter to only known params (ignore internal ones like 'subtitle', 'whatKey').
    # REGISTRY_TOGGLE_PARAMS carries whatever toggles Eric's options.json
    # declares today, so a new one needs no edit here (#616).
    all_known = set(KNOWN_PARAMS) | set(KNOWN_STRING_PARAMS) | REGISTRY_TOGGLE_PARAMS
    available = [p for p in matches if p in all_known]

    # Return unique params, preserving order of first occurrence
    seen = set()
    unique = []
    for p in available:
        if p not in seen:
            seen.add(p)
            unique.append(p)

    return unique


def extract_customizer_from_core(core_path: Path) -> dict | None:
    """
    Extract the Customizer JSON block from a Core LilyPond file.

    Format (per Eric's chart-options overhaul, ref Wrappers/collect-customizers.py):
        %{
        "Customizer": { "toggles": [...], "choices": { "name": [default, ...] } }
        %}

    Conforms to Wrappers/customizer-schema.json. Returns the parsed dict, or None
    if the file has no Customizer block. Logs a warning on malformed JSON rather
    than aborting (Eric's script exits; we want catalog build to continue).
    """
    if not core_path.exists():
        return None

    content = core_path.read_text()

    # Mirror Eric's algorithm: find "Customizer", then ":", then "{", then raw_decode.
    key_idx = content.find('"Customizer"')
    if key_idx == -1:
        return None
    colon_idx = content.find(':', key_idx + len('"Customizer"'))
    if colon_idx == -1:
        return None
    brace_idx = content.find('{', colon_idx + 1)
    if brace_idx == -1:
        return None

    try:
        data, _ = json.JSONDecoder().raw_decode(content[brace_idx:])
        return data
    except json.JSONDecodeError as e:
        print(f"  ⚠ {core_path.name}: malformed Customizer JSON ({e})")
        return None


def split_tempo_description(description: str) -> tuple:
    """Split an engraved tempo string into (style, source).

    'Ballad [Chet Baker 1959]' -> ('Ballad', 'Chet Baker 1959')
    'Bright Swing'             -> ('Bright Swing', None)
    ''                         -> (None, None)

    Shared by the Core parser and the wrapper-override layer so both spell the
    attribution convention exactly once.
    """
    text = (description or '').strip()
    if not text:
        return None, None
    m = re.match(r'^(.+?)\s*\[(.+?)\]$', text)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    return text, None


def extract_tempo_from_core(core_path: Path) -> dict:
    """
    Extract tempo and time signature from a Core LilyPond file.

    Tempo formats (old):
      \tempo "Medium Swing [Artist Year]" 4 = 108
      \tempo "Ballad" 4 = 75
      \tempo "Freely"

    Tempo formats (new — note value encoded in command name):
      \tempoFour "Ballad [Artist Year]" 75
      \tempoEight "Medium [Artist Year]" 135
      \tempoHalf "Bright Swing" 100
      \tempoTwo "Bright Swing" 100
      \tempoTwoDot "Fast Waltz, in 1" 107
      \tempoFourDot "Medium" 55

    Time formats:
      \time 4/4
      \time 3/4
      \time 6/8

    Returns: {
        'tempo_style': str|None,      # "Medium Swing", "Ballad", "Freely"
        'tempo_source': str|None,     # "Artist Year" or None
        'tempo_bpm': int|None,        # 108 or None for Freely without BPM
        'tempo_note_value': int|None, # 4 (quarter note), 2 (half), 8 (eighth)
        'time_signature': str|None,   # "4/4", "3/4", "6/8"
        'tempo_macro': str|None,      # "Four"/"Eight"/... when the Core called
                                      # a tempo.ily macro, else None. Build-time
                                      # only — never persisted. A wrapper's
                                      # tempoIndication/tempoBPM are inert
                                      # unless a tempo.ily macro reads them.
    }
    """
    NOTE_VALUE_MAP = {'Four': 4, 'Eight': 8, 'Half': 2, 'Two': 2, 'TwoDot': 2, 'FourDot': 4}

    result = {
        'tempo_style': None,
        'tempo_source': None,
        'tempo_bpm': None,
        'tempo_note_value': None,
        'time_signature': None,
        'tempo_macro': None,
    }

    if not core_path.exists():
        return result

    content = core_path.read_text()

    # Try new format first: \tempoFour "Description" bpm
    new_match = re.search(r'\\tempo(FourDot|TwoDot|Four|Eight|Half|Two)\s+"([^"]+)"\s+(\d+)', content)
    if new_match:
        note_name = new_match.group(1)
        description = new_match.group(2)
        bpm = int(new_match.group(3))

        result['tempo_note_value'] = NOTE_VALUE_MAP[note_name]
        result['tempo_bpm'] = bpm
        result['tempo_macro'] = note_name

        # Parse description for style and source
        result['tempo_style'], result['tempo_source'] = split_tempo_description(description)
    else:
        # Fall back to old format: \tempo "Description" [note_value = bpm]
        tempo_match = re.search(r'\\tempo\s+"([^"]+)"(?:\s+(\d+)\s*=\s*(\d+))?', content)
        if tempo_match:
            description = tempo_match.group(1)
            note_value = tempo_match.group(2)
            bpm = tempo_match.group(3)

            result['tempo_style'], result['tempo_source'] = split_tempo_description(description)

            if note_value:
                result['tempo_note_value'] = int(note_value)
            if bpm:
                result['tempo_bpm'] = int(bpm)

    # Extract time signature: \time 4/4
    time_match = re.search(r'\\time\s+(\d+/\d+)', content)
    if time_match:
        result['time_signature'] = time_match.group(1)

    return result


def apply_wrapper_tempo_override(tempo_info: dict, override: dict) -> dict:
    """Layer a wrapper's tempoIndication/tempoBPM over the Core's tempo (#140
    Part B), reproducing what `lilypond-data/Include/tempo.ily` does at render
    time so the catalog's song-level tempo matches the engraved page.

    Eric authors the tempo in the Core (`\\tempoFour "Ballad [Ahmad Jamal 1955]"
    70`) and a wrapper may override it for its own rendition
    (`tempoIndication = "Slow Ballad [Bill Evans 1960]"`, `tempoBPM = 57`). The
    two variables override independently, so a wrapper can restate the BPM and
    keep the Core's text, or vice versa.

    Rules, each mirroring a guard in tempo.ily:
      - Nothing applies unless the Core actually called a tempo.ily macro
        (`tempo_macro`). LilyPond's builtin `\\tempo "..." 4 = 108` never reads
        the wrapper variables, so an override there would be a lie.
      - `tempoIndication` present -> replaces style/source (re-split on the
        `[attribution]` convention). Explicitly empty -> no text at all.
      - `tempoBPM` present -> replaces the BPM. `0` means "no BPM", matching
        `(not (eqv? bpm 0))`; the note value goes with it, since a text-only
        `\\tempo "Rubato"` engraves no note = bpm equation.
      - The note value itself is NEVER overridable: it is encoded in the macro
        NAME, which only the Core chooses. A wrapper's BPM is always expressed
        in the Core's unit.

    Returns a new dict; `tempo_info` is not mutated.
    """
    out = dict(tempo_info)
    if not out.get('tempo_macro'):
        return out

    if 'tempoIndication' in override:
        out['tempo_style'], out['tempo_source'] = split_tempo_description(
            override['tempoIndication']
        )

    if 'tempoBPM' in override:
        bpm = override['tempoBPM']
        if bpm:
            out['tempo_bpm'] = bpm
        else:
            out['tempo_bpm'] = None
            out['tempo_note_value'] = None

    return out


def extract_whatkey_octave(content: str) -> int:
    """Extract the octave modifier from a wrapper's whatKey line.

    Counts apostrophes (up) and commas (down) after the key name.
    Returns the net octave offset (e.g., 1 for "c'", -1 for "g,", 0 for "c").
    Only counts the treble-relevant part — bass wrappers are ignored by callers.
    """
    match = re.search(r"whatKey\s*=\s*([a-g][sf]*[',]*)", content, re.IGNORECASE)
    if not match:
        return 0
    whatkey = match.group(1)
    return whatkey.count("'") - whatkey.count(",")


def extract_song_info(wrapper_path: Path, core_dir: Path = None) -> dict:
    """
    Extract song info from wrapper filename and content.

    Filename format: 'Song Title - Ly - Key Variant.ly'
    Returns: {'title': str, 'default_key': str, 'core_files': list[str], 'composer': str|None, 'core_modified': str|None}

    Args:
        wrapper_path: Path to the wrapper .ly file
        core_dir: Directory containing Core files (for git date lookup)
    """
    name = wrapper_path.stem  # Remove .ly extension

    # Parse filename
    match = re.match(r'^(.+?) - Ly - ([A-Ga-g][#bsf]?m?)(?:\s|$)', name)
    if not match:
        raise ValueError(f"Cannot parse wrapper filename: {name}")

    title = match.group(1)
    default_key = match.group(2).lower()

    # Normalize key format to LilyPond notation:
    # - Keep 'm' suffix for minor keys (e.g., 'am', 'bfm')
    # - Convert '#' sharp to 's' (e.g., 'f#' -> 'fs', 'f#m' -> 'fsm')
    # - Convert 'b' flat to 'f' (e.g., 'bb' -> 'bf', 'bbm' -> 'bfm')
    default_key = default_key.replace('#', 's')  # Sharp notation
    # Convert flat notation: 'xb' or 'xbm' -> 'xf' or 'xfm'
    if len(default_key) >= 2 and default_key[1] == 'b':
        if len(default_key) == 2 or default_key[2:] == 'm':
            default_key = default_key[0] + 'f' + default_key[2:]

    # Extract core file references and whatKey octave from content
    content = wrapper_path.read_text()
    core_files = re.findall(r'\\include\s+"\.\.\/Core\/([^"]+)"', content)
    whatkey_octave = extract_whatkey_octave(content)

    # Extract title, composer, tempo, and available params from first core file
    # Use Core header title as authoritative source, fall back to filename
    filename_title = title
    composer = None
    core_modified = None
    first_committed_at = None
    tempo_info = {}
    available_params = []
    available_options = None
    has_lyrics = True
    song_id = None
    if core_files:
        header_title = extract_title_from_core(core_files[0], core_dir)
        if header_title:
            title = header_title
        composer = extract_composer_from_core(core_files[0], core_dir)
        # Get git commit date and other info from core file
        if core_dir:
            core_path = core_dir / core_files[0]
            if core_path.exists():
                core_modified = latest_git_commit_date(
                    core_dir / f for f in core_files if (core_dir / f).exists())
                first_committed_at = earliest_first_commit_date(
                    core_dir / f for f in core_files if (core_dir / f).exists())
                tempo_info = extract_tempo_from_core(core_path)
                available_params = extract_available_params(core_path)
                available_options = extract_customizer_from_core(core_path)
                has_lyrics = extract_has_lyrics(core_path)
                song_id = extract_song_id_from_core(core_path)
        else:
            # Fall back to standard location
            standard_core_path = LILYPOND_DATA / "Core" / core_files[0]
            if standard_core_path.exists():
                tempo_info = extract_tempo_from_core(standard_core_path)
                available_params = extract_available_params(standard_core_path)
                available_options = extract_customizer_from_core(standard_core_path)
                has_lyrics = extract_has_lyrics(standard_core_path)
                song_id = extract_song_id_from_core(standard_core_path)

    # #140 Part B: this wrapper IS the song's default rendition, so its own
    # tempoIndication/tempoBPM (when set) are the tempo the default PDF
    # engraves — they win over the Core's authored values, exactly as
    # tempo.ily resolves them at render time. `tempo_macro` is build-time only.
    if tempo_info:
        tempo_info = apply_wrapper_tempo_override(
            tempo_info, wrapper_tempo_override(content)
        )
        tempo_info.pop('tempo_macro', None)

    return {
        'title': title,
        'filename_title': filename_title,
        'default_key': default_key,
        'whatkey_octave': whatkey_octave,
        'core_files': core_files,
        'composer': composer,
        'core_modified': core_modified,
        'first_committed_at': first_committed_at,
        'available_params': available_params,
        'available_options': available_options,
        'has_lyrics': has_lyrics,
        'song_id': song_id,
        **tempo_info,
    }


def get_standard_wrappers(wrappers_dir: Path = WRAPPERS_DIR) -> list[Path]:
    """
    Get list of Standard wrapper files (one per song, no transpositions).

    Filters for files ending in exactly " Standard.ly" (not "Bass for Standard.ly").
    """
    wrappers = []
    for f in wrappers_dir.glob("*Standard.ly"):
        # Must end with exactly " Standard.ly" (excludes "Bass for Standard.ly", etc.)
        if f.name.endswith(" Standard.ly") and " for Standard.ly" not in f.name:
            wrappers.append(f)
    return sorted(wrappers)


def order_wrappers_by_standard_rule(wrappers: list[Path]) -> list[Path]:
    """Order wrappers so the song loop's first-wins logic picks the default
    wrapper per Eric's selection rule (#170): within each song group (filename
    prefix before ' - Ly - '), a wrapper whose subtitle declares "Standard Key"
    comes first, then the one whose key matches the Core filename key, then
    filename order for determinism. The filename '* Standard.ly' suffix means
    standard *instrument*, not standard key — a song can have several in
    different keys, and alphabetical order used to pick an Alternate Key one
    (e.g. Nature Boy Four: Dm before the Standard Key Em).

    Group order follows each group's first appearance in the input, so the
    downstream title-collision handling sees songs in the same order as before.
    """
    def rank(path: Path) -> tuple:
        try:
            p = parse_wrapper_file(path)
        except ValueError:
            return (1, 1, path.name)
        matches_core = p["key"] == core_filename_key(p.get("coreFile") or "")
        return (0 if p["isStandard"] else 1, 0 if matches_core else 1, path.name)

    groups: dict[str, list[Path]] = {}
    order: list[str] = []
    for w in wrappers:
        prefix = w.stem.split(" - Ly - ")[0]
        if prefix not in groups:
            groups[prefix] = []
            order.append(prefix)
        groups[prefix].append(w)

    out: list[Path] = []
    for prefix in order:
        out.extend(sorted(groups[prefix], key=rank))
    return out


# =============================================================================
# MULTI-PART SCORE DETECTION
# =============================================================================

# Known part name patterns (case-insensitive match)
PART_PATTERNS = [
    'Lead', 'Bass', 'Violin', 'Violin 2', 'Guitar', 'Clean Electric Guitar',
    'Trumpet', 'Alto Sax', 'Tenor Sax', 'Trombone', 'Piano', 'Drums',
    'Flute', 'Clarinet', 'Cello', 'Viola', 'Horn', 'Keyboard',
]


def parse_part_from_title(title: str) -> tuple[str | None, str | None]:
    """
    Parse a title to extract score_id and part_name.

    Titles like "Some Tune (Bass)" become:
      score_id = "Some Tune"
      part_name = "Bass"

    Titles without recognized part patterns return (None, None).
    Titles with parentheticals that aren't part names (e.g., "Once I Loved (Amor Em Paz)")
    also return (None, None).
    """
    # Match trailing parenthetical: "Title (Part Name)"
    match = re.match(r'^(.+?)\s+\(([^)]+)\)$', title)
    if not match:
        return None, None

    base_title = match.group(1)
    candidate_part = match.group(2)

    # Check if the parenthetical looks like a part name
    # Either matches known patterns or contains instrument-like words
    candidate_lower = candidate_part.lower()

    for pattern in PART_PATTERNS:
        if candidate_lower == pattern.lower():
            return base_title, candidate_part

    # Additional heuristics: contains numbers like "Violin 2" or short instrument names
    if re.match(r'^[A-Z][a-z]+(\s+\d+)?$', candidate_part):
        # Could be an instrument - but be conservative
        # Only treat as part if there are other songs with same base title
        # For now, return None - we'll do a second pass
        pass

    return None, None


# =============================================================================
# PUBLIC DOMAIN (#591)
# =============================================================================

# Charts Eric approved by name although the copyright rule does not select them
# (docs/decisions.md 2026-09-23, on #625): "We Three Kings", both versions (the
# Waltz and Five Four Cores share this headerTitle; the chart carried no year
# when he approved it). Keyed by Core headerTitle, exactly as parse_headers reads it.
PUBLIC_DOMAIN_EXCEPTIONS = frozenset({'We Three Kings of Orient Are'})


def public_domain_titles(core_dir: Path, *, current_year: int) -> set[str]:
    """Core headerTitles that are public domain in `current_year`.

    Same parser and selection as tools/select_public_domain_songs.py (rules in
    docs/decisions.md 2026-09-20: every copyright year must clear the cutoff,
    a yearless notice is not a signal, key variants that disagree are out),
    with the cutoff moving with the year, plus Eric's named exceptions. Only
    Eric's Core/ is the pool; custom charts are never public.
    """
    sources = {
        path.relative_to(core_dir).as_posix(): path.read_text(encoding='utf-8')
        for path in sorted(core_dir.rglob('*.ly'))
    }
    rows = select_songs(sources, current_year=current_year, cutoff=public_domain_cutoff_year(current_year))
    return {row.title for row in rows if row.candidate} | set(PUBLIC_DOMAIN_EXCEPTIONS)


def is_public_domain(song: dict, core_dir: Path, public_titles: set[str]) -> bool:
    """One flag per song: the headerTitles of the row's Cores decide it, so a
    key variant or a disambiguated catalog title inherits it unchanged.

    Every Core the wrapper includes must agree: each titled Core's headerTitle
    must be public, a missing Core makes the row not public, and a titleless
    delegate Core (shared lyrics and the like) does not vote. A row with no
    titled Core is not public.
    """
    titled = 0
    for name in song.get('core_files') or []:
        core_path = core_dir / name
        if not core_path.exists():
            return False
        title = parse_headers(core_path.read_text(encoding='utf-8')).get('headerTitle')
        if title is None:
            continue
        if title not in public_titles:
            return False
        titled += 1
    return titled > 0


# =============================================================================
# DATABASE
# =============================================================================

def create_database(db_path: Path) -> sqlite3.Connection:
    """Create fresh database with schema."""
    # Remove existing database
    if db_path.exists():
        db_path.unlink()

    conn = sqlite3.connect(db_path)

    conn.executescript("""
        CREATE TABLE songs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT UNIQUE NOT NULL,
            work_title TEXT,
            title_qualifier TEXT,
            filename_title TEXT,
            default_key TEXT DEFAULT 'c',
            whatkey_octave INTEGER DEFAULT 0,
            composer TEXT,
            core_files TEXT,
            low_note_midi INTEGER,
            high_note_midi INTEGER,
            source TEXT DEFAULT 'standard',
            core_modified TEXT,
            score_id TEXT,
            part_name TEXT,
            tempo_style TEXT,
            tempo_source TEXT,
            tempo_bpm INTEGER,
            tempo_note_value INTEGER,
            time_signature TEXT,
            available_params TEXT,
            available_options TEXT,
            presets TEXT,
            has_lyrics INTEGER NOT NULL DEFAULT 1,
            song_id TEXT,
            chart_id TEXT,
            chart_sha256 TEXT,
            public INTEGER NOT NULL DEFAULT 0,
            first_committed_at TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX idx_songs_title ON songs(title);
        CREATE INDEX idx_songs_composer ON songs(composer);
        CREATE INDEX idx_songs_source ON songs(source);
        CREATE INDEX idx_songs_score_id ON songs(score_id);
        CREATE INDEX idx_songs_song_id ON songs(song_id);
        CREATE INDEX idx_songs_chart_id ON songs(chart_id);

        CREATE TABLE metadata (
            key TEXT PRIMARY KEY,
            value TEXT
        );
    """)

    return conn


STANDARD_PUBLISHER = 'neonscribe'
CUSTOM_PUBLISHER = 'musicforge'


def assign_chart_identity(song: dict, source: str, core_dir: Path, id_map, ambiguous: dict[str, list[str]], *, now: str) -> dict:
    """The row's chart id (from the map, minting if new) and the sha256 of its Core bytes.

    standard: keyed by the Core's songID stamp, publisher neonscribe.
    custom:   keyed by `custom:<core filename>` (our files have no stamp), publisher musicforge.
    Never mints for a row on a shared stamp (ruling 4) or without a stamp; the
    hash is computed regardless so stage 5 can compare versions. `ambiguous`
    maps each shared stamp to its Core filenames: when the map already knows
    the stamp, the recorded Core keeps its id and the other files are new and
    unminted (resolve_ambiguous). Pure apart from reading the Core file and
    recording into `id_map`.
    """
    core_files = song.get('core_files') or []
    core_path = core_dir / core_files[0] if core_files else None
    if core_path is None or not core_path.exists():
        return {'chart_id': None, 'chart_sha256': None, 'skipped': 'no-core'}
    sha = hashlib.sha256(core_path.read_bytes()).hexdigest()
    if id_map is None:
        return {'chart_id': None, 'chart_sha256': sha, 'skipped': 'no-map'}
    if source == 'custom':
        key, publisher = f'custom:{core_path.name}', CUSTOM_PUBLISHER
    else:
        stamp = song.get('song_id')
        if not stamp:
            return {'chart_id': None, 'chart_sha256': sha, 'skipped': 'no-stamp'}
        if stamp in ambiguous and resolve_ambiguous(stamp, ambiguous[stamp], id_map) != core_path.name:
            return {'chart_id': None, 'chart_sha256': sha, 'skipped': 'ambiguous'}
        key, publisher = stamp, STANDARD_PUBLISHER
    return {'chart_id': id_map.mint(key, publisher, core_path.name, now=now), 'chart_sha256': sha, 'skipped': None}


def insert_song(conn: sqlite3.Connection, song: dict, source: str = 'standard'):
    """Insert a song into the database."""
    # Parse part info from title
    score_id, part_name = parse_part_from_title(song['title'])

    available_options = song.get('available_options')
    presets = song.get('presets')
    conn.execute("""
        INSERT INTO songs (title, work_title, title_qualifier, filename_title, default_key, whatkey_octave, composer, core_files, low_note_midi, high_note_midi, source, core_modified, score_id, part_name, tempo_style, tempo_source, tempo_bpm, tempo_note_value, time_signature, available_params, available_options, presets, has_lyrics, song_id, chart_id, chart_sha256, public, first_committed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        song['title'],
        song.get('work_title', song['title']),
        song.get('title_qualifier'),
        song.get('filename_title'),
        song['default_key'],
        song.get('whatkey_octave', 0),
        song.get('composer'),
        json.dumps(song.get('core_files', [])),
        song.get('low_note_midi'),
        song.get('high_note_midi'),
        source,
        song.get('core_modified'),
        score_id,
        part_name,
        song.get('tempo_style'),
        song.get('tempo_source'),
        song.get('tempo_bpm'),
        song.get('tempo_note_value'),
        song.get('time_signature'),
        json.dumps(song.get('available_params', [])),
        json.dumps(available_options) if available_options is not None else None,
        json.dumps(presets) if presets else None,
        1 if song.get('has_lyrics', True) else 0,
        song.get('song_id'),
        song.get('chart_id'),
        song.get('chart_sha256'),
        1 if song.get('public') else 0,
        song.get('first_committed_at'),
    ))


# =============================================================================
# MAIN
# =============================================================================

def main():
    import argparse

    parser = argparse.ArgumentParser(description="Build Jazz Picker catalog from LilyPond files")
    parser.add_argument("--ranges-file", type=str, help="Path to Eric's parsed range-data.txt file")
    parser.add_argument("--skip-ranges", action="store_true", help="Skip note ranges entirely")
    parser.add_argument("--limit", type=int, help="Limit number of songs to process (for testing)")
    parser.add_argument("--output", type=str, default=str(CATALOG_DB), help="Output database path")
    parser.add_argument("--custom-dir", type=str, help="Path to custom charts directory (e.g., custom-charts)")
    parser.add_argument("--chart-ids", type=str, help="Chart id map to read (catalog/chart_ids.json, or the copy fetched from S3)")
    parser.add_argument("--write-chart-ids", type=str, help="Write the map back here with this run's new mints (needs --chart-ids)")
    args = parser.parse_args()

    # Check lilypond-data exists
    if not WRAPPERS_DIR.exists():
        print(f"Error: lilypond-data not found at {LILYPOND_DATA}")
        print("Make sure the lilypond-data submodule is initialized.")
        exit(1)

    # Load ranges from file if provided
    ranges = {}
    if args.ranges_file:
        ranges_path = Path(args.ranges_file)
        if not ranges_path.exists():
            print(f"Error: Ranges file not found: {ranges_path}")
            exit(1)
        print(f"Loading note ranges from: {ranges_path}")
        ranges = parse_ranges_file(ranges_path)
        print(f"  Loaded ranges for {len(ranges)} files")

    # Get wrapper files, ordered so the Standard Key wrapper wins per song (#170)
    wrappers = order_wrappers_by_standard_rule(get_standard_wrappers())
    if args.limit:
        wrappers = wrappers[:args.limit]

    print(f"Processing {len(wrappers)} Standard wrapper files...")

    # Build the per-song preset catalog once: every wrapper (not just the
    # Standard one) grouped by Core file. Each song gets the presets of its
    # Core. Instrument-output renders are excluded. (#140 Part A)
    presets_by_core = build_presets_by_core(WRAPPERS_DIR)
    print(f"Indexed presets for {len(presets_by_core)} Core files")

    # Create database
    db_path = Path(args.output)
    conn = create_database(db_path)

    # Compute includeVersion for standard charts (Eric's lilypond-data/Include/)
    include_dir = LILYPOND_DATA / "Include"
    standard_include_version = compute_include_version(include_dir)
    print(f"Standard includeVersion: {standard_include_version}")

    # Standard Core directory
    standard_core_dir = LILYPOND_DATA / "Core"

    # Public-domain flag (#591): the cutoff moves each January, Pacific time.
    pd_year = datetime.now(ZoneInfo('America/Los_Angeles')).year
    public_titles = public_domain_titles(standard_core_dir, current_year=pd_year)
    print(f"Public domain: cutoff {public_domain_cutoff_year(pd_year)} ({pd_year}), "
          f"{len(public_titles)} Core titles incl. {len(PUBLIC_DOMAIN_EXCEPTIONS)} named exception(s)")

    # Chart id map (stage 2): read once, mint into it during the build, save after.
    id_map = None
    if args.write_chart_ids and not args.chart_ids:
        print("Error: --write-chart-ids needs --chart-ids", file=sys.stderr)
        exit(1)
    if args.chart_ids:
        try:
            id_map = ChartIdMap.load(Path(args.chart_ids))
        except FileNotFoundError:
            print(f"Error: chart id map not found: {args.chart_ids}", file=sys.stderr)
            exit(1)
        except ValueError as e:
            print(f"Error: {e}", file=sys.stderr)
            exit(1)
        print(f"Chart id map: {args.chart_ids} ({len(id_map)} ids)")
    build_now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    ambiguous = ambiguous_stamps(standard_core_dir.glob('*.ly')) if id_map is not None else {}
    for stamp in sorted(ambiguous):
        keeper = resolve_ambiguous(stamp, ambiguous[stamp], id_map)
        if keeper:
            others = ', '.join(n for n in ambiguous[stamp] if n != keeper)
            print(f"  \u26a0\ufe0f  stamp {stamp} is on more than one Core file; {keeper} keeps {id_map.get(stamp)}, "
                  f"{others} get no chart_id until re-stamped")
        else:
            print(f"  \u26a0\ufe0f  stamp {stamp} is on more than one Core file; those rows get no chart_id until one is re-stamped")
    id_stats = {'assigned': 0, 'no-stamp': 0, 'ambiguous': 0, 'no-core': 0}

    errors = []
    catalog_titles = CatalogTitles()
    songs_with_ranges = 0

    for i, wrapper in enumerate(wrappers, 1):
        try:
            # Extract song info from wrapper
            song = extract_song_info(wrapper, core_dir=standard_core_dir)
            song['presets'] = [
                to_catalog_preset(p, base_octave=song.get('whatkey_octave', 0))
                for c in song.get('core_files', [])
                for p in presets_by_core.get(c, [])
            ]
            # The catalog title: header title plus any collision qualifier (CatalogTitles).
            if not catalog_titles.qualify(conn, song, wrapper, standard_core_dir):
                continue

            # Look up note range from ranges file
            if not args.skip_ranges and wrapper.name in ranges:
                low, high = ranges[wrapper.name]
                song['low_note_midi'] = low
                song['high_note_midi'] = high
                songs_with_ranges += 1
                print(f"[{i}/{len(wrappers)}] {song['title']} -> {midi_note_to_name(low)} to {midi_note_to_name(high)}")
            else:
                print(f"[{i}/{len(wrappers)}] {song['title']}")

            # Insert into database
            ident = assign_chart_identity(song, 'standard', standard_core_dir, id_map, ambiguous, now=build_now)
            song['chart_id'], song['chart_sha256'] = ident['chart_id'], ident['chart_sha256']
            if ident['skipped'] in id_stats: id_stats[ident['skipped']] += 1
            elif ident['chart_id']: id_stats['assigned'] += 1
            song['public'] = is_public_domain(song, standard_core_dir, public_titles)
            insert_song(conn, song, source='standard')
            catalog_titles.remember(conn, song, wrapper, standard_core_dir)

        except Exception as e:
            error_msg = f"FAILED: {wrapper.name} - {e}"
            print(f"  -> {error_msg}")
            errors.append(error_msg)

    # Process custom charts if --custom-dir provided
    custom_count = 0
    custom_include_version = None
    if args.custom_dir:
        custom_dir = Path(args.custom_dir)
        custom_wrappers_dir = custom_dir / "Wrappers"
        custom_core_dir = custom_dir / "Core"

        # Custom charts use the same Include files as standard (for now)
        # In future, could have per-provider includes
        custom_include_version = standard_include_version

        if custom_wrappers_dir.exists():
            custom_wrappers = order_wrappers_by_standard_rule(get_standard_wrappers(custom_wrappers_dir))
            print(f"\nProcessing {len(custom_wrappers)} custom wrapper files from {custom_wrappers_dir}...")
            custom_presets_by_core = build_presets_by_core(custom_wrappers_dir)

            for wrapper in custom_wrappers:
                try:
                    song = extract_song_info(wrapper, core_dir=custom_core_dir)
                    song['presets'] = [
                        to_catalog_preset(p, base_octave=song.get('whatkey_octave', 0))
                        for c in song.get('core_files', [])
                        for p in custom_presets_by_core.get(c, [])
                    ]
                    # Title collisions with standard or other custom charts (CatalogTitles).
                    if not catalog_titles.qualify(conn, song, wrapper, custom_core_dir):
                        continue

                    # Custom charts don't have note ranges (yet)
                    print(f"[custom] {song['title']}")

                    ident = assign_chart_identity(song, 'custom', custom_core_dir, id_map, ambiguous, now=build_now)
                    song['chart_id'], song['chart_sha256'] = ident['chart_id'], ident['chart_sha256']
                    if ident['skipped'] in id_stats: id_stats[ident['skipped']] += 1
                    elif ident['chart_id']: id_stats['assigned'] += 1
                    song['public'] = False  # Core/ is the entire pool (2026-09-20)
                    insert_song(conn, song, source='custom')
                    catalog_titles.remember(conn, song, wrapper, custom_core_dir)
                    custom_count += 1

                except Exception as e:
                    error_msg = f"FAILED (custom): {wrapper.name} - {e}"
                    print(f"  -> {error_msg}")
                    errors.append(error_msg)
        else:
            print(f"Warning: Custom wrappers directory not found: {custom_wrappers_dir}")

    # Add metadata
    conn.execute("INSERT INTO metadata (key, value) VALUES (?, ?)",
                 ('built_at', datetime.now().isoformat()))
    song_count = conn.execute("SELECT count(*) FROM songs").fetchone()[0]
    public_count = conn.execute("SELECT count(*) FROM songs WHERE public = 1").fetchone()[0]
    conn.execute("INSERT INTO metadata (key, value) VALUES (?, ?)",
                 ('song_count', str(song_count)))

    # Store providers with includeVersion for cache invalidation
    providers = {
        'standard': {
            'id': 'standard',
            'name': 'Eric Royer',
            'includeVersion': standard_include_version,
        }
    }
    if custom_include_version:
        providers['custom'] = {
            'id': 'custom',
            'name': 'Custom Charts',
            'includeVersion': custom_include_version,
        }
    conn.execute("INSERT INTO metadata (key, value) VALUES (?, ?)",
                 ('providers', json.dumps(providers)))

    conn.commit()
    conn.close()

    # Report results
    print(f"\nCatalog built: {db_path}")
    print(f"  Songs: {song_count}")
    print(f"  Public domain: {public_count}")
    if custom_count > 0:
        print(f"  Custom charts: {custom_count}")
    if args.ranges_file:
        print(f"  With note ranges: {songs_with_ranges}")
    if id_map is not None:
        print(f"  Chart ids: {id_stats['assigned']} assigned, {len(id_map.new_mints)} minted this run, "
              f"{id_stats['no-stamp']} rows without (no stamp), {id_stats['ambiguous']} rows without (shared stamp), "
              f"{id_stats['no-core']} rows without (no Core file)")
        for key, chart_id in id_map.new_mints:
            print(f"    minted {chart_id}  <- {key}")
    else:
        print("  Chart ids: none (no --chart-ids)")

    # Fail on errors
    if errors:
        print(f"\n{'='*60}")
        print(f"BUILD FAILED - {len(errors)} error(s):")
        print("=" * 60)
        for err in errors:
            print(f"  {err}")
        exit(1)

    # Only a clean build persists its mints.
    if id_map is not None and args.write_chart_ids:
        id_map.save(Path(args.write_chart_ids))
        print(f"  Chart id map written: {args.write_chart_ids} ({len(id_map)} ids)")

    print("\nBuild completed successfully!")


if __name__ == "__main__":
    main()
