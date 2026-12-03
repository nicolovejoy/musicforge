"""
SQLite database access layer for Jazz Picker catalog.
"""
import sqlite3
import json
import unicodedata
from pathlib import Path
from contextlib import contextmanager

# Database file paths
LOCAL_DB_PATH = Path('catalog.db')
S3_DB_KEY = 'catalog.db'

# Global connection (initialized on first use)
_db_path = None
_has_whatkey_octave = False
_has_available_options = False
_has_presets = False
_has_has_lyrics = False
_has_song_id = False
_has_work_title = False
_has_title_qualifier = False
_has_chart_id = False
_has_chart_sha256 = False
_has_public = False
_has_first_committed_at = False


def init_db(db_path=None):
    """Initialize database path. Call once at startup."""
    global _db_path, _has_whatkey_octave, _has_available_options, _has_presets, _has_has_lyrics, _has_song_id, _has_work_title, _has_title_qualifier, _has_chart_id, _has_chart_sha256, _has_public, _has_first_committed_at
    _db_path = db_path or LOCAL_DB_PATH

    if not Path(_db_path).exists():
        raise FileNotFoundError(f"Database not found: {_db_path}")

    # Verify we can connect and check schema
    with get_connection() as conn:
        cursor = conn.execute("SELECT COUNT(*) FROM songs")
        count = cursor.fetchone()[0]
        # Check optional columns (added in later sessions)
        col_names = [row[1] for row in conn.execute("PRAGMA table_info(songs)").fetchall()]
        _has_whatkey_octave = 'whatkey_octave' in col_names
        _has_available_options = 'available_options' in col_names
        _has_presets = 'presets' in col_names
        _has_has_lyrics = 'has_lyrics' in col_names
        _has_song_id = 'song_id' in col_names
        # work_title/title_qualifier are additive (#606): an older catalog.db
        # pulled from S3 before this change won't have them yet, so reads must
        # tolerate their absence and return None rather than fail.
        _has_work_title = 'work_title' in col_names
        _has_title_qualifier = 'title_qualifier' in col_names
        # chart_id/chart_sha256 are additive (stage 2): same tolerance for an older catalog.db.
        _has_chart_id = 'chart_id' in col_names
        _has_chart_sha256 = 'chart_sha256' in col_names
        # public is additive (#591): an older catalog.db reads every song as not public.
        _has_public = 'public' in col_names
        # first_committed_at is additive (#882): an older catalog.db reads None.
        _has_first_committed_at = 'first_committed_at' in col_names
        if not _has_whatkey_octave:
            print("⚠️  catalog.db missing whatkey_octave column — rebuild recommended")

    return count


@contextmanager
def get_connection():
    """Get a database connection. Use as context manager."""
    if _db_path is None:
        raise RuntimeError("Database not initialized. Call init_db() first.")

    conn = sqlite3.connect(_db_path)
    conn.row_factory = sqlite3.Row  # Enable column access by name
    try:
        yield conn
    finally:
        conn.close()


# Eric's Stage 4 renames where the new title is NOT a prefix of the old (so the
# LIKE-based variant fallback below cannot catch them). Splits like
# "Coquette" → "Coquette (1928 Sheet Music)" already resolve via the LIKE rule.
TITLE_RENAME_MAP = {
    'Crazy He Calls Me':              'Crazy He (She) Calls Me',
    "She's Funny That Way":           "She's (He's) Funny That Way",
    'Hallelujah I Love Him (Her) So': 'Hallelujah I Love Her (Him) So',
}


# Apostrophe look-alikes folded to the straight apostrophe U+0027 the catalog
# stores (#251): curly quotes from iPad smart-quote substitution, backtick,
# prime, the modifier-letter apostrophe, and acute accent. Keep identical to
# QUOTE_FOLD_MAP in app.py and the fold tables in textNormalize.ts /
# SortKeyUtils.swift — update all four together.
QUOTE_FOLD_MAP = str.maketrans({
    '‘': "'",  # LEFT SINGLE QUOTATION MARK
    '’': "'",  # RIGHT SINGLE QUOTATION MARK
    '‛': "'",  # SINGLE HIGH-REVERSED-9 QUOTATION MARK
    '`': "'",  # GRAVE ACCENT (backtick)
    '′': "'",  # PRIME
    'ʼ': "'",  # MODIFIER LETTER APOSTROPHE
    '´': "'",  # ACUTE ACCENT
})


def _fold_title(title):
    """Comparison form for titles: fold quote look-alikes to a straight
    apostrophe, then NFD, strip combining marks to ASCII, casefold.
    Comparison-time only — stored titles are never mutated. Mirrors the
    diacritic folding in textNormalize.ts / SortKeyUtils.swift."""
    title = title.translate(QUOTE_FOLD_MAP)
    return unicodedata.normalize('NFD', title).encode('ascii', 'ignore').decode().casefold()


def resolve_title(conn, title):
    """
    Resolve a song title, handling renames from filename-based to header-based titles.
    Tries exact match first, then the explicit Stage-4 rename map, then falls
    back to filename_title, LIKE-pattern variant matching, and finally a
    diacritic/case-folded scan (#223: titles from other platforms can differ
    only in Unicode form or dropped accents).
    Returns the canonical title or None if not found.
    """
    row = conn.execute("SELECT title FROM songs WHERE title = ?", (title,)).fetchone()
    if row:
        return row['title']
    # Eric's deliberate renames (Stage 4)
    canonical = TITLE_RENAME_MAP.get(title)
    if canonical:
        row = conn.execute("SELECT title FROM songs WHERE title = ?", (canonical,)).fetchone()
        if row:
            return row['title']
    # Fallback: the requested title might be an old filename-derived title
    row = conn.execute("SELECT title FROM songs WHERE filename_title = ?", (title,)).fetchone()
    if row:
        return row['title']
    # Fallback: disambiguated variants (e.g., "Some Tune" -> "Some Tune (Bass)")
    row = conn.execute(
        "SELECT title FROM songs WHERE title LIKE ? ORDER BY title LIMIT 1",
        (title + ' (%',)
    ).fetchone()
    if row:
        return row['title']
    # Fallback: fold both sides (NFC/NFD mismatch, dropped accents, case).
    # Full scan, but the catalog is ~800 rows and this only runs when every
    # binary match above missed. Exact folded match beats a folded variant.
    folded = _fold_title(title)
    variant = None
    for row in conn.execute("SELECT title FROM songs ORDER BY title"):
        cand = _fold_title(row['title'])
        if cand == folded:
            return row['title']
        if variant is None and cand.startswith(folded + ' ('):
            variant = row['title']
    return variant


def canonical_title(title):
    """Return the resolved canonical title, or None if not found.
    Thin top-level wrapper around resolve_title that opens its own connection
    so callers don't need one. Cheap — single indexed SELECT in the common
    exact-match path."""
    with get_connection() as conn:
        return resolve_title(conn, title)


def get_metadata():
    """Get catalog metadata."""
    with get_connection() as conn:
        cursor = conn.execute("SELECT key, value FROM metadata")
        return {row['key']: row['value'] for row in cursor.fetchall()}


def get_total_songs():
    """Get total number of songs."""
    with get_connection() as conn:
        cursor = conn.execute("SELECT COUNT(*) FROM songs")
        return cursor.fetchone()[0]


def get_all_songs():
    """
    Get all songs sorted alphabetically.
    Returns lightweight list with title, default_key, composer, multi-part info, tempo, and available params.
    """
    with get_connection() as conn:
        octave_col = ", whatkey_octave" if _has_whatkey_octave else ""
        options_col = ", available_options" if _has_available_options else ""
        presets_col = ", presets" if _has_presets else ""
        lyrics_col = ", has_lyrics" if _has_has_lyrics else ""
        song_id_col = ", song_id" if _has_song_id else ""
        work_title_col = ", work_title" if _has_work_title else ""
        title_qualifier_col = ", title_qualifier" if _has_title_qualifier else ""
        chart_id_col = ", chart_id" if _has_chart_id else ""
        chart_sha_col = ", chart_sha256" if _has_chart_sha256 else ""
        public_col = ", public" if _has_public else ""
        first_committed_col = ", first_committed_at" if _has_first_committed_at else ""
        cursor = conn.execute(
            f"SELECT title, default_key{octave_col}, composer, low_note_midi, high_note_midi, score_id, part_name, tempo_style, tempo_source, tempo_bpm, tempo_note_value, time_signature, available_params{options_col}{presets_col}{lyrics_col}{song_id_col}{chart_id_col}{chart_sha_col}{public_col}{first_committed_col}{work_title_col}{title_qualifier_col}, core_modified, source, core_files FROM songs ORDER BY title"
        )
        return [
            {
                'title': row['title'],
                'default_key': row['default_key'],
                'whatkey_octave': (row['whatkey_octave'] or 0) if _has_whatkey_octave else 0,
                'composer': row['composer'],
                'work_title': row['work_title'] if _has_work_title else None,
                'title_qualifier': row['title_qualifier'] if _has_title_qualifier else None,
                'low_note_midi': row['low_note_midi'],
                'high_note_midi': row['high_note_midi'],
                'score_id': row['score_id'],
                'part_name': row['part_name'],
                'tempo_style': row['tempo_style'],
                'tempo_source': row['tempo_source'],
                'tempo_bpm': row['tempo_bpm'],
                'tempo_note_value': row['tempo_note_value'],
                'time_signature': row['time_signature'],
                'available_params': json.loads(row['available_params']) if row['available_params'] else [],
                'available_options': (
                    json.loads(row['available_options']) if _has_available_options and row['available_options'] else None
                ),
                'presets': (
                    json.loads(row['presets']) if _has_presets and row['presets'] else []
                ),
                'has_lyrics': bool(row['has_lyrics']) if _has_has_lyrics else True,
                'song_id': row['song_id'] if _has_song_id else None,
                'chart_id': row['chart_id'] if _has_chart_id else None,
                'chart_sha256': row['chart_sha256'] if _has_chart_sha256 else None,
                'public': bool(row['public']) if _has_public else False,
                'first_committed_at': row['first_committed_at'] if _has_first_committed_at else None,
                'core_modified': row['core_modified'],
                'source': row['source'] if row['source'] else 'standard',
                'core_files': json.loads(row['core_files']) if row['core_files'] else [],
            }
            for row in cursor.fetchall()
        ]


def search_songs(query='', limit=50, offset=0):
    """
    Search songs by title.
    Returns list of song dicts and total count.
    """
    with get_connection() as conn:
        params = []

        # Base query
        work_title_col = ", work_title" if _has_work_title else ""
        title_qualifier_col = ", title_qualifier" if _has_title_qualifier else ""
        base_query = f"SELECT id, title, default_key, composer{work_title_col}{title_qualifier_col} FROM songs"

        # Build WHERE clause for search (check both title and filename_title
        # so searches without diacritics still find songs)
        if query:
            base_query += " WHERE (LOWER(title) LIKE ? OR LOWER(filename_title) LIKE ?)"
            params.append(f"%{query.lower()}%")
            params.append(f"%{query.lower()}%")

        base_query += " ORDER BY title"

        # Add pagination
        base_query += " LIMIT ? OFFSET ?"
        params.extend([limit, offset])

        cursor = conn.execute(base_query, params)
        songs = []
        for row in cursor.fetchall():
            songs.append({
                'title': row['title'],
                'default_key': row['default_key'],
                'composer': row['composer'],
                'work_title': row['work_title'] if _has_work_title else None,
                'title_qualifier': row['title_qualifier'] if _has_title_qualifier else None,
            })

        # Get total count (without pagination)
        count_query = "SELECT COUNT(*) FROM songs"
        if query:
            count_query += " WHERE (LOWER(title) LIKE ? OR LOWER(filename_title) LIKE ?)"
            count_params = [f"%{query.lower()}%", f"%{query.lower()}%"]
        else:
            count_params = []

        cursor = conn.execute(count_query, count_params)
        total = cursor.fetchone()[0]

        return songs, total


def get_song_by_title(title):
    """Get a song by title."""
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        octave_col = ", whatkey_octave" if _has_whatkey_octave else ""
        options_col = ", available_options" if _has_available_options else ""
        presets_col = ", presets" if _has_presets else ""
        lyrics_col = ", has_lyrics" if _has_has_lyrics else ""
        cursor = conn.execute(
            f"SELECT id, title, default_key{octave_col}{options_col}{presets_col}{lyrics_col}, core_files, low_note_midi, high_note_midi FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()

        if not row:
            return None

        return {
            'id': row['id'],
            'title': row['title'],
            'default_key': row['default_key'],
            'whatkey_octave': (row['whatkey_octave'] or 0) if _has_whatkey_octave else 0,
            'available_options': (
                json.loads(row['available_options'])
                if _has_available_options and row['available_options']
                else None
            ),
            'presets': (
                json.loads(row['presets']) if _has_presets and row['presets'] else []
            ),
            'has_lyrics': bool(row['has_lyrics']) if _has_has_lyrics else True,
            'core_files': json.loads(row['core_files']) if row['core_files'] else [],
            'low_note_midi': row['low_note_midi'],
            'high_note_midi': row['high_note_midi'],
        }


def get_song_default_key(title):
    """
    Get the default concert key for a song.
    Returns (key, clef, whatkey_octave) tuple, or ('c', 'treble', 0) if not found.
    Clef is always 'treble' - bass clef is determined by user's instrument setting.
    whatkey_octave: base octave from the static wrapper (e.g., 1 for c', 0 for c).
    """
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        octave_col = ", whatkey_octave" if _has_whatkey_octave else ""
        cursor = conn.execute(
            f"SELECT default_key{octave_col} FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()
        if row and row['default_key']:
            octave = (row['whatkey_octave'] or 0) if _has_whatkey_octave else 0
            return row['default_key'], 'treble', octave

        return 'c', 'treble', 0


def get_core_files(title):
    """Get core files for a song."""
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        cursor = conn.execute(
            "SELECT core_files FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()
        if row and row['core_files']:
            return json.loads(row['core_files'])
        return []


def song_exists(title):
    """Check if a song exists in the catalog."""
    with get_connection() as conn:
        return resolve_title(conn, title) is not None


def delete_song(title):
    """Delete a song from the catalog by title. Returns True if a row was deleted."""
    with get_connection() as conn:
        cursor = conn.execute("DELETE FROM songs WHERE title = ?", (title,))
        conn.commit()
        return cursor.rowcount > 0


def get_song_note_range(title):
    """
    Get the MIDI note range for a song's melody.
    Returns (low_note_midi, high_note_midi) tuple, or (None, None) if not found.
    """
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        cursor = conn.execute(
            "SELECT low_note_midi, high_note_midi FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()
        if row:
            return row['low_note_midi'], row['high_note_midi']
        return None, None


def get_song_source(title):
    """
    Get the source of a song ('standard' or 'custom').
    Returns 'standard' if not found.
    """
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        cursor = conn.execute(
            "SELECT source FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()
        if row and row['source']:
            return row['source']
        return 'standard'


def get_providers():
    """
    Get providers metadata including includeVersion for cache invalidation.
    Returns dict of provider objects, e.g.:
    {
        'standard': {'id': 'standard', 'name': 'Eric Royer', 'includeVersion': 'abc123'},
        'custom': {'id': 'custom', 'name': 'Custom Charts', 'includeVersion': 'abc123'}
    }
    """
    with get_connection() as conn:
        cursor = conn.execute(
            "SELECT value FROM metadata WHERE key = 'providers'"
        )
        row = cursor.fetchone()
        if row and row['value']:
            return json.loads(row['value'])
        return {}


def get_include_version(source='standard'):
    """
    Get the includeVersion for a source/provider.
    Returns None if not found.
    """
    providers = get_providers()
    provider = providers.get(source)
    if provider:
        return provider.get('includeVersion')
    return None


def get_song_core_modified(title):
    """
    Get the core_modified timestamp for a song.
    Returns ISO timestamp string or None if not found.
    """
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        cursor = conn.execute(
            "SELECT core_modified FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()
        if row and row['core_modified']:
            return row['core_modified']
        return None


def get_song_available_params(title):
    """
    Get the available wrapper parameters for a song.
    Returns list of parameter names or empty list if not found.
    """
    with get_connection() as conn:
        title = resolve_title(conn, title) or title
        cursor = conn.execute(
            "SELECT available_params FROM songs WHERE title = ?",
            (title,)
        )
        row = cursor.fetchone()
        if row and row['available_params']:
            return json.loads(row['available_params'])
        return []
