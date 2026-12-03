"""Tests for the #88 setlist songID backfill (tools/backfill_setlist_song_ids.py).

The backfill runs once against production Firestore, so the pure matching
logic is extracted from Firestore I/O and covered here: title normalization,
catalog-map building, and the per-item fill decision (skip set breaks, skip
already-tagged, leave unmatched alone, idempotent re-runs).

Run: python -m pytest test_backfill_setlist_song_ids.py
"""

from tools.backfill_setlist_song_ids import (
    normalize_title,
    core_title,
    build_catalog_map,
    build_core_map,
    fill_setlist_items,
)


# --- normalize_title -------------------------------------------------------

def test_normalize_strips_diacritics():
    assert normalize_title('Água de Beber') == 'agua de beber'


def test_normalize_strips_leading_article():
    assert normalize_title('The Sun Rises') == 'sun rises'
    assert normalize_title('A Foggy Day') == 'foggy day'
    assert normalize_title('An Affair to Remember') == 'affair to remember'


def test_normalize_only_strips_leading_article_not_midword():
    # "Theme" must not lose "The"; only a whole leading "the " article goes.
    assert normalize_title('Theme from Picnic') == 'theme from picnic'


def test_normalize_lowercases_and_trims():
    assert normalize_title('  ALL of Me  ') == 'all of me'


def test_normalize_empty_and_none():
    assert normalize_title('') == ''
    assert normalize_title(None) == ''


# --- build_catalog_map -----------------------------------------------------

def test_build_map_keys_by_normalized_title():
    docs = [{'title': 'The Sun Rises', 'songID': 'id-1'}]
    catalog, total, with_id = build_catalog_map(docs)
    assert catalog == {'sun rises': 'id-1'}
    assert (total, with_id) == (1, 1)


def test_build_map_skips_missing_id_or_title():
    docs = [
        {'title': 'Has Id', 'songID': 'id-1'},
        {'title': 'No Id', 'songID': ''},          # songwriter composition
        {'title': '', 'songID': 'id-orphan'},      # no title
        {'title': 'Whitespace Id', 'songID': '   '},
    ]
    catalog, total, with_id = build_catalog_map(docs)
    assert catalog == {'has id': 'id-1'}
    assert total == 4
    assert with_id == 1


def test_build_map_last_writer_wins_on_collision():
    docs = [
        {'title': 'All of Me', 'songID': 'id-a'},
        {'title': 'all of me', 'songID': 'id-b'},
    ]
    catalog, _, with_id = build_catalog_map(docs)
    assert catalog == {'all of me': 'id-b'}
    assert with_id == 2


# --- fill_setlist_items ----------------------------------------------------

CATALOG = {'all of me': 'id-allofme', 'sun rises': 'id-sunrises'}


def test_fill_matches_by_title():
    items = [{'id': '1', 'songTitle': 'All of Me'}]
    new_items, changed, stats = fill_setlist_items(items, CATALOG)
    assert changed is True
    assert new_items[0]['songID'] == 'id-allofme'
    assert stats['filled'] == 1
    assert stats['fills'] == [('All of Me', 'id-allofme')]


def test_fill_resolves_through_normalization():
    # Stored with leading article + casing drift; catalog key is normalized.
    items = [{'id': '1', 'songTitle': 'the sun rises'}]
    new_items, changed, _ = fill_setlist_items(items, CATALOG)
    assert new_items[0]['songID'] == 'id-sunrises'


def test_fill_skips_already_tagged():
    items = [{'id': '1', 'songTitle': 'All of Me', 'songID': 'pre-existing'}]
    new_items, changed, stats = fill_setlist_items(items, CATALOG)
    assert changed is False
    assert new_items[0]['songID'] == 'pre-existing'
    assert stats == {
        'filled': 0, 'already': 1, 'unmatched': 0,
        'fills': [], 'core_fills': [], 'unmatched_titles': [],
    }


# --- core_title / build_core_map ------------------------------------------

def test_core_title_strips_parenthetical_and_commas():
    assert core_title('Corcovado (Quiet Nights of Quiet Stars)') == 'corcovado'
    assert core_title('Gee Baby, Ain\'t I Good to You') == "gee baby ain't i good to you"
    assert core_title('Água de Beber (Water to Drink)') == 'agua de beber'
    # leading-article + leading parenthetical both fall away
    assert core_title('(Up a) Lazy River') == 'lazy river'


def test_build_core_map_keeps_unambiguous_only():
    docs = [
        {'title': 'Corcovado (Quiet Nights)', 'songID': 'id-corc'},
        {'title': 'Indiana (Back Home Again)', 'songID': 'id-ind'},
    ]
    core = build_core_map(docs)
    assert core == {'corcovado': 'id-corc', 'indiana': 'id-ind'}


def test_build_core_map_drops_ambiguous_core():
    # Two distinct songs share a parenthetical-stripped core → drop rather than guess.
    docs = [
        {'title': 'My Window (Lead)', 'songID': 'id-lead'},
        {'title': 'My Window (Bass)', 'songID': 'id-bass'},
    ]
    assert build_core_map(docs) == {}


def test_build_core_map_collapses_same_song_id():
    # Same songID under two parenthetical variants is not ambiguous.
    docs = [
        {'title': 'Meditation (Meditação)', 'songID': 'id-med'},
        {'title': 'Meditation', 'songID': 'id-med'},
    ]
    assert build_core_map(docs) == {'meditation': 'id-med'}


def test_fill_core_match_when_exact_misses():
    catalog = {}  # nothing matches exactly
    core = {'corcovado': 'id-corc'}
    items = [{'id': '1', 'songTitle': 'Corcovado'}]
    new_items, changed, stats = fill_setlist_items(items, catalog, core)
    assert changed is True
    assert new_items[0]['songID'] == 'id-corc'
    assert stats['fills'] == []                       # not an exact fill
    assert stats['core_fills'] == [('Corcovado', 'id-corc')]
    assert stats['filled'] == 1


def test_fill_exact_wins_over_core():
    catalog = {'corcovado': 'id-exact'}
    core = {'corcovado': 'id-core'}
    items = [{'id': '1', 'songTitle': 'Corcovado'}]
    _, _, stats = fill_setlist_items(items, catalog, core)
    assert stats['fills'] == [('Corcovado', 'id-exact')]
    assert stats['core_fills'] == []


def test_fill_core_pass_is_opt_in():
    # Without a core map, a drifted title stays unmatched (back-compat).
    items = [{'id': '1', 'songTitle': 'Corcovado'}]
    _, changed, stats = fill_setlist_items(items, {})
    assert changed is False
    assert stats['unmatched'] == 1


def test_fill_reports_unmatched_titles():
    items = [
        {'id': '1', 'songTitle': 'My Songwriter Tune'},
        {'id': '2', 'songTitle': 'Another Unknown'},
        {'id': '3', 'songTitle': 'All of Me'},  # matches; not reported
    ]
    _, _, stats = fill_setlist_items(items, CATALOG)
    assert stats['unmatched_titles'] == ['My Songwriter Tune', 'Another Unknown']


def test_fill_passes_through_set_breaks():
    items = [{'id': 'b', 'isSetBreak': True}]
    new_items, changed, stats = fill_setlist_items(items, CATALOG)
    assert changed is False
    assert new_items == items
    assert stats['filled'] == stats['already'] == stats['unmatched'] == 0


def test_fill_leaves_unmatched_alone():
    items = [{'id': '1', 'songTitle': 'My Songwriter Tune'}]
    new_items, changed, stats = fill_setlist_items(items, CATALOG)
    assert changed is False
    assert 'songID' not in new_items[0]
    assert stats['unmatched'] == 1


def test_fill_preserves_other_item_fields():
    items = [{'id': '1', 'songTitle': 'All of Me', 'concertKey': 'Eb', 'notes': 'soft'}]
    new_items, _, _ = fill_setlist_items(items, CATALOG)
    assert new_items[0]['concertKey'] == 'Eb'
    assert new_items[0]['notes'] == 'soft'
    assert new_items[0]['songID'] == 'id-allofme'


def test_fill_does_not_mutate_input_item():
    item = {'id': '1', 'songTitle': 'All of Me'}
    items = [item]
    fill_setlist_items(items, CATALOG)
    assert 'songID' not in item  # original untouched; patched is a copy


def test_fill_is_idempotent():
    items = [{'id': '1', 'songTitle': 'All of Me'}, {'id': 'b', 'isSetBreak': True}]
    once, _, _ = fill_setlist_items(items, CATALOG)
    twice, changed, stats = fill_setlist_items(once, CATALOG)
    assert changed is False
    assert stats['already'] == 1
    assert twice == once


def test_fill_mixed_setlist_counts():
    items = [
        {'id': '1', 'songTitle': 'All of Me'},                       # fill
        {'id': '2', 'songTitle': 'Sun Rises', 'songID': 'kept'},     # already
        {'id': '3', 'songTitle': 'Unknown Tune'},                    # unmatched
        {'id': 'b', 'isSetBreak': True},                             # passthrough
    ]
    _, changed, stats = fill_setlist_items(items, CATALOG)
    assert changed is True
    assert stats['filled'] == 1
    assert stats['already'] == 1
    assert stats['unmatched'] == 1
