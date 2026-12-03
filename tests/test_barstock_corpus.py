"""#965: BarStock songs reach split-recording's song corpus.

barstock_corpus builds entries in the same schema as tools/export_lyric_corpus.py
from publishedSongs BarStock docs, for s3://musicforge-pdfs/song-corpus-barstock.json.
"""
from datetime import datetime, timedelta, timezone

from barstock_corpus import (
    barstock_corpus_entry,
    barstock_lyric_phrases,
    build_barstock_corpus,
    mint_song_id,
    source_take_ids,
)

CHART = ("Title: Monday Comes too Early\nAuthor: Nico\nKey: G\n\n[V]\n| G | C |\n"
         "^Monday comes ^too early\n| D | G |\nand the  coffee's cold\n;\n")
INSTRUMENTAL = "Title: Vamp\nKey: C\n\n| C | F |\n| G | C |\n"


def test_lyric_phrases_drop_carets_headers_and_bars():
    assert barstock_lyric_phrases(CHART) == ["Monday comes too early", "and the coffee's cold"]


def test_a_syllable_split_across_chords_is_joined():
    # People are crazy writes "be- cause" to put the second syllable under a chord.
    chart = "Title: T\n\n| C | G |\nbe- cause we e- volved, a well-known tune\n"
    assert barstock_lyric_phrases(chart) == ["because we evolved, a well-known tune"]


def test_carets_join_like_the_renderer():
    # chordLyricAlign.ts: a mid-word caret ("at^tention") joins, "^.. " is a beat offset.
    chart = "Title: T\n\n| C | G |\nMon^day at^tention alone^, ^there ^.. late\n"
    assert barstock_lyric_phrases(chart) == ["Monday attention alone, there late"]


def test_entry_has_the_corpus_schema():
    doc = {'title': 'Monday Comes too Early', 'songID': '2026-11-15T21:42:32.123456Z',
           'composer': 'Nico', 'defaultKey': 'g', 'tempoBpm': 96, 'chartContent': CHART}
    assert barstock_corpus_entry(doc) == {
        'songID': '2026-11-15T21:42:32.123456Z', 'title': 'Monday Comes too Early',
        'composer': 'Nico', 'defaultKey': 'g', 'tempo_bpm': 96, 'hasLyrics': True,
        'firstLines': "monday comes too early and the coffee s cold",
        'fullLyrics': "Monday comes too early\nand the coffee's cold",
    }


TAKE_1 = '00000000-0000-4000-8000-000000000001'
TAKE_2 = '00000000-0000-4000-8000-000000000002'


def test_entry_with_take_lines_adds_source_take_ids():
    chart = (f"# source-take: {TAKE_1}\n" + CHART.replace(
        "\n[V]\n", f"\n# source-take: {TAKE_2}\n[V]\n"))
    assert chart.count('# source-take:') == 2
    doc = {'title': 'Monday Comes too Early', 'songID': '2026-11-15T21:42:32.123456Z',
           'composer': 'Nico', 'defaultKey': 'g', 'tempoBpm': 96, 'chartContent': chart}
    assert barstock_corpus_entry(doc) == {
        'songID': '2026-11-15T21:42:32.123456Z', 'title': 'Monday Comes too Early',
        'composer': 'Nico', 'defaultKey': 'g', 'tempo_bpm': 96, 'hasLyrics': True,
        'firstLines': "monday comes too early and the coffee s cold",
        'fullLyrics': "Monday comes too early\nand the coffee's cold",
        'sourceTakeIds': [TAKE_1, TAKE_2],
    }


def test_entry_without_take_lines_has_no_source_take_ids_key():
    chart = "# capo: 2\n# songscribe: v1\n" + CHART
    e = barstock_corpus_entry({'title': 'T', 'songID': 'x', 'chartContent': chart})
    assert 'sourceTakeIds' not in e
    assert len(e) == 8


def test_source_take_ids_keeps_order_and_drops_a_repeat():
    text = f"# source-take: b\n# source-take: a\n# source-take: b\n# source-take: c\n"
    assert source_take_ids(text) == ['b', 'a', 'c']


def test_source_take_ids_reads_loose_spacing():
    assert source_take_ids("#source-take:x") == ['x']
    assert source_take_ids("#  source-take:   x  ") == ['x']


def test_source_take_ids_ignores_other_lines():
    assert source_take_ids("# Source-Take: x") == []
    assert source_take_ids("# source-take:") == []
    assert source_take_ids("# source-take: a b") == []
    assert source_take_ids("# capo: 2\n# songscribe: v1") == []
    assert source_take_ids("") == []


def test_source_take_ids_reads_crlf_text():
    assert source_take_ids(f"Title: T\r\n# source-take: {TAKE_1}\r\nKey: C\r\n") == [TAKE_1]


def test_instrumental_entry_is_listed_without_lyrics():
    e = barstock_corpus_entry({'title': 'Vamp', 'songID': 'x', 'chartContent': INSTRUMENTAL})
    assert (e['hasLyrics'], e['firstLines'], e['fullLyrics']) == (False, '', '')
    assert e['composer'] is None and e['tempo_bpm'] is None


def test_doc_without_song_id_is_skipped():
    assert barstock_corpus_entry({'title': 'No id', 'chartContent': CHART}) is None
    assert build_barstock_corpus([{'title': 'No id', 'chartContent': CHART}]) == []


def test_build_sorts_by_title_case_insensitively():
    docs = [{'title': t, 'songID': t, 'chartContent': ''} for t in ('the Sun', 'Be Nice', 'apple')]
    assert [e['title'] for e in build_barstock_corpus(docs)] == ['apple', 'Be Nice', 'the Sun']


def test_mint_song_id_is_27_char_utc_microseconds():
    t = datetime(2026, 11, 15, 13, 42, 32, 123456, tzinfo=timezone(timedelta(hours=-8)))
    assert mint_song_id(t) == '2026-11-15T21:42:32.123456Z'


# --- write_barstock_corpus: the backend's one writer of the S3 object -------

import json  # noqa: E402
from unittest.mock import MagicMock  # noqa: E402

from barstock_corpus import CORPUS_KEY, write_barstock_corpus  # noqa: E402
from fake_firestore import FakeFirestore  # noqa: E402


def _db_with_songs():
    db = FakeFirestore()
    db.docs['publishedSongs/a'] = {'title': 'Be Nice', 'format': 'barstock',
                                   'songID': '2026-11-15T21:42:32.123456Z', 'chartContent': CHART}
    db.docs['publishedSongs/b'] = {'title': 'No Id Yet', 'format': 'barstock', 'chartContent': CHART}
    db.docs['publishedSongs/c'] = {'title': 'All of Me', 'format': 'standard', 'songID': 'lily'}
    return db


def test_writer_puts_the_barstock_docs_with_a_song_id(capsys):
    s3 = MagicMock()
    assert write_barstock_corpus(_db_with_songs(), s3, 'musicforge-pdfs') == 1
    s3.put_object.assert_called_once()
    kw = s3.put_object.call_args.kwargs
    assert (kw['Bucket'], kw['Key'], kw['ContentType']) == (
        'musicforge-pdfs', 'song-corpus-barstock.json', 'application/json')
    assert CORPUS_KEY == 'song-corpus-barstock.json'
    body = json.loads(kw['Body'].decode('utf-8'))
    assert [e['title'] for e in body] == ['Be Nice']
    assert 'EVENT barstock_corpus_written count=1' in capsys.readouterr().out


def test_writer_logs_and_returns_none_when_s3_refuses(capsys):
    s3 = MagicMock()
    s3.put_object.side_effect = RuntimeError('AccessDenied')
    assert write_barstock_corpus(_db_with_songs(), s3, 'musicforge-pdfs') is None
    assert 'EVENT barstock_corpus_failed' in capsys.readouterr().out


def test_writer_without_s3_or_firestore_writes_nothing():
    db = MagicMock()
    assert write_barstock_corpus(db, None, 'musicforge-pdfs') is None
    db.collection.assert_not_called()
    s3 = MagicMock()
    assert write_barstock_corpus(None, s3, 'musicforge-pdfs') is None
    s3.put_object.assert_not_called()
