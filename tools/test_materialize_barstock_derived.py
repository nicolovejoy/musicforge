"""Tests for the pure logic in materialize_barstock_derived.py (#267 P2).

Only the no-I/O functions are exercised here (title resolution, path
mapping, doc-id derivation, doc assembly, warning-comment stripping) —
Firestore/backend-dependent code (process_title, _load_backend,
load_setlist_items) is I/O glue and isn't covered by unit tests, matching
the split in tools/test_ly_to_barstock_qa.py and the prewarm_pdfs pattern.
"""
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from materialize_barstock_derived import (  # noqa: E402
    build_derived_doc,
    derived_doc_id,
    missing_backend_attrs,
    resolve_core_path,
    strip_warning_comments,
    titles_from_setlist_items,
)


# ---------------------------------------------------------------------------
# titles_from_setlist_items
# ---------------------------------------------------------------------------

def test_titles_skips_set_breaks_and_blanks():
    items = [
        {'songTitle': 'All of Me'},
        {'isSetBreak': True},
        {'songTitle': ''},
        {'break': True, 'songTitle': 'ignored anyway'},
        {'songTitle': '  Autumn Leaves  '},
    ]
    assert titles_from_setlist_items(items) == ['All of Me', 'Autumn Leaves']


def test_titles_dedupes_preserving_first_seen_order():
    items = [
        {'songTitle': 'All of Me'},
        {'songTitle': 'Autumn Leaves'},
        {'songTitle': 'All of Me'},
    ]
    assert titles_from_setlist_items(items) == ['All of Me', 'Autumn Leaves']


def test_titles_empty_for_no_items():
    assert titles_from_setlist_items([]) == []


# ---------------------------------------------------------------------------
# resolve_core_path
# ---------------------------------------------------------------------------

def test_resolve_core_path_standard():
    path = resolve_core_path('standard', ['All of Me - Ly Core - C.ly'], 'lilypond-data', 'custom-charts')
    assert path == str(Path('lilypond-data') / 'Core' / 'All of Me - Ly Core - C.ly')


def test_resolve_core_path_custom():
    path = resolve_core_path('custom', ['My Song - Ly Core - Bb.ly'], 'lilypond-data', 'custom-charts')
    assert path == str(Path('custom-charts') / 'Core' / 'My Song - Ly Core - Bb.ly')


def test_resolve_core_path_none_for_barstock_and_pdf_upload():
    assert resolve_core_path('barstock', ['x.chart'], 'lilypond-data', 'custom-charts') is None
    assert resolve_core_path('pdf-upload', [], 'lilypond-data', 'custom-charts') is None


def test_resolve_core_path_none_when_no_core_files():
    assert resolve_core_path('standard', [], 'lilypond-data', 'custom-charts') is None
    assert resolve_core_path('standard', None, 'lilypond-data', 'custom-charts') is None


# ---------------------------------------------------------------------------
# derived_doc_id
# ---------------------------------------------------------------------------

def _fake_slugify(text):
    return text.lower().replace(' ', '-')


def test_derived_doc_id_prefers_song_id():
    assert derived_doc_id('abc123', 'All of Me', _fake_slugify) == 'abc123-derived'


def test_derived_doc_id_falls_back_to_slug():
    assert derived_doc_id(None, 'All of Me', _fake_slugify) == 'all-of-me-derived'
    assert derived_doc_id('', 'All of Me', _fake_slugify) == 'all-of-me-derived'


# ---------------------------------------------------------------------------
# strip_warning_comments
# ---------------------------------------------------------------------------

def test_strip_warning_comments_removes_only_warning_lines():
    text = (
        '# WARNING: no Title header found\n'
        '# WARNING: bar count mismatch\n'
        'Title: All of Me\n'
        'Key: C\n'
        '\n'
        '[A1]\n'
        '| C | E7 |\n'
    )
    stripped = strip_warning_comments(text)
    assert '# WARNING' not in stripped
    assert stripped.startswith('Title: All of Me')
    assert '| C | E7 |' in stripped


def test_strip_warning_comments_no_op_when_no_warnings():
    text = 'Title: All of Me\nKey: C\n\n[A1]\n| C | E7 |\n'
    assert strip_warning_comments(text) == text


# ---------------------------------------------------------------------------
# build_derived_doc
# ---------------------------------------------------------------------------

def test_build_derived_doc_shape():
    song_doc = {
        'songID': '2026-01-01T00:00:00Z',
        'coreModified': '2026-06-01T12:00:00Z',
        'defaultKey': 'c',
        'composer': 'Gerald Marks',
        'timeSignature': '4/4',
        'tempoBpm': 132,
    }
    now = datetime(2026, 7, 29, tzinfo=timezone.utc)
    doc = build_derived_doc(
        song_doc, 'standard', 'All of Me', 'Title: All of Me\n...',
        warnings=['1 lyric syllable dropped'],
        qa_checks={'runs': True, 'valid_barstock': True},
        core_file='lilypond-data/Core/All of Me - Ly Core - C.ly',
        now=now,
    )
    assert doc['title'] == 'All of Me'
    assert doc['format'] == 'barstock'
    assert doc['derived'] is True
    assert doc['ownerId'] is None
    assert doc['sourceSongId'] == '2026-01-01T00:00:00Z'
    assert doc['sourceTitle'] == 'All of Me'
    assert doc['sourceFormat'] == 'standard'
    assert doc['sourceCoreFile'] == 'lilypond-data/Core/All of Me - Ly Core - C.ly'
    assert doc['sourceCoreModified'] == '2026-06-01T12:00:00Z'
    assert doc['defaultKey'] == 'c'
    assert doc['composer'] == 'Gerald Marks'
    assert doc['timeSignature'] == '4/4'
    assert doc['tempoBpm'] == 132
    assert doc['chartContent'] == 'Title: All of Me\n...'
    assert doc['warnings'] == ['1 lyric syllable dropped']
    assert doc['qaChecks'] == {'runs': True, 'valid_barstock': True}
    assert doc['converterVersion']
    assert doc['audiences'] == ['public']
    assert doc['generatedAt'] == now
    assert doc['updatedAt'] == now


def test_build_derived_doc_handles_missing_song_id():
    song_doc = {'defaultKey': 'c'}
    now = datetime.now(timezone.utc)
    doc = build_derived_doc(song_doc, 'custom', 'Some Song', 'Title: Some Song', [], {}, 'x.ly', now)
    assert doc['sourceSongId'] is None
    assert doc['composer'] is None


# ---------------------------------------------------------------------------
# missing_backend_attrs
# ---------------------------------------------------------------------------

class _FakeBackend:
    def _load_song_metadata(self, title):
        return None


def test_missing_backend_attrs_reports_absent_names():
    class Empty:
        pass
    assert set(missing_backend_attrs(Empty())) == {'_load_song_metadata', 'slugify'}


def test_missing_backend_attrs_empty_when_present():
    backend = _FakeBackend()
    backend.slugify = lambda t: t
    assert missing_backend_attrs(backend) == []
