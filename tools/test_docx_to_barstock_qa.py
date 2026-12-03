"""Tests for the docx_to_barstock QA harness (docx_to_barstock_qa.py).

Focused on the per-kind check-exemption logic in QAResult.applicable: Bass-kind
files (chords without lyrics, by design) skip the `lyrics` check; Lyrics-kind
files (lyrics without chords, by design) skip the `chords` check. Everything
else stays applicable. This file is deliberately NOT in ci.yml's backend test
list, matching docx_to_barstock's own spike status.
"""
import sys
from dataclasses import asdict
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import docx_to_barstock_qa as qa  # noqa: E402
from docx_to_barstock_qa import CHECK_NAMES, QAResult  # noqa: E402


def _result(kind, checks=None):
    r = QAResult(path="x.docx")
    r.stats = {"kind": kind}
    r.checks = {name: True for name in CHECK_NAMES}
    if checks:
        r.checks.update(checks)
    return r


class TestApplicable:
    def test_plain_chords_kind_runs_every_check(self):
        assert _result("chords").applicable == CHECK_NAMES

    def test_bass_kind_skips_lyrics_only(self):
        names = _result("bass").applicable
        assert "lyrics" not in names
        assert set(names) == set(CHECK_NAMES) - {"lyrics"}

    def test_lyrics_kind_skips_chords_only(self):
        names = _result("lyrics").applicable
        assert "chords" not in names
        assert set(names) == set(CHECK_NAMES) - {"chords"}

    def test_bass_kind_still_requires_chords(self):
        # A Bass-kind (or "Chords Only") file with no bars must still fail --
        # only the lyrics check is exempted.
        r = _result("bass", checks={"chords": False})
        assert not r.passed
        assert "chords" in r.applicable

    def test_lyrics_kind_still_requires_headers(self):
        r = _result("lyrics", checks={"headers": False})
        assert not r.passed
        assert "headers" in r.applicable


class TestPassed:
    def test_bass_kind_with_no_lyrics_passes(self):
        # The bug this exemption exists for: a chords-only file has no lyric
        # line by design, and that must not fail the song.
        r = _result("bass", checks={"lyrics": False})
        assert r.passed

    def test_lyrics_kind_with_no_chords_passes(self):
        # The bug fixed here: a lyrics-only companion file has no bar lines
        # by design, and that must not fail the song.
        r = _result("lyrics", checks={"chords": False})
        assert r.passed

    def test_lyrics_kind_with_no_chords_but_a_real_failure_still_fails(self):
        r = _result("lyrics", checks={"chords": False, "headers": False})
        assert not r.passed


class TestStatsCopy:
    def test_the_alignment_trace_stays_out_of_this_reports_stats(self):
        # convert_docx_to_barstock carries a per-chord alignment trace in
        # stats for tools/docx_alignment_qa.py. It is corpus-sized text and
        # no check here reads it, so it must not reach --json.
        conv = SimpleNamespace(
            chart="Title: X\nKey: C\n",
            warnings=[],
            stats={"bars": 3, "kind": "chords",
                   "alignmentTrace": [{"lyric": "words", "picks": [0]}]},
        )
        with mock.patch.object(qa, "convert_docx_to_barstock", return_value=conv), \
                mock.patch.object(qa, "parse_chart", side_effect=ValueError("stop")):
            result = qa.evaluate_song("Some Song - Chords - C.docx")

        assert result.stats["bars"] == 3
        assert "alignmentTrace" not in result.stats


@pytest.fixture
def sample_docx_report():
    """One per-file report dict, exactly as `main()`'s --json emits it
    (`asdict(r) | {"passed": r.passed}`), from a mocked conversion carrying a
    real alignment trace -- one exact-match chord, one 3-characters-off chord.
    """
    chart = {
        "title": "Song X",
        "key": "C",
        "sections": [{"lines": [
            {"type": "bars", "chords": ["C", "G"]},
            {"type": "lyrics", "content": "hello world"},
        ]}],
    }
    conv = SimpleNamespace(
        chart="Title: Song X\nKey: C\n",
        warnings=[],
        stats={
            "bars": 2, "kind": "chords",
            "alignmentTrace": [
                {"chordLine": "| C     | G     |", "lyric": "hello world",
                 "picks": [0, 6]},
            ],
        },
    )
    with mock.patch.object(qa, "convert_docx_to_barstock", return_value=conv), \
            mock.patch.object(qa, "parse_chart", return_value=chart):
        result = qa.evaluate_song("Some Song - Chords - C.docx")
    return asdict(result) | {"passed": result.passed}


class TestAlignmentAgreementStat:
    def test_qa_report_includes_alignment_agreement(self, sample_docx_report):
        assert "alignmentExactPct" in sample_docx_report["stats"]
        assert "alignmentNearPct" in sample_docx_report["stats"]

    def test_agreement_percentages_are_computed_against_the_reference(self, sample_docx_report):
        # "hello world" reference anchors for "| C | G |" over it: bar 1 at
        # column 0 -> char 0 ('h'), bar 2 lands on 'w' of "world" (index 6) --
        # both picks ([0, 6]) match exactly, so this file is 100% exact/near.
        assert sample_docx_report["stats"]["alignmentExactPct"] == 100.0
        assert sample_docx_report["stats"]["alignmentNearPct"] == 100.0

    def test_no_alignable_chords_reports_zero_not_missing(self):
        conv = SimpleNamespace(
            chart="Title: X\nKey: C\n",
            warnings=[],
            stats={"bars": 0, "kind": "lyrics", "alignmentTrace": []},
        )
        chart = {"title": "X", "key": "C",
                 "sections": [{"lines": [{"type": "lyrics", "content": "hi"}]}]}
        with mock.patch.object(qa, "convert_docx_to_barstock", return_value=conv), \
                mock.patch.object(qa, "parse_chart", return_value=chart):
            result = qa.evaluate_song("Some Song - Lyrics.docx")
        assert result.stats["alignmentExactPct"] == 0.0
        assert result.stats["alignmentNearPct"] == 0.0


class TestErrorPathSchema:
    """Both error paths emit the same per-file stat schema.

    A row whose converter raised never reached `_alignment_agreement_pcts`, so
    its `stats` lacked the two alignment keys entirely while every other row
    had them -- a consumer reading `--json` could not tell "no chords over
    lyrics" (0.0) from "errored" (absent) without checking a second field.
    """

    def test_a_raising_converter_still_reports_zero_percentages(self):
        with mock.patch.object(qa, "convert_docx_to_barstock",
                               side_effect=RuntimeError("boom")):
            result = qa.evaluate_song("Some Song - Chords - C.docx")
        assert "boom" in result.error
        assert result.stats["alignmentExactPct"] == 0.0
        assert result.stats["alignmentNearPct"] == 0.0

    def test_an_error_chart_reports_zero_percentages_too(self):
        # This path DID compute percentages from a real trace before failing;
        # a file that errored must not report an agreement number.
        conv = SimpleNamespace(
            chart="# ERROR: no text extracted\n",
            warnings=[],
            stats={"bars": 0, "kind": "chords", "alignmentTrace": [
                {"chordLine": "| C     | G     |", "lyric": "hello world",
                 "picks": [0, 6]},
            ]},
        )
        with mock.patch.object(qa, "convert_docx_to_barstock", return_value=conv):
            result = qa.evaluate_song("Some Song - Chords - C.docx")
        assert result.error.startswith("# ERROR:")
        assert result.stats["alignmentExactPct"] == 0.0
        assert result.stats["alignmentNearPct"] == 0.0

    def test_both_error_paths_carry_the_same_stat_keys(self):
        with mock.patch.object(qa, "convert_docx_to_barstock",
                               side_effect=RuntimeError("boom")):
            raised = qa.evaluate_song("Some Song - Chords - C.docx")
        conv = SimpleNamespace(chart="# ERROR: x\n", warnings=[],
                               stats={"bars": 0, "kind": "chords",
                                      "alignmentTrace": []})
        with mock.patch.object(qa, "convert_docx_to_barstock", return_value=conv):
            errored = qa.evaluate_song("Some Song - Chords - C.docx")
        for key in ("alignmentExactPct", "alignmentNearPct"):
            assert key in raised.stats and key in errored.stats
