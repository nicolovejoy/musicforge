"""seed_staging_barstock contracts (#671): dry run writes nothing, apply copies
only barstock docs with the prod-only pointers nulled, existing docs are
skipped unless --overwrite, --fixtures publishes the e2e set, filters work."""
import io
import sys
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fake_firestore import FakeFirestore  # noqa: E402
from tools import seed_staging_barstock as mod  # noqa: E402
from utc_stamp import iso_utc_ms  # noqa: E402

T = datetime(2026, 1, 1, tzinfo=timezone.utc)


def barstock(title, **extra):
    return {
        'title': title, 'format': 'barstock', 'ownerId': 'prod-uid',
        'defaultKey': 'c', 'composer': 'Someone', 'tempoBpm': 120, 'timeSignature': '4/4',
        'chartContent': f'Title: {title}\nKey: C\n[A]\n| C | G7 |\n',
        's3SourceKey': f'custom-sources/{title}.chart', 'draftId': 'draft-1',
        'audiences': ['public'], 'coreFiles': [f'{title}.chart'], 'syncedFrom': None,
        'updatedAt': T, **extra,
    }


def lilypond(title):
    return {'title': title, 'format': 'standard', 'ownerId': None, 'defaultKey': 'ef',
            'audiences': ['public'], 'syncedFrom': 'catalog.db', 'updatedAt': T}


def make_dbs():
    source, target = FakeFirestore(), FakeFirestore()
    source.docs = {
        'publishedSongs/bs-a': barstock('Alpha'),
        'publishedSongs/bs-b': barstock('Bravo'),
        'publishedSongs/bs-c': barstock('Charlie'),
        'publishedSongs/ly-1': lilypond('Lily One'),
        'publishedSongs/ly-2': lilypond('Lily Two'),
    }
    target.docs = {'publishedSongs/ly-1': lilypond('Lily One'), 'publishedSongs/ly-2': lilypond('Lily Two')}
    return source, target


def run(source, target, **kw):
    out = io.StringIO()
    rows = mod.run(source, target, out=out, **kw)
    return rows, out.getvalue()


def actions(rows):
    return {doc_id: action for doc_id, _t, action, _b in rows}


def test_dry_run_plans_every_barstock_doc_and_writes_nothing():
    source, target = make_dbs()
    before_source, before_target = deepcopy(source.docs), deepcopy(target.docs)
    rows, out = run(source, target)
    assert actions(rows) == {'bs-a': mod.COPY, 'bs-b': mod.COPY, 'bs-c': mod.COPY}
    assert target.docs == before_target
    assert source.docs == before_source
    assert 'DRY-RUN: 3 docs to write' in out
    assert 'Alpha' in out and 'bs-a' in out


def test_apply_copies_only_barstock_docs_preserving_ids_and_nulling_prod_pointers():
    source, target = make_dbs()
    before_source = deepcopy(source.docs)
    _rows, out = run(source, target, apply=True)
    assert source.docs == before_source  # prod is read-only
    assert set(target.docs) == {'publishedSongs/ly-1', 'publishedSongs/ly-2',
                                'publishedSongs/bs-a', 'publishedSongs/bs-b', 'publishedSongs/bs-c'}
    copied = target.docs['publishedSongs/bs-a']
    expected = {**barstock('Alpha'), 'ownerId': None, 's3SourceKey': None, 'draftId': None,
                'firstPublishedAt': '2026-01-01T00:00:00.000Z'}
    assert copied == expected
    assert copied['chartContent'] == source.docs['publishedSongs/bs-a']['chartContent']
    assert copied['updatedAt'] == T
    assert 'APPLY: 3 docs written' in out


def test_seed_body_nulls_pointers_even_when_absent_and_does_not_mutate():
    doc = {'title': 'X', 'format': 'barstock', 'chartContent': 'c'}
    body = mod.seed_body(doc)
    assert body == {'title': 'X', 'format': 'barstock', 'chartContent': 'c',
                    'ownerId': None, 's3SourceKey': None, 'draftId': None}
    assert doc == {'title': 'X', 'format': 'barstock', 'chartContent': 'c'}


def test_seed_body_keeps_a_source_stamp_and_never_moves_it():
    """#902: a copy carries prod's firstPublishedAt as is."""
    body = mod.seed_body(barstock('X', firstPublishedAt='2024-05-05T05:05:05.000Z',
                                  coreModified='2023-01-01T00:00:00+00:00'))
    assert body['firstPublishedAt'] == '2024-05-05T05:05:05.000Z'


def test_seed_body_stamps_an_unstamped_copy_from_its_own_dates():
    """#902: no prod stamp -> the earlier of coreModified and updatedAt (the
    prod draft is not read: draftId is a prod-only pointer)."""
    body = mod.seed_body(barstock('X', coreModified='2025-03-04T09:30:00+00:00'))
    assert body['firstPublishedAt'] == '2025-03-04T09:30:00.000Z'
    body = mod.seed_body(barstock('X'))
    assert body['firstPublishedAt'] == '2026-01-01T00:00:00.000Z'


def test_rerun_skips_existing_docs_unless_overwrite():
    source, target = make_dbs()
    run(source, target, apply=True)
    source.docs['publishedSongs/bs-a']['chartContent'] = 'Title: Alpha\nKey: C\n[A]\n| D | A7 |\n'
    rows, out = run(source, target, apply=True)
    assert actions(rows) == {'bs-a': mod.SKIP_EXISTS, 'bs-b': mod.SKIP_EXISTS, 'bs-c': mod.SKIP_EXISTS}
    assert target.docs['publishedSongs/bs-a']['chartContent'].endswith('| C | G7 |\n')
    assert 'APPLY: 0 docs written' in out and '3 skipped' in out
    assert '--overwrite' in out
    rows, _ = run(source, target, apply=True, overwrite=True)
    assert actions(rows) == {'bs-a': mod.OVERWRITE, 'bs-b': mod.OVERWRITE, 'bs-c': mod.OVERWRITE}
    assert target.docs['publishedSongs/bs-a']['chartContent'].endswith('| D | A7 |\n')


def test_title_already_in_target_under_another_id_is_skipped():
    source, target = make_dbs()
    target.docs['publishedSongs/other-id'] = lilypond('Bravo')
    rows, _ = run(source, target, apply=True)
    assert actions(rows)['bs-b'] == mod.SKIP_TITLE
    assert 'publishedSongs/bs-b' not in target.docs
    assert 'publishedSongs/bs-a' in target.docs


def test_limit_takes_the_first_n_by_id():
    source, target = make_dbs()
    rows, _ = run(source, target, limit=2)
    assert [r[0] for r in rows] == ['bs-a', 'bs-b']


def test_song_id_filter_copies_only_those_and_refuses_non_barstock():
    source, target = make_dbs()
    rows, out = run(source, target, song_ids=['bs-c', 'ly-1', 'nope'], apply=True)
    assert actions(rows) == {'bs-c': mod.COPY}
    assert set(target.docs) == {'publishedSongs/ly-1', 'publishedSongs/ly-2', 'publishedSongs/bs-c'}
    assert "SKIP  ly-1: format is 'standard'" in out
    assert 'SKIP  nope: no such publishedSongs doc' in out


def test_empty_chart_content_is_skipped_and_counted():
    source, target = make_dbs()
    source.docs['publishedSongs/bs-a']['chartContent'] = ''
    source.docs['publishedSongs/bs-b']['chartContent'] = None
    del source.docs['publishedSongs/bs-c']['chartContent']
    rows, out = run(source, target, apply=True)
    assert actions(rows) == {'bs-a': mod.SKIP_NO_CONTENT, 'bs-b': mod.SKIP_NO_CONTENT,
                             'bs-c': mod.SKIP_NO_CONTENT}
    assert not any(k.startswith('publishedSongs/bs-') for k in target.docs)
    assert 'SKIP-no-content' in out
    assert 'APPLY: 0 docs written to publishedSongs, 3 skipped' in out


def test_two_source_docs_sharing_a_title_land_once():
    source, target = make_dbs()
    source.docs['publishedSongs/bs-b2'] = barstock('Bravo')
    rows, _ = run(source, target, apply=True)
    assert actions(rows)['bs-b'] == mod.COPY
    assert actions(rows)['bs-b2'] == mod.SKIP_TITLE
    assert 'publishedSongs/bs-b2' not in target.docs


def test_fixtures_publish_the_e2e_set_without_a_source_db():
    target = FakeFirestore()
    rows, _ = run(None, target, fixtures=True, apply=True)
    assert actions(rows) == {'fixture-paged-short-song': mod.COPY,
                             'fixture-paged-long-song': mod.COPY,
                             'fixture-paged-lyrics-song': mod.COPY}
    titles = {d['title'] for d in target.docs.values()}
    assert titles == {'Paged Short Song', 'Paged Long Song', 'Paged Lyrics Song'}
    for doc in target.docs.values():
        # #902: a fixture is created by this run, so it is first published now
        assert doc['firstPublishedAt'] == iso_utc_ms(doc['updatedAt'])
        assert doc['format'] == 'barstock'
        assert doc['ownerId'] is None and doc['s3SourceKey'] is None and doc['draftId'] is None
        assert 'public' in doc['audiences']
        assert doc['chartContent'].startswith(f"Title: {doc['title']}\nKey: C\nTempo: 120\nTime: 4/4\n")
    long_chart = target.docs['publishedSongs/fixture-paged-long-song']['chartContent']
    assert long_chart.count('| C | Am7 | Dm7 | G7 |') == 144
    assert 'Section F line 144 the words go here for a full row' in long_chart
    assert '[A]\n' in long_chart and '[F]\n' in long_chart


def test_fixtures_respect_filters_and_rerun_skips():
    target = FakeFirestore()
    rows, _ = run(None, target, fixtures=True, limit=1)
    assert [r[0] for r in rows] == ['fixture-paged-long-song']
    rows, _ = run(None, target, fixtures=True, song_ids=['fixture-paged-short-song'], apply=True)
    assert actions(rows) == {'fixture-paged-short-song': mod.COPY}
    rows, _ = run(None, target, fixtures=True)
    assert actions(rows)['fixture-paged-short-song'] == mod.SKIP_EXISTS
    assert actions(rows)['fixture-paged-long-song'] == mod.COPY


@pytest.mark.parametrize('argv', [['--help']])
def test_help_exits_zero(argv, monkeypatch):
    monkeypatch.setattr(sys, 'argv', ['seed_staging_barstock.py', *argv])
    with pytest.raises(SystemExit) as exc:
        mod.main()
    assert exc.value.code == 0


def test_main_refuses_same_project(monkeypatch):
    monkeypatch.setattr(sys, 'argv', ['x', '--source-project', 'p', '--target-project', 'p'])
    with pytest.raises(SystemExit) as exc:
        mod.main()
    assert 'same project' in str(exc.value)


def test_main_refuses_prod_as_target(monkeypatch):
    monkeypatch.setattr(sys, 'argv', ['x', '--source-project', 'elsewhere', '--target-project', 'jazz-picker'])
    with pytest.raises(SystemExit) as exc:
        mod.main()
    assert 'never writes into prod' in str(exc.value)
