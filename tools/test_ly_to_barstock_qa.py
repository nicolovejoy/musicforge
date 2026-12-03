"""Tests for the ly_to_barstock QA harness (ly_to_barstock_qa.py).

These exercise the harness's own pure logic against small hand-written
fixtures -- not the real corpus (see docs/archive.md for
the corpus-scale run). The "All of Me"-shaped fixture below reproduces the
real converter bugs the plan doc calls out (a \\sectNoBarNoBreak section the
converter's own extraction misses, and lyrics that vanish) so the tests
double as a regression guard: if the converter is ever fixed, these fixtures
should start passing and will need updating.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from ly_to_barstock_qa import (  # noqa: E402
    CHECK_NAMES,
    evaluate_song,
    format_summary,
    format_table,
    index_core_dir,
    match_subsequence,
    normalize_title,
    output_bar_count,
    output_has_lyrics,
    output_section_names,
    resolve_song_titles,
    run_qa,
    source_bar_count,
    source_has_lyrics,
    source_section_names,
    source_tempo,
)
from chart_to_lilypond import parse_chart


# ---------------------------------------------------------------------------
# normalize_title / Core-directory resolution
# ---------------------------------------------------------------------------

class TestNormalizeTitle:
    def test_lowercases_and_collapses_punctuation(self):
        assert normalize_title("Don't Get Around Much Anymore") == "don t get around much anymore"

    def test_strips_accents(self):
        assert normalize_title("Água de Beber") == "agua de beber"

    def test_strips_parentheticals(self):
        assert normalize_title("Água de Beber (Water to Drink)") == "agua de beber"

    def test_matches_across_variants(self):
        assert normalize_title("Água de Beber (Water to Drink)") == normalize_title("Agua de Beber")

    def test_collapses_whitespace(self):
        assert normalize_title("  East   of the Sun  ") == "east of the sun"


class TestIndexCoreDir:
    def test_indexes_by_normalized_title(self, tmp_path):
        (tmp_path / "All of Me - Ly Core - C.ly").write_text("")
        (tmp_path / "Água de Beber - Ly Core - Am.ly").write_text("")
        (tmp_path / "not-a-core-file.ly").write_text("")

        index = index_core_dir(tmp_path)

        assert normalize_title("All of Me") in index
        assert normalize_title("Agua de Beber (Water to Drink)") in index
        assert len(index) == 2  # the non-matching filename is skipped

    def test_multiple_keys_same_title_picks_one_deterministically(self, tmp_path):
        (tmp_path / "Autumn Leaves - Ly Core - Am.ly").write_text("")
        (tmp_path / "Autumn Leaves - Ly Core - Gm.ly").write_text("")

        index = index_core_dir(tmp_path)

        assert len(index) == 1
        assert index[normalize_title("Autumn Leaves")].name == "Autumn Leaves - Ly Core - Am.ly"


class TestResolveSongTitles:
    def test_resolves_and_reports_unresolved(self, tmp_path):
        (tmp_path / "All of Me - Ly Core - C.ly").write_text("")

        resolved, unresolved = resolve_song_titles(
            ["All of Me", "Some Song That Does Not Exist"], tmp_path
        )

        assert len(resolved) == 1
        assert resolved[0].name == "All of Me - Ly Core - C.ly"
        assert unresolved == ["Some Song That Does Not Exist"]


# ---------------------------------------------------------------------------
# match_subsequence
# ---------------------------------------------------------------------------

class TestMatchSubsequence:
    def test_exact_match_has_no_missing(self):
        assert match_subsequence(["A", "B", "C"], ["A", "B", "C"]) == []

    def test_extra_haystack_items_are_fine(self):
        assert match_subsequence(["A", "C"], ["A", "B", "C"]) == []

    def test_single_dropped_item_reported_alone(self):
        # This is the "All of Me drops A1" shape: needle has a leading item
        # the haystack lacks, but the rest of the needle is present in order.
        assert match_subsequence(["A1", "B", "A2", "C"], ["B", "A2", "C"]) == ["A1"]

    def test_multiple_dropped_items_each_reported(self):
        assert match_subsequence(["A", "B", "C", "D"], ["B", "D"]) == ["A", "C"]

    def test_out_of_order_item_reported_missing(self):
        assert match_subsequence(["A", "B"], ["B", "A"]) == ["B"]

    def test_empty_needle_never_missing(self):
        assert match_subsequence([], ["A", "B"]) == []

    def test_empty_haystack_reports_everything_missing(self):
        assert match_subsequence(["A", "B"], []) == ["A", "B"]


# ---------------------------------------------------------------------------
# Source-side extraction (independent of ly_to_barstock's own extraction)
# ---------------------------------------------------------------------------

SECT_NO_BAR_NO_BREAK_MELODY = r"""
refrainMelody = \relative c' {
  \time 4/4
  \sectNoBarNoBreak "A1"
  c4 d e f | g4 a b c |
  \sect "B"
  d4 e f g | a4 b c d |
}
"""

XTEXTMARK_MELODY = r"""
refrainMelody = \relative c' {
  \time 4/4
  \xTextMark \markup { \box "Intro" }
  c4 d e f |
}
"""


class TestSourceSectionNames:
    def test_sees_sectNoBarNoBreak_that_ly_to_barstock_misses(self):
        # ly_to_barstock.extract_sections_from_melody only recognizes
        # \sect / \sectStart / \xTextMark -- this is the exact reason
        # source_section_names is implemented independently, so the QA
        # harness can catch a converter blind spot rather than share it.
        assert source_section_names(SECT_NO_BAR_NO_BREAK_MELODY) == ["A1", "B"]

    def test_sees_xTextMark(self):
        assert source_section_names(XTEXTMARK_MELODY) == ["Intro"]

    def test_no_melody_block_is_empty(self):
        assert source_section_names("no melody here") == []


class TestSourceBarCount:
    def test_counts_bar_checks(self):
        assert source_bar_count(SECT_NO_BAR_NO_BREAK_MELODY) == 4

    def test_strips_bar_directive_pipes(self):
        content = r"""
refrainMelody = \relative c' {
  c4 d e f \bar "|." g4 a b c |
}
"""
        # The \bar "|." literal contains a pipe that must not be counted.
        assert source_bar_count(content) == 1

    def test_none_when_no_melody_block(self):
        assert source_bar_count("no melody here") is None


class TestSourceHasLyrics:
    def test_true_when_syllables_present(self):
        content = r"""
refrainLyrics = \lyricmode {
  Hel -- lo world
}
"""
        assert source_has_lyrics(content) is True

    def test_false_when_lyrics_block_missing(self):
        assert source_has_lyrics("no lyrics here") is False

    def test_false_when_lyrics_block_empty(self):
        content = "refrainLyrics = \\lyricmode {\n}\n"
        assert source_has_lyrics(content) is False


class TestSourceTempo:
    def test_extracts_bpm(self):
        content = r"""
refrainMelody = \relative c' {
  \tempoFour "Swing" 132
  c4 d e f |
}
"""
        assert source_tempo(content) == 132

    def test_none_when_absent(self):
        content = r"""
refrainMelody = \relative c' {
  c4 d e f |
}
"""
        assert source_tempo(content) is None


# ---------------------------------------------------------------------------
# Output-side extraction (via the real backend barstock parser)
# ---------------------------------------------------------------------------

class TestOutputExtraction:
    def test_bar_count_sums_across_sections(self):
        chart = parse_chart("[A]\n| C | G |\n\n[B]\n| Am | F | Dm |")
        assert output_bar_count(chart) == 5

    def test_section_names_in_order(self):
        chart = parse_chart("[Intro]\n| C |\n\n[Verse]\n| Am | F |")
        assert output_section_names(chart) == ["Intro", "Verse"]

    def test_has_lyrics_true(self):
        chart = parse_chart("[A]\n| C | G |\nHello there")
        assert output_has_lyrics(chart) is True

    def test_has_lyrics_false_for_instrumental(self):
        chart = parse_chart("[A]\n| C | G |")
        assert output_has_lyrics(chart) is False

    def test_ignores_stray_empty_title_header_artifact(self):
        # parse_chart's header regex requires a non-empty value, so an
        # emitted "Title: " line with an empty title (the real, corpus-wide
        # headerTitle-vs-title bug -- see docs/archive.md)
        # is not recognized as a header and falls through to being parsed as
        # a stray lyrics line reading "Title:". That must not count as
        # evidence of real lyrics surviving conversion.
        chart = parse_chart("Title: \nKey: C\nTime: 4/4\n\n[A]\n| C | G |")
        assert chart["sections"][0]["lines"][0] == {"type": "lyrics", "content": "Title:"}
        assert output_has_lyrics(chart) is False

    def test_still_detects_real_lyrics_alongside_the_artifact(self):
        chart = parse_chart("Title: \nKey: C\nTime: 4/4\n\n[A]\n| C | G |\nHello there")
        assert output_has_lyrics(chart) is True


# ---------------------------------------------------------------------------
# evaluate_song / run_qa -- end to end against small synthetic Core files
# ---------------------------------------------------------------------------

HEALTHY_CORE = r"""
title = "Simple Song"
composer = "Test Composer"

refrainKey = c

refrainMelody = \relative c' {
  \time 4/4
  \tempoFour "Swing" 120
  \sect "A"
  c4 d e f | g4 a b c |
  \sect "B"
  d4 e f g | a4 b c d |
}

refrainLyrics = \lyricmode {
  One two three four
  Five six sev -- en eight
}

refrainChords = \chordmode {
  c1 c1 | c1 c1 |
}
"""

# Mirrors the real "All of Me" defects the converter used to have: a
# \sectNoBarNoBreak section mark and headerTitle-convention headers (live on
# 817/818 real Core files). The #267 P1 hardening fixed both -- these tests
# pin the fixed behavior so it can't regress.
MODERN_CORE = r"""
headerTitle = "Buggy Song"
headerComposer = "Test Composer"

refrainKey = c

refrainMelody = \relative c' {
  \time 4/4
  \sectNoBarNoBreak "A1"
  c4 d e f | g4 a b c |
  \sect "B"
  d4 e f g | a4 b c d |
}

refrainLyrics = \lyricmode {
  One two three four
  Five six sev -- en eight
}

refrainChords = \chordmode {
  c1 c1 | c1 c1 |
}
"""


# Genuinely fails under the fixed converter: melody implies 8 bars, the chord
# block only has 2 -- a source-data mismatch the bar_count check must surface
# (its tolerance is ±2, so the gap has to be wider than that).
MISMATCH_CORE = r"""
headerTitle = "Mismatch Song"
headerComposer = "Test Composer"

refrainKey = c

refrainMelody = \relative c' {
  \time 4/4
  \sect "A"
  c4 d e f | g4 a b c | c4 d e f | g4 a b c |
  \sect "B"
  d4 e f g | a4 b c d | d4 e f g | a4 b c d |
}

refrainChords = \chordmode {
  c1 | c1 |
}
"""


class TestEvaluateSongHealthy:
    def test_all_checks_pass(self, tmp_path):
        path = tmp_path / "Simple Song - Ly Core - C.ly"
        path.write_text(HEALTHY_CORE)

        result = evaluate_song(path)

        assert result.passed, result.details
        assert set(result.checks) == set(CHECK_NAMES)
        assert all(result.checks.values())


class TestEvaluateSongModernConventions:
    def test_headers_pass_on_headerTitle_convention(self, tmp_path):
        path = tmp_path / "Modern Song - Ly Core - C.ly"
        path.write_text(MODERN_CORE)

        result = evaluate_song(path)

        assert result.checks["headers"] is True, result.details

    def test_section_coverage_keeps_sectNoBarNoBreak_A1(self, tmp_path):
        path = tmp_path / "Modern Song - Ly Core - C.ly"
        path.write_text(MODERN_CORE)

        result = evaluate_song(path)

        assert result.checks["section_coverage"] is True, result.details
        assert result.passed, result.details

    def test_bar_count_mismatch_fails(self, tmp_path):
        path = tmp_path / "Mismatch Song - Ly Core - C.ly"
        path.write_text(MISMATCH_CORE)

        result = evaluate_song(path)

        assert result.passed is False
        assert result.checks["bar_count"] is False
        # Converter still runs and emits parseable output -- runs/valid are a
        # weaker floor than the content checks.
        assert result.checks["runs"] is True
        assert result.checks["valid_barstock"] is True


class TestEvaluateSongErrorPaths:
    def test_missing_chord_block_fails_everything(self, tmp_path):
        path = tmp_path / "No Chords - Ly Core - C.ly"
        path.write_text('title = "No Chords"\nrefrainKey = c\n')

        result = evaluate_song(path)

        assert result.passed is False
        assert result.error.startswith("# ERROR:")
        assert all(v is False for v in result.checks.values())

    def test_unreadable_file_fails_everything(self, tmp_path):
        missing = tmp_path / "does-not-exist.ly"

        result = evaluate_song(missing)

        assert result.passed is False
        assert result.error
        assert all(v is False for v in result.checks.values())


class TestRunQa:
    def test_runs_multiple_songs(self, tmp_path):
        healthy = tmp_path / "Simple Song - Ly Core - C.ly"
        healthy.write_text(HEALTHY_CORE)
        mismatch = tmp_path / "Mismatch Song - Ly Core - C.ly"
        mismatch.write_text(MISMATCH_CORE)

        results = run_qa([healthy, mismatch])

        assert len(results) == 2
        assert results[0].passed is True
        assert results[1].passed is False


# ---------------------------------------------------------------------------
# Reporting
# ---------------------------------------------------------------------------

class TestFormatting:
    def test_table_marks_pass_and_fail(self, tmp_path):
        healthy = tmp_path / "Simple Song - Ly Core - C.ly"
        healthy.write_text(HEALTHY_CORE)
        mismatch = tmp_path / "Mismatch Song - Ly Core - C.ly"
        mismatch.write_text(MISMATCH_CORE)

        table = format_table(run_qa([healthy, mismatch]))

        assert "PASS  Simple Song" in table
        assert "FAIL  Mismatch Song" in table
        assert "FAIL bar_count" in table

    def test_summary_counts_per_check(self, tmp_path):
        healthy = tmp_path / "Simple Song - Ly Core - C.ly"
        healthy.write_text(HEALTHY_CORE)
        mismatch = tmp_path / "Mismatch Song - Ly Core - C.ly"
        mismatch.write_text(MISMATCH_CORE)

        summary = format_summary(run_qa([healthy, mismatch]))

        assert "1/2 songs passed all checks" in summary
        assert "bar_count: 1/2 passed" in summary
