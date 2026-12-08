"""Tests for tools/export_lyric_corpus.py — the corpus split-recording consumes.

The exporter now runs in Eric's update-catalog.yml and its output is uploaded
to S3, so the important property is that a broken or truncated build fails the
step (non-zero exit) instead of overwriting a good corpus.
"""

import json
import sqlite3
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import export_lyric_corpus as elc  # noqa: E402


def _make_db(path: Path, n: int) -> None:
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE songs (title TEXT, composer TEXT, default_key TEXT, "
        "tempo_bpm INTEGER, has_lyrics INTEGER, song_id TEXT, core_files TEXT)"
    )
    for i in range(n):
        conn.execute(
            "INSERT INTO songs VALUES (?, ?, ?, ?, ?, ?, ?)",
            (f"Song {i:03d}", "Someone", "c", 120, 0, f"id-{i}", json.dumps([f"song{i}.ly"])),
        )
    conn.commit()
    conn.close()


def test_clean_lyric_line_joins_syllables_and_drops_markup():
    raw = r'beau -- ti -- ful __ friend -- ship _ \bar #(bar) % comment'
    assert elc.clean_lyric_line(raw) == "beautiful friendship"


def test_first_lines_is_normalized_and_budgeted():
    phrases = ["This is the end,", "of a Beautiful Friendship!"]
    assert elc.first_lines(phrases, word_budget=5) == "this is the end of"


def test_main_writes_corpus_when_above_floor(tmp_path, monkeypatch):
    db = tmp_path / "catalog.db"
    _make_db(db, 3)
    out = tmp_path / "build" / "song-corpus.json"
    monkeypatch.setattr(sys, "argv", ["x", "--db", str(db), "--out", str(out), "--min-songs", "3"])
    assert elc.main() == 0
    data = json.loads(out.read_text(encoding="utf-8"))
    assert [s["title"] for s in data] == ["Song 000", "Song 001", "Song 002"]
    assert set(data[0]) == {"songID", "title", "composer", "defaultKey", "tempo_bpm",
                            "hasLyrics", "firstLines", "fullLyrics"}


def test_main_refuses_to_write_a_corpus_below_floor(tmp_path, monkeypatch):
    db = tmp_path / "catalog.db"
    _make_db(db, 2)
    out = tmp_path / "build" / "song-corpus.json"
    monkeypatch.setattr(sys, "argv", ["x", "--db", str(db), "--out", str(out), "--min-songs", "100"])
    assert elc.main() != 0
    assert not out.exists()


def test_main_default_floor_is_100(tmp_path, monkeypatch):
    db = tmp_path / "catalog.db"
    _make_db(db, 99)
    out = tmp_path / "song-corpus.json"
    monkeypatch.setattr(sys, "argv", ["x", "--db", str(db), "--out", str(out)])
    assert elc.main() != 0
    assert not out.exists()


def test_main_missing_db_is_an_error(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["x", "--db", str(tmp_path / "nope.db"), "--out", str(tmp_path / "o.json")])
    assert elc.main() == 1


# --- Verses printed after the music (afterText), ruled 2026-12-08 ---

_VERSES_CORE = r'''
refrainLyrics = \lyricmode {
  Sung line one
}

afterText =
\markup {
  \column
  \bold
  {
   \vspace #2
   \line { \large { Verse 1 } }
   \line { \large { Bridge } }
   }
  \column
  {
   \vspace #2
   \line { \large { "Bottom line is melody" } }
   \line { \large { I went down to the St. James Infirmary } }
   \line { \large { She'll never find a sweet man like me } }  % a comment
   \line { \large { (Verse form) } }
   \line { \large { Guitar solo } }
   \line { \large { 2. } }
   \line { \large { Lyrics by Someone (1947) } }
   \line { \large { 4 bar Ima7 vamp - Verse 1 - Chorus } }
   \line { \large { Solo over Verse - Chorus - Bridge - Verse 3 } }
   \line { \large { So sweet, so cold, so fair } }
   \vspace #1
  }
}

refrainKey = d
'''

_NOTES_ONLY_CORE = r'''
afterText =
\markup {
  \column {
    \line { "16 bar head " \bold \box "A" " played slow, even eights." }
    \line { \large "Intro: Start at B (V plays over)" }
  }
}

%{
\markup {
  \column {
    \line { \large { A commented out verse that is not printed } }
  }
}
%}

\include "../Include/refrainonly.ily"
'''


def test_after_text_verses_keeps_bare_lines_and_drops_labels_and_quoted_notes():
    assert elc.after_text_verses(_VERSES_CORE) == [
        "I went down to the St. James Infirmary",
        "She'll never find a sweet man like me",
        "So sweet, so cold, so fair",
    ]


def test_after_text_verses_ignores_quoted_notes_and_block_comments():
    assert elc.after_text_verses(_NOTES_ONLY_CORE) == []


def test_after_text_verses_absent_block_is_empty():
    assert elc.after_text_verses("refrainKey = c\n") == []


def test_after_text_verses_keeps_dashes_and_does_not_join_words():
    line = "\\line { Well -- you needn't, no _ sir }\n"
    core = "afterText = \\markup { \\column {\n" + line * 3 + "} }\n"
    assert elc.after_text_verses(core) == ["Well -- you needn't, no _ sir"] * 3


def test_after_text_verses_takes_a_line_or_two_for_a_note():
    core = (
        "afterText = \\markup { \\column {\n"
        "\\line { Recording is a half step lower, tune down to match. }\n} }\n"
    )
    assert elc.after_text_verses(core) == []


def _corpus_for(tmp_path, monkeypatch, core_text):
    core_dir = tmp_path / "Core"
    core_dir.mkdir()
    (core_dir / "song0.ly").write_text(core_text, encoding="utf-8")
    monkeypatch.setattr(elc, "CORE_DIR", core_dir)
    db = tmp_path / "catalog.db"
    _make_db(db, 1)
    return elc.build_corpus(db)[0]


def test_full_lyrics_has_sung_lines_then_verses_and_first_lines_stay_sung(tmp_path, monkeypatch):
    song = _corpus_for(tmp_path, monkeypatch, _VERSES_CORE)
    assert song["fullLyrics"] == (
        "Sung line one\n"
        "I went down to the St. James Infirmary\n"
        "She'll never find a sweet man like me\n"
        "So sweet, so cold, so fair"
    )
    assert song["firstLines"] == "sung line one"


def test_first_lines_fall_back_to_verses_when_nothing_is_sung(tmp_path, monkeypatch):
    core = _VERSES_CORE.replace("refrainLyrics = \\lyricmode {\n  Sung line one\n}\n", "")
    song = _corpus_for(tmp_path, monkeypatch, core)
    assert song["fullLyrics"].startswith("I went down to the St. James Infirmary\n")
    assert song["firstLines"].startswith("i went down to the st james infirmary")
