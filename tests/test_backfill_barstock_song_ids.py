"""#965: tools/backfill_barstock_song_ids.py gives the BarStock docs published
before the songID mint their permanent songID. Dry run unless apply."""
import io
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'tools'))

from backfill_barstock_song_ids import backfill  # noqa: E402
from fake_firestore import FakeFirestore  # noqa: E402


def _ticking():
    t = [datetime(2026, 11, 15, 22, 0, 0, tzinfo=timezone.utc)]

    def now():
        t[0] += timedelta(microseconds=1)
        return t[0]
    return now


def _db():
    db = FakeFirestore()
    db.docs['publishedSongs/a'] = {'title': 'Be Nice', 'format': 'barstock'}
    db.docs['publishedSongs/b'] = {'title': 'Every Morning', 'format': 'barstock'}
    db.docs['publishedSongs/c'] = {'title': 'Has One', 'format': 'barstock', 'songID': 'KEEP'}
    db.docs['publishedSongs/d'] = {'title': 'All of Me', 'format': 'standard'}
    return db


def test_dry_run_lists_the_docs_without_one_and_writes_nothing():
    db = _db()
    before = {k: dict(v) for k, v in db.docs.items()}
    pairs = backfill(db, apply=False, now=_ticking(), out=io.StringIO())
    assert [p[0] for p in pairs] == ['Be Nice', 'Every Morning']
    assert pairs[0][1] == '2026-11-15T22:00:00.000001Z' and pairs[0][1] != pairs[1][1]
    assert db.docs == before


def test_apply_writes_each_minted_id_and_leaves_the_rest_alone():
    db = _db()
    pairs = backfill(db, apply=True, now=_ticking(), out=io.StringIO())
    assert db.docs['publishedSongs/a']['songID'] == dict(pairs)['Be Nice']
    assert db.docs['publishedSongs/b']['songID'] == dict(pairs)['Every Morning']
    assert db.docs['publishedSongs/c']['songID'] == 'KEEP'
    assert 'songID' not in db.docs['publishedSongs/d']


def test_a_second_apply_finds_nothing():
    db = _db()
    backfill(db, apply=True, now=_ticking(), out=io.StringIO())
    assert backfill(db, apply=True, now=_ticking(), out=io.StringIO()) == []


def test_dry_run_says_nothing_was_written():
    out = io.StringIO()
    backfill(_db(), apply=False, now=_ticking(), out=out)
    assert 'Dry run: nothing written. Pass --apply to write.' in out.getvalue()


def test_only_prod_writes_the_corpus_file():
    """Staging shares musicforge-pdfs with prod; its ids must never land there."""
    from backfill_barstock_song_ids import corpus_bucket_for
    assert corpus_bucket_for('jazz-picker') == 'musicforge-pdfs'
    assert corpus_bucket_for('musicforge-staging') is None
