"""Tests for the #248 local PDF pre-warm CLI (tools/prewarm_pdfs.py).

This tool's entire safety story is "never reimplement the backend's cache-key
logic" — it imports app.py's own _compute_lilypond_cache_target /
_handle_lilypond_generate / _lilypond_cache_stale_reason rather than
duplicating the key/metadata formula. What IS reimplemented here, on purpose,
is the mapping from setlist/interchange data into a generate-request body —
that logic is covered directly, without needing Firestore/S3/LilyPond.

Run: python -m pytest test_prewarm_pdfs.py
"""

from types import SimpleNamespace

from tools.prewarm_pdfs import (
    build_request_body,
    format_result_row,
    missing_backend_attrs,
    parse_param_flags,
    process_task,
    task_from_interchange_song,
    task_from_setlist_item,
    REQUIRED_BACKEND_ATTRS,
)


# --- task_from_setlist_item -------------------------------------------------

def test_setlist_item_rendition_fields():
    item = {
        'songTitle': 'All of Me',
        'rendition': {
            'concertKey': 'ef',
            'octaveOffset': -1,
            'options': {'useAlternateChords': True},
            'lyricsLanguage': 'french',
        },
    }
    task = task_from_setlist_item(item, 'C', 'treble')
    assert task == {
        'title': 'All of Me',
        'concert_key': 'ef',
        'octave_offset': -1,
        'params': {'useAlternateChords': True, 'lyricsLanguage': 'french'},
        'transposition': 'C',
        'clef': 'treble',
    }


def test_setlist_item_legacy_fallback_when_no_rendition():
    item = {
        'songTitle': 'Autumn Leaves',
        'concertKey': 'g',
        'octaveOffset': 1,
        'params': {'femaleSinger': True},
        'lyricsLanguage': 'english',
    }
    task = task_from_setlist_item(item, 'Bb', 'treble')
    assert task['concert_key'] == 'g'
    assert task['octave_offset'] == 1
    assert task['params'] == {'femaleSinger': True, 'lyricsLanguage': 'english'}


def test_setlist_item_missing_octave_defaults_to_zero_not_none():
    # feedback_setlist_octave_semantic: no override = concert pitch (0), never
    # auto-calculate — this tool must never guess an octave.
    item = {'songTitle': 'Body and Soul', 'rendition': {'concertKey': 'df'}}
    task = task_from_setlist_item(item, 'C', 'treble')
    assert task['octave_offset'] == 0


def test_setlist_item_no_key_anywhere_gets_skip_reason_not_dropped():
    item = {'songTitle': 'Ghost Song', 'rendition': {}}
    task = task_from_setlist_item(item, 'C', 'treble')
    assert task is not None
    assert task['title'] == 'Ghost Song'
    assert 'skip_reason' in task


def test_setlist_item_set_break_returns_none():
    assert task_from_setlist_item({'isSetBreak': True}, 'C', 'treble') is None
    assert task_from_setlist_item({'break': True}, 'C', 'treble') is None


def test_setlist_item_no_title_returns_none():
    assert task_from_setlist_item({'rendition': {'concertKey': 'c'}}, 'C', 'treble') is None


def test_setlist_item_lyrics_language_does_not_override_explicit_param():
    item = {
        'songTitle': 'Corcovado',
        'rendition': {
            'concertKey': 'f',
            'options': {'lyricsLanguage': 'portuguese'},
            'lyricsLanguage': 'english',
        },
    }
    task = task_from_setlist_item(item, 'C', 'treble')
    # options already carries lyricsLanguage — the rendition-level field must
    # not clobber it.
    assert task['params']['lyricsLanguage'] == 'portuguese'


# --- task_from_interchange_song --------------------------------------------

def _fake_display_to_lily(key):
    table = {'Bb': 'bf', 'F#': 'fs', 'Gm': 'g', 'C': 'c'}
    return table[key]


def test_interchange_song_converts_ascii_key():
    song = {'title': 'Blue Bossa', 'key': 'Bb', 'octave': 1}
    task = task_from_interchange_song(song, 'C', 'treble', _fake_display_to_lily)
    assert task['concert_key'] == 'bf'
    assert task['octave_offset'] == 1


def test_interchange_song_strips_minor_suffix_via_display_to_lily():
    song = {'title': 'Autumn Leaves', 'key': 'Gm'}
    task = task_from_interchange_song(song, 'C', 'treble', _fake_display_to_lily)
    assert task['concert_key'] == 'g'


def test_interchange_song_no_key_leaves_concert_key_empty():
    # Per INTERCHANGE_FORMAT.md: no key = use catalog default. This pure
    # function can't do that lookup, so it leaves concert_key empty for the
    # caller (resolve_tasks) to fill in.
    song = {'title': 'All the Things You Are'}
    task = task_from_interchange_song(song, 'C', 'treble', _fake_display_to_lily)
    assert task['concert_key'] == ''
    assert 'skip_reason' not in task


def test_interchange_song_legacy_params_array_becomes_dict():
    song = {'title': 'X', 'key': 'C', 'params': ['useAlternateChords', 'noIntro']}
    task = task_from_interchange_song(song, 'C', 'treble', _fake_display_to_lily)
    assert task['params'] == {'useAlternateChords': True, 'noIntro': True}


def test_interchange_song_break_returns_none():
    assert task_from_interchange_song({'break': True}, 'C', 'treble', _fake_display_to_lily) is None


def test_interchange_song_language_folds_into_params():
    song = {'title': 'Agua de Beber', 'key': 'C', 'language': 'portuguese'}
    task = task_from_interchange_song(song, 'C', 'treble', _fake_display_to_lily)
    assert task['params']['lyricsLanguage'] == 'portuguese'


# --- build_request_body ------------------------------------------------------

def test_build_request_body_matches_generate_endpoint_shape():
    task = {
        'title': 'All of Me',
        'concert_key': 'c',
        'octave_offset': 0,
        'params': {'whatClef': 'alto'},
        'transposition': 'Bb',
        'clef': 'treble',
    }
    body = build_request_body(task)
    assert body == {
        'song': 'All of Me',
        'concert_key': 'c',
        'transposition': 'Bb',
        'clef': 'treble',
        'octave_offset': 0,
        'params': {'whatClef': 'alto'},
    }


# --- parse_param_flags -------------------------------------------------------

def test_parse_param_flags_bool_and_string():
    params = parse_param_flags(['whatClef=alto', 'useAlternateChords=true', 'noIntro=FALSE'])
    assert params == {'whatClef': 'alto', 'useAlternateChords': True, 'noIntro': False}


def test_parse_param_flags_rejects_missing_equals():
    import pytest
    with pytest.raises(ValueError):
        parse_param_flags(['whatClef'])


# --- missing_backend_attrs — the conservative-refusal contract --------------

def test_missing_backend_attrs_empty_when_all_present():
    stub = SimpleNamespace(**{name: lambda: None for name in REQUIRED_BACKEND_ATTRS})
    assert missing_backend_attrs(stub) == []


def test_missing_backend_attrs_flags_gaps():
    partial = SimpleNamespace(**{REQUIRED_BACKEND_ATTRS[0]: lambda: None})
    missing = missing_backend_attrs(partial)
    assert REQUIRED_BACKEND_ATTRS[0] not in missing
    assert set(missing) == set(REQUIRED_BACKEND_ATTRS[1:])


# --- format_result_row — smoke only, formatting isn't logic -----------------

def test_format_result_row_includes_title_and_status():
    row = format_result_row({'title': 'All of Me', 'status': 'HIT', 'concert_key': 'c'})
    assert 'All of Me' in row
    assert 'HIT' in row


# --- process_task dry run — the shared stale check decides HIT vs STALE (#647) --

def test_dry_run_classifies_core_modified_stamps_through_the_backend_check():
    """The dry run's counts come from app._lilypond_cache_stale_reason itself:
    a cached PDF without a coreModified stamp would recompile, and a catalog
    entry without core_modified is served from the cache."""
    import contextlib
    from unittest.mock import patch

    import app

    def backend_for(core_modified, cached_metadata):
        target = {'s3_bucket': 'b', 's3_key': 'generated/k.pdf', 'include_version': 'v1',
                  'core_modified': core_modified, 'song_title': 'All of Me'}
        return SimpleNamespace(
            app=SimpleNamespace(app_context=contextlib.nullcontext),
            _validate_generate_request=lambda body: ({'song_title': body['song'], 'wrapper_params': {}}, None),
            _load_song_metadata=lambda title: {'fmt': 'standard', 'available_params': set()},
            _compute_lilypond_cache_target=lambda args, meta: target,
            s3_client=SimpleNamespace(head_object=lambda **kw: {'Metadata': cached_metadata}),
            _lilypond_cache_stale_reason=app._lilypond_cache_stale_reason,
        )

    task = {'title': 'All of Me', 'concert_key': 'c', 'octave_offset': 0, 'params': {},
            'transposition': 'C', 'clef': 'treble'}
    cases = [
        ('2024-01-01T00:00:00+00:00', {'includeversion': 'v1'}, 'WOULD_COMPILE_STALE'),
        (None, {'includeversion': 'v1'}, 'HIT'),
        ('2024-01-01T00:00:00+00:00',
         {'includeversion': 'v1', 'coremodified': '2024-01-01T00:00:00+00:00'}, 'HIT'),
        ('2024-02-01T00:00:00+00:00',
         {'includeversion': 'v1', 'coremodified': '2024-01-01T00:00:00+00:00'}, 'WOULD_COMPILE_STALE'),
    ]
    with patch.object(app, 'log_event'):
        for core_modified, cached, expected in cases:
            result = process_task(backend_for(core_modified, cached), task, apply=False)
            assert result['status'] == expected, (core_modified, cached, result)
