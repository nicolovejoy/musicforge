"""backfill_first_published contracts (#902): each unstamped, non-synced
publishedSongs doc is stamped from its draft's createdAt (via draftId), else the
earlier of coreModified and updatedAt; synced and stamped docs are untouched;
dry run writes nothing; one line per doc."""
import io
import sys
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fake_firestore import FakeFirestore  # noqa: E402
from tools import backfill_first_published as mod  # noqa: E402

DRAFTED = datetime(2025, 3, 1, 12, 0, 0, 123456, tzinfo=timezone.utc)
PUBLISHED = datetime(2025, 3, 4, 9, 30, tzinfo=timezone.utc)
LATER = datetime(2026, 10, 1, tzinfo=timezone.utc)


def barstock(title, **extra):
    return {'title': title, 'format': 'barstock', 'syncedFrom': None,
            'coreModified': PUBLISHED.isoformat(), 'updatedAt': LATER, **extra}


def make_db():
    db = FakeFirestore()
    db.docs = {
        # stamped from its draft
        'publishedSongs/monday': barstock('Monday Comes too Early', draftId='d1'),
        'songwriterDrafts/d1': {'title': 'Monday Comes too Early', 'createdAt': DRAFTED},
        # no draft: coreModified (earlier than updatedAt)
        'publishedSongs/ingested': barstock('Act Naturally', draftId=None),
        # draftId that no longer resolves: falls back
        'publishedSongs/orphan': barstock('Orphan', draftId='gone'),
        # only updatedAt
        'publishedSongs/old': {'title': 'Old Custom', 'format': 'custom', 'updatedAt': LATER},
        # already stamped: untouched
        'publishedSongs/stamped': barstock('Stamped', firstPublishedAt='2024-01-01T00:00:00.000Z'),
        # catalog-synced: the sync owns it
        'publishedSongs/synced': {'title': 'All of Me', 'format': 'standard',
                                  'syncedFrom': 'catalog.db', 'updatedAt': LATER},
        # no evidence at all: reported, never stamped with the run time
        'publishedSongs/nodate': {'title': 'No Date', 'format': 'barstock'},
    }
    return db


def run(db, **kw):
    out = io.StringIO()
    rows = mod.run(db, out=out, **kw)
    return rows, out.getvalue()


def stamp_of(db, doc_id):
    return db.docs[f'publishedSongs/{doc_id}'].get('firstPublishedAt')


def test_dry_run_writes_nothing():
    db = make_db()
    before = deepcopy(db.docs)
    _rows, out = run(db)
    assert db.docs == before
    assert 'DRY-RUN' in out
    assert '--apply' in out


def test_apply_stamps_from_draft_created_at():
    db = make_db()
    run(db, apply=True)
    assert stamp_of(db, 'monday') == '2025-03-01T12:00:00.123Z'


def test_without_a_draft_the_earlier_of_core_modified_and_updated_at_wins():
    db = make_db()
    run(db, apply=True)
    assert stamp_of(db, 'ingested') == '2025-03-04T09:30:00.000Z'
    assert stamp_of(db, 'orphan') == '2025-03-04T09:30:00.000Z'
    assert stamp_of(db, 'old') == '2026-10-01T00:00:00.000Z'


def test_updated_at_wins_when_it_is_the_earlier():
    db = FakeFirestore()
    db.docs = {'publishedSongs/x': barstock('X', coreModified=LATER.isoformat(), updatedAt=PUBLISHED)}
    run(db, apply=True)
    assert stamp_of(db, 'x') == '2025-03-04T09:30:00.000Z'


def test_stamped_synced_and_dateless_docs_are_untouched():
    db = make_db()
    before = deepcopy(db.docs)
    run(db, apply=True)
    for doc_id in ('stamped', 'synced', 'nodate'):
        path = f'publishedSongs/{doc_id}'
        assert db.docs[path] == before[path], doc_id


def test_apply_writes_only_the_stamp():
    db = make_db()
    before = deepcopy(db.docs)
    run(db, apply=True)
    after = db.docs['publishedSongs/monday']
    assert {k: v for k, v in after.items() if k != 'firstPublishedAt'} == before['publishedSongs/monday']
    assert db.docs['songwriterDrafts/d1'] == before['songwriterDrafts/d1']


def test_one_line_per_candidate_doc_and_a_summary():
    db = make_db()
    rows, out = run(db)
    actions = {r.doc_id: r.action for r in rows}
    assert actions == {
        'monday': mod.STAMP, 'ingested': mod.STAMP, 'orphan': mod.STAMP,
        'old': mod.STAMP, 'nodate': mod.SKIP_NO_DATE,
    }
    sources = {r.doc_id: r.source for r in rows}
    assert sources['monday'] == 'draft createdAt'
    assert sources['ingested'] == 'coreModified'
    assert sources['old'] == 'updatedAt'
    lines = out.splitlines()
    for doc_id in actions:
        assert sum(1 for line in lines if f' {doc_id} ' in f' {line} ') == 1, doc_id
    assert 'Monday Comes too Early' in out
    assert '4 docs to stamp' in out
    assert '1 already stamped' in out
    assert '1 catalog-synced' in out
    assert '1 with no date' in out


def test_a_second_apply_finds_nothing_to_do():
    db = make_db()
    run(db, apply=True)
    rows, out = run(db, apply=True)
    assert [r.doc_id for r in rows if r.action == mod.STAMP] == []
    assert '5 already stamped' in out


def test_a_naive_or_offset_time_is_read_as_utc():
    pst = timezone(timedelta(hours=-8))
    db = FakeFirestore()
    db.docs = {
        'publishedSongs/a': {'title': 'A', 'coreModified': '2025-03-04T01:30:00-08:00'},
        'publishedSongs/b': {'title': 'B', 'updatedAt': datetime(2025, 3, 4, 9, 30)},
        'publishedSongs/c': {'title': 'C', 'updatedAt': datetime(2025, 3, 4, 1, 30, tzinfo=pst)},
    }
    run(db, apply=True)
    for doc_id in 'abc':
        assert stamp_of(db, doc_id) == '2025-03-04T09:30:00.000Z', doc_id


def test_an_unparseable_date_is_ignored_not_fatal():
    db = FakeFirestore()
    db.docs = {'publishedSongs/a': {'title': 'A', 'coreModified': 'not a date', 'updatedAt': PUBLISHED}}
    run(db, apply=True)
    assert stamp_of(db, 'a') == '2025-03-04T09:30:00.000Z'


def test_a_doc_deleted_between_plan_and_write_is_reported_and_the_run_goes_on():
    db = make_db()
    real_plan = mod.plan

    def plan_then_delete(d):
        rows, counts = real_plan(d)
        del d.docs['publishedSongs/ingested']  # deleted after the read
        return rows, counts

    mod.plan = plan_then_delete
    try:
        _rows, out = run(db, apply=True)
    finally:
        mod.plan = real_plan
    assert 'GONE' in out and 'ingested' in out
    assert stamp_of(db, 'monday') == '2025-03-01T12:00:00.123Z'
    assert stamp_of(db, 'orphan') == '2025-03-04T09:30:00.000Z'
    assert '3 docs stamped' in out
    assert '1 gone' in out


def test_derive_stamp_is_reused_by_the_seed_tool():
    assert mod.derive_stamp({'coreModified': PUBLISHED.isoformat()}) == ('2025-03-04T09:30:00.000Z', 'coreModified')
    assert mod.derive_stamp({}) == (None, None)
    assert mod.derive_stamp({'updatedAt': LATER}, {'createdAt': DRAFTED}) == ('2025-03-01T12:00:00.123Z', 'draft createdAt')
