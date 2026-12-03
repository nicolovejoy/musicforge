"""tools/count_dropped_title_refs.py on plain dicts and the fake Firestore. No real project."""
import io
import re
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))  # the pattern of tools/test_build_eric_bundle.py; tools/ has no __init__.py
sys.path.insert(0, str(TOOLS.parent))  # fake_firestore.py lives at the repo root

from count_dropped_title_refs import (  # noqa: E402
    DEFAULT_TITLES, catalog_ids_of, count_refs, parse_args, pointer_shape, run,
)
from fake_firestore import FakeFirestore  # noqa: E402

BE = 'Spring Is Here (Bill Evans)'
LIVE_ID = '2026-06-01T22:16:51.588539Z'
IDS = {LIVE_ID}


def test_default_titles_are_the_three_dropped_rows():
    assert DEFAULT_TITLES == ("Bernie's Tune (Lyrics)", 'Spring Is Here (Bill Evans)', "Well You Needn't (Lyrics)")


@pytest.mark.parametrize('item, shape', [
    ({'songTitle': BE, 'songID': 'drv:f1#' + BE, 'chartId': 'neonscribe/spring-is-here'}, 'chart'),
    ({'songTitle': BE, 'songID': LIVE_ID}, 'catalog'),
    ({'songTitle': BE, 'songID': 'drv:f1#' + BE}, 'drive'),
    ({'songTitle': BE, 'songID': 'drv:f1'}, 'drive'),
    ({'songTitle': BE}, 'title'),
    ({'songTitle': BE, 'songID': ''}, 'title'),
])
def test_pointer_shape(item, shape):
    assert pointer_shape(item) == shape


def test_counts_only_the_named_titles_and_skips_set_breaks():
    setlists = [('s1', {'name': 'Gig', 'ownerId': 'u1', 'items': [
        {'songTitle': BE},
        {'isSetBreak': True, 'songTitle': BE},
        {'songTitle': 'Spring Is Here', 'songID': 'x'},
        {'songTitle': "Well You Needn’t (Lyrics)", 'chartId': 'neonscribe/well-you-needn-t'},
    ]})]
    report = count_refs(setlists, DEFAULT_TITLES, IDS)
    assert report['by_title'][BE] == {'title': 1}
    # A curly apostrophe is the same title (#251 quote fold).
    assert report['by_title']["Well You Needn't (Lyrics)"] == {'chart': 1}
    assert [(i['setlist_id'], i['index'], i['shape']) for i in report['items']] == [('s1', 0, 'title'), ('s1', 3, 'chart')]


def test_report_carries_the_bound_book():
    setlists = [('s2', {'name': 'Standards', 'ownerId': 'u2', 'sourceBook': 'Standards Book',
                        'items': [{'songTitle': BE, 'songID': LIVE_ID}]})]
    (item,) = count_refs(setlists, DEFAULT_TITLES, IDS)['items']
    assert item['source_book'] == 'Standards Book' and item['owner'] == 'u2'


def test_a_hosted_songid_the_catalog_no_longer_holds_is_a_stale_id():
    # The app falls back to the exact title when the songID matches no row
    # (chartHolding.ts, case 'catalog'), so a dropped title then shows as missing.
    setlists = [('s1', {'name': 'Gig', 'ownerId': 'u1', 'items': [
        {'songTitle': BE, 'songID': LIVE_ID},
        {'songTitle': BE, 'songID': '2025-01-01T00:00:00Z'},
    ]})]
    report = count_refs(setlists, DEFAULT_TITLES, IDS)
    assert report['by_title'][BE] == {'catalog': 1, 'stale-id': 1}
    assert [i['shape'] for i in report['items']] == ['catalog', 'stale-id']


def test_a_drive_id_suffix_that_names_a_dropped_title_is_counted():
    setlists = [('s1', {'name': 'Gig', 'ownerId': 'u1', 'items': [
        {'songTitle': 'Spring Is Here', 'songID': 'drv:f1#' + BE},
        {'songTitle': 'Spring Is Here', 'songID': 'drv:f1'},
        {'songTitle': 'Spring Is Here', 'songID': "drv:f2#Well You Needn’t (Lyrics)"},
        {'songTitle': BE, 'songID': 'drv:f3#' + BE},
    ]})]
    report = count_refs(setlists, DEFAULT_TITLES, IDS)
    assert [(i['index'], i['title'], i['shape']) for i in report['items']] == [
        (0, BE, 'drive'), (2, "Well You Needn't (Lyrics)", 'drive'), (3, BE, 'drive')]


def test_report_carries_what_was_scanned():
    setlists = [('s1', {'items': [{'songTitle': 'A'}, {'isSetBreak': True}, {'songTitle': BE}]}),
                ('s2', {'items': []}), ('s3', {})]
    report = count_refs(setlists, DEFAULT_TITLES, IDS)
    assert report['setlists'] == 3
    assert report['items_scanned'] == 2  # set breaks are not songs


def test_catalog_ids_come_from_the_songid_field_and_leave_out_the_dropped_rows():
    docs = [
        {'title': 'All of Me', 'songID': 'id-a', 'audiences': ['public']},
        {'title': BE, 'songID': 'id-be', 'audiences': ['public']},          # goes away with the build change
        {'title': 'Spring Is Here', 'songID': 'id-be', 'audiences': ['public']},  # the survivor shares the Core's id
        {'title': "Bernie's Tune (Lyrics)", 'songID': 'id-bernie', 'audiences': ['public']},  # no survivor: the id goes stale
        {'title': 'No Id', 'audiences': ['public']},
    ]
    assert catalog_ids_of(docs, DEFAULT_TITLES) == {'id-a', 'id-be'}


PUBLIC = ['public']


def test_the_shelf_holds_only_public_audience_docs():
    # app.py:1222-1223 (get_catalog) queries audiences array_contains 'public': a
    # doc whose audiences list lacks 'public' is not on the app's shelf, so its
    # songID is not a catalog id and an item on it is a stale id.
    docs = [
        {'title': 'All of Me', 'songID': 'id-a', 'audiences': PUBLIC},
        {'title': 'Shared', 'songID': 'id-shared', 'audiences': ['uid:u1']},
        {'title': 'Mixed', 'songID': 'id-mixed', 'audiences': ['uid:u1', 'public']},
        {'title': 'Empty', 'songID': 'id-empty', 'audiences': []},
        {'title': 'None', 'songID': 'id-none', 'audiences': None},
    ]
    ids = catalog_ids_of(docs, DEFAULT_TITLES)
    assert ids == {'id-a', 'id-mixed'}
    setlists = [('s1', {'items': [{'songTitle': BE, 'songID': 'id-shared'}]})]
    assert count_refs(setlists, DEFAULT_TITLES, ids)['items'][0]['shape'] == 'stale-id'


def test_a_doc_with_no_audiences_field_is_not_on_the_shelf():
    # array_contains never matches a missing field (app.py:1222-1223).
    assert catalog_ids_of([{'title': 'All of Me', 'songID': 'id-a'}], DEFAULT_TITLES) == set()


def _world(setlists, songs):
    fs = FakeFirestore()
    for i, data in setlists.items():
        fs.docs[f'setlists/{i}'] = data
    for i, data in songs.items():
        fs.docs[f'publishedSongs/{i}'] = data
    return fs


def test_run_prints_target_denominator_and_the_would_show_as_missing_line():
    fs = _world(
        {'s1': {'name': 'Gig', 'ownerId': 'u1', 'items': [
            {'songTitle': BE},
            {'songTitle': BE, 'songID': 'old'},
            {'songTitle': BE, 'songID': LIVE_ID},
            {'songTitle': 'All of Me', 'songID': LIVE_ID}]}},
        {'p1': {'title': 'Spring Is Here', 'songID': LIVE_ID, 'audiences': PUBLIC},
         'p2': {'title': 'All of Me', 'songID': 'z', 'audiences': PUBLIC}})
    before = dict(fs.docs)
    out = io.StringIO()
    code = run(fs, DEFAULT_TITLES, 'live project jazz-picker', out=out)
    lines = out.getvalue().splitlines()
    assert code == 0
    assert lines[0] == 'target: live project jazz-picker'
    assert 'scanned 1 setlist(s), 4 item(s); read 2 catalog id(s)' in out.getvalue()
    assert '[stale id]' in out.getvalue()
    assert lines[-1].endswith('2 would show as missing (1 title-only, 1 stale id)')
    assert fs.docs == before


def test_run_refuses_when_no_setlist_was_read():
    fs = _world({}, {'p1': {'title': 'All of Me', 'songID': 'z'}})
    out = io.StringIO()
    assert run(fs, DEFAULT_TITLES, 'live project jazz-picker', out=out) == 2
    assert 'refused: no setlists read' in out.getvalue()
    assert 'would show as missing' not in out.getvalue()


def test_run_refuses_when_no_catalog_id_was_read():
    fs = _world({'s1': {'items': [{'songTitle': BE, 'songID': LIVE_ID}]}}, {})
    out = io.StringIO()
    assert run(fs, DEFAULT_TITLES, 'live project jazz-picker', out=out) == 2
    assert 'refused: no catalog ids read' in out.getvalue()


def test_project_is_required():
    with pytest.raises(SystemExit):
        parse_args([])


def test_tool_source_holds_no_write_call():
    src = (Path(__file__).resolve().parent / 'count_dropped_title_refs.py').read_text()
    assert not re.search(r'\.(set|update|delete|batch|transaction|create|add)\(', src)
    # The only Firestore calls are reads: collection(...).stream().
    assert sorted(set(re.findall(r"\.collection\('(\w+)'\)\.(\w+)\(", src))) == [
        ('publishedSongs', 'stream'), ('setlists', 'stream')]
