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
