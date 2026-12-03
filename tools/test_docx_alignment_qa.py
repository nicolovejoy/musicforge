"""Tests for the caret-alignment agreement metric (tools/docx_alignment_qa.py).

The reference is computed from source geometry alone (bold Arial advance
widths, character resolution); the scorer compares the converter's own picks
against it. Both are pure functions over small hand-written cases here --
corpus numbers live in docs/archive.md.
"""
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from arial_metrics import text_width  # noqa: E402
from docx_to_barstock import parse_chord_line  # noqa: E402
from docx_to_barstock import text_width as converter_width  # noqa: E402
import docx_alignment_qa as alignment_qa  # noqa: E402
from docx_alignment_qa import (  # noqa: E402
    bold_columns,
    entry_deltas,
    reference_anchors,
    reference_anchors_from_columns,
    rollup,
    score,
    score_conversion,
    score_entry,
    unplaced_count,
)


class TestReferenceAnchors:
    def test_reference_anchor_lands_mid_word(self):
        # Chord positioned (in bold units) exactly over the 't' of "traveling".
        lyric = "I'm a traveling man"
        x = text_width("I'm a t")
        assert reference_anchors_from_columns([(x, "D")], lyric) == [len("I'm a ")]
        # ^ anchor snaps to the start of the character whose span contains x --
        # here x sits on the boundary of 't', index 6 is "t".

    def test_reference_anchor_excludes_trailing_chords(self):
        lyric = "go"
        far = text_width("go") + 5000
        assert reference_anchors_from_columns([(0, "C"), (far, "G")], lyric) == [0]

    def test_a_chord_over_a_space_belongs_to_the_next_word(self):
        # x sits inside the space between "a" and "traveling"; the syllable
        # under it is the next word's first character, not the space.
        lyric = "I'm a traveling man"
        x = text_width("I'm a") + 100
        assert reference_anchors_from_columns([(x, "D")], lyric) == [len("I'm a ")]

    def test_a_chord_over_trailing_space_is_excluded(self):
        # Nothing to sing under it, so it is a legal trailing chord.
        lyric = "go   "
        x = text_width("go ") + 10
        assert reference_anchors_from_columns([(x, "G")], lyric) == []

    def test_anchors_are_non_decreasing(self):
        lyric = "Blue days all of them gone"
        cols = [(0, "C"), (text_width("Blue "), "F"), (text_width("Blue days all "), "G")]
        anchors = reference_anchors_from_columns(cols, lyric)
        assert anchors == sorted(anchors)
        assert anchors == [0, 5, 14]

    def test_empty_inputs(self):
        assert reference_anchors_from_columns([], "words") == []
        assert reference_anchors_from_columns([(0, "C")], "") == []
        assert reference_anchors_from_columns([(0, "C")], "    ") == []

    def test_bold_metrics_are_used_not_regular(self):
        # The distinguishing case: a lyric prefix measured in REGULAR units is
        # narrower than in bold, so a regular-weight reference would put this
        # chord one character later. Contrast against true regular (bold=False)
        # here, not the converter's own text_width -- as of #4 the converter
        # measures in bold too, so `converter_width` no longer differs.
        lyric = "wwwwwwwwww aaa"
        x = text_width("wwwwwwwwww")          # bold: right edge of the 10th w
        assert text_width("wwwwwwwwww", bold=False) < x
        assert reference_anchors_from_columns([(x, "C")], lyric) == [9]


class TestBoldColumns:
    def test_each_anchor_is_the_same_prefix_measured_in_bold(self):
        cl = parse_chord_line("| Amaj7 Bm7 | Dmaj7 |")
        converter = [x for x, _c in cl.columns]
        bold = [x for x, _c in bold_columns(cl)]
        # The inversion is exact: every bold x is the bold width of the same
        # prefix of the measured line whose width the converter itself stored.
        for conv_x, bold_x in zip(converter, bold):
            i = next(i for i in range(len(cl.measured) + 1)
                     if converter_width(cl.measured[:i]) == conv_x)
            assert bold_x == text_width(cl.measured[:i])
        # As of #4 the converter measures in bold too, so bold_columns is an
        # identity map over cl.columns -- self-consistency, not drift. (See
        # the Honesty note in docx_alignment_qa.py.)
        assert bold == converter

    def test_a_label_prefix_is_measured_as_the_converter_measured_it(self):
        # parse_chord_line blanks a "Solo:" prefix to spaces before measuring;
        # the reference must invert against that same string, not the raw line.
        cl = parse_chord_line("Solo: | E | A |")
        assert cl.measured == "      | E | A |"
        assert bold_columns(cl)[0][0] == text_width("      | ")

    def test_a_column_that_is_not_a_prefix_width_raises(self):
        # Unreachable by construction, and it used to CLAMP -- which would
        # silently move the reference anchor for that chord and quietly change
        # the number this whole tool exists to report. A metric that shifts an
        # anchor rather than failing is the exact defect class this branch
        # removes, so the branch now raises.
        cl = parse_chord_line("| E | A |")
        cl.columns = [(cl.columns[0][0] + 1, "E")]
        with pytest.raises(ValueError, match="not a prefix width"):
            bold_columns(cl)


class TestReferenceAnchorsFromChordLine:
    def test_wrapper_parses_the_chord_line_and_measures_it_in_bold(self):
        chord_line = "| Amaj7 Bm7 | Dmaj7 |"
        lyric = "wandering lonely over the wide open prairie"
        cl = parse_chord_line(chord_line)
        assert reference_anchors(chord_line, lyric) == [0, 7, 13]
        # As of #4 the converter's own columns are already bold, so passing
        # them straight through (skipping bold_columns' inversion) lands on
        # the same anchors -- pre-#4 this used to drift a character earlier
        # on every anchor but the first, because the converter measured in
        # regular. See the Honesty note in docx_alignment_qa.py.
        assert reference_anchors_from_columns(cl.columns, lyric) == [0, 7, 13]

    def test_a_non_chord_line_has_no_anchors(self):
        assert reference_anchors("just some words here", "a lyric") == []


class TestScore:
    def test_score_counts_exact_and_near(self):
        entry = {"picks": [0, 7]}
        expected = [0, 6]
        s = score(entry, expected)
        assert s == {"exact": 1, "near": 2, "total": 2}

    def test_off_by_three_is_neither_exact_nor_near(self):
        assert score({"picks": [10]}, [7]) == {"exact": 0, "near": 0, "total": 1}

    def test_unpaired_chords_count_against_the_total(self):
        # The converter placed one caret where the reference expects two.
        assert score({"picks": [0]}, [0, 9]) == {"exact": 1, "near": 1, "total": 2}
        # ... and the other direction.
        assert score({"picks": [0, 9]}, [0]) == {"exact": 1, "near": 1, "total": 2}

    def test_empty(self):
        assert score({"picks": []}, []) == {"exact": 0, "near": 0, "total": 0}


class TestScoreEntry:
    def test_scores_a_trace_entry_end_to_end(self):
        # A whole trace entry, as convert_docx_to_barstock emits it.
        # Exactly the three keys the converter emits -- the scorer re-derives
        # the columns from `chordLine`, which is why the trace does not carry
        # them (see TestAlignmentTraceContract in test_docx_to_barstock.py).
        entry = {
            "lyric": "one two three",
            "chordLine": "| C     | F     |",
            "picks": [0, 4],
        }
        expected = reference_anchors(entry["chordLine"], entry["lyric"])
        assert score_entry(entry) == score(entry, expected)
        # The chord line's own geometry puts "F" over the "o" of "two" (index
        # 6); the converter snapped it to the word start (index 4) -- near, not
        # exact. That gap is the thing this metric measures.
        assert expected == [0, 6]
        assert score_entry(entry) == {"exact": 1, "near": 2, "total": 2}


class TestEntryDeltas:
    """Signed pick-minus-reference offsets -- the direction/tail evidence
    behind docs/archive.md's "every
    disagreement is to the RIGHT" and "deltas skip +1" claims, which the
    exact/near/total triple alone cannot reproduce."""

    def test_positive_when_the_caret_sits_right_of_the_reference(self):
        assert entry_deltas({"picks": [5]}, [3]) == [2]

    def test_negative_when_the_caret_sits_left_of_the_reference(self):
        assert entry_deltas({"picks": [1]}, [4]) == [-3]

    def test_zero_is_an_exact_match(self):
        assert entry_deltas({"picks": [7]}, [7]) == [0]

    def test_stops_at_the_shorter_side_like_score(self):
        # Mirrors score()'s pairing exactly: unpaired entries on either side
        # contribute no delta (unplaced_count is what counts those).
        assert entry_deltas({"picks": [0]}, [0, 9]) == [0]
        assert entry_deltas({"picks": [0, 9]}, [0]) == [0]

    def test_empty(self):
        assert entry_deltas({"picks": []}, []) == []


class TestUnplacedCount:
    def test_zero_when_picks_cover_every_reference_anchor(self):
        assert unplaced_count({"picks": [0, 1]}, [0, 1]) == 0

    def test_counts_reference_anchors_with_no_caret_at_all(self):
        # The prefix rule stops at the first chord it cannot place -- these
        # are the anchors past that point.
        assert unplaced_count({"picks": [0]}, [0, 5, 9]) == 2

    def test_never_negative_when_the_converter_placed_more_than_expected(self):
        assert unplaced_count({"picks": [0, 1, 2]}, [0]) == 0

    def test_empty(self):
        assert unplaced_count({"picks": []}, []) == 0


class TestScoreConversionHistogram:
    """score_conversion's exact/near/total keys are unchanged (TestScore and
    TestScoreEntry above pin that shape exactly via ==); histogram/unplaced
    are additive aggregation, isolated here from reference_anchors/
    parse_chord_line so the test is about the aggregation math, not lyric
    parsing."""

    def test_totals_are_unchanged_from_before(self, monkeypatch):
        monkeypatch.setattr(alignment_qa, "reference_anchors",
                             lambda chord_line, lyric: [0, 5])
        conv = SimpleNamespace(stats={"alignmentTrace": [
            {"chordLine": "x", "lyric": "a", "picks": [0, 8]},
        ]})
        result = score_conversion(conv)
        assert result["exact"] == 1
        assert result["near"] == 1
        assert result["total"] == 2

    def test_histogram_tallies_signed_deltas_across_entries(self, monkeypatch):
        anchors_by_lyric = {"a": [0, 5], "b": [2]}
        monkeypatch.setattr(alignment_qa, "reference_anchors",
                             lambda chord_line, lyric: anchors_by_lyric[lyric])
        conv = SimpleNamespace(stats={"alignmentTrace": [
            {"chordLine": "x", "lyric": "a", "picks": [0, 8]},   # deltas 0, +3
            {"chordLine": "x", "lyric": "b", "picks": []},       # 1 unplaced
        ]})
        result = score_conversion(conv)
        assert result["histogram"] == {0: 1, 3: 1}
        assert result["unplaced"] == 1

    def test_no_trace_entries_gives_empty_histogram_and_zero_unplaced(self):
        conv = SimpleNamespace(stats={"alignmentTrace": []})
        result = score_conversion(conv)
        assert result["histogram"] == {}
        assert result["unplaced"] == 0
        assert result == {"exact": 0, "near": 0, "total": 0,
                           "histogram": {}, "unplaced": 0,
                           "unknownWidths": {}}


class TestRollupDeltas:
    def test_sums_per_file_histograms_and_splits_by_direction(self):
        rows = [
            {"total": 2, "exact": 1, "near": 1, "error": "",
             "histogram": {0: 1, 3: 1}, "unplaced": 0},
            {"total": 1, "exact": 0, "near": 0, "error": "",
             "histogram": {-1: 1}, "unplaced": 1},
        ]
        summary = rollup(rows)
        assert summary["unplaced"] == 1
        assert summary["deltas"]["paired"] == 3
        assert summary["deltas"]["rightward"] == 1  # the +3
        assert summary["deltas"]["leftward"] == 1    # the -1
        assert summary["deltas"]["histogram"] == {0: 1, 3: 1, -1: 1}

    def test_error_rows_and_rows_with_no_chords_over_lyrics_contribute_nothing(self):
        rows = [{"total": 0, "exact": 0, "near": 0, "error": "boom"}]
        summary = rollup(rows)
        assert summary["unplaced"] == 0
        assert summary["deltas"] == {"paired": 0, "rightward": 0,
                                      "leftward": 0, "histogram": {}}
        assert summary["unknown_widths"] == {"chars": 0, "distinct": 0,
                                             "histogram": {}}


class TestUnknownWidthCounter:
    """A missing width-table entry is otherwise SILENT.

    The converter and this reference share `arial_metrics`, so a character
    neither knows is measured at DEFAULT_WIDTH on both sides: they agree
    perfectly on an anchor that is simply wrong, and the agreement percentage
    says nothing. The curly-quote/dash/ellipsis class was found by eye; this
    counter is what makes the next one a number in the report.
    """

    def test_counts_characters_with_no_table_entry_per_conversion(self):
        conv = SimpleNamespace(stats={"alignmentTrace": [
            {"chordLine": "| C |", "lyric": "☃ snowman ☃", "picks": [0]},
        ]})
        assert score_conversion(conv)["unknownWidths"] == {"☃": 2}

    def test_the_typographic_class_is_no_longer_unknown(self):
        # The gap this counter was added alongside: Word autocorrects every
        # apostrophe to U+2019, and each one used to measure 556 instead of
        # 278 -- dragging every anchor after it on the line.
        conv = SimpleNamespace(stats={"alignmentTrace": [
            {"chordLine": "| C |", "lyric": "don’t — stop…",
             "picks": [0]},
        ]})
        assert score_conversion(conv)["unknownWidths"] == {}

    def test_rollup_sums_and_counts_distinct(self):
        rows = [
            {"total": 1, "exact": 1, "near": 1, "error": "",
             "unknownWidths": {"☃": 2, "☠": 1}},
            {"total": 1, "exact": 1, "near": 1, "error": "",
             "unknownWidths": {"☃": 3}},
        ]
        summary = rollup(rows)
        assert summary["unknown_widths"] == {
            "chars": 6, "distinct": 2,
            "histogram": {"☃": 5, "☠": 1},
        }
