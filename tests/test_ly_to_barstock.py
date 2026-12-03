"""
Tests for tools/ly_to_barstock.py — LilyPond Core -> BarStock converter (#267 P1).

Covers the three P1 hardening defects plus the corpus-wide bugs found while
fixing them:
  1. repeat/volta + \\alternative expansion (was dropping bars/sections)
  2. \\sect* mark coverage + section ordering (was missing several corpus
     variants, e.g. \\sectNoBarNoBreak, which is why "All of Me" lost its A1)
  3. lyric alignment "silently empty" (root-caused to the same missing
     \\sectNoBarNoBreak coverage on All of Me; also added explicit warnings
     instead of silent drops when alignment genuinely can't complete)
  4. header extraction (headerTitle/headerComposer/headerPoet convention —
     was always blank, which made every converted chart invalid barstock)
  5. chord-block alias resolution (many corpus songs alias refrainChords to
     an arbitrarily-named variable instead of a literal \\chordmode block)

Cross-checked against chart_to_lilypond.parse_chart — the same parser the
backend uses for authored barstock charts — so "valid barstock syntax" is
verified against the real parser, not just against ly_to_barstock's own
assumptions.
"""
import pytest

from chart_to_lilypond import parse_chart
from tools.ly_to_barstock import (
    QUALITY_TO_DISPLAY,
    choose_chord_block,
    convert_ly_to_barstock,
    extract_header_field,
    extract_sections_from_melody,
    extract_syllables,
    map_syllables_to_bars,
    parse_ly_chord,
    parse_melody_bars,
    unfold_repeats,
)


ALL_OF_ME_PATH = "lilypond-data/Core/All of Me - Ly Core - C.ly"
AS_TIME_GOES_BY_PATH = "lilypond-data/Core/As Time Goes By - Ly Core - Eb.ly"
CALL_ME_PATH = "lilypond-data/Core/Call Me - Ly Core - C.ly"
BYE_BYE_BLUES_PATH = "lilypond-data/Core/Bye Bye Blues - Ly Core - C.ly"
ROUND_MIDNIGHT_PATH = "lilypond-data/Core/Round Midnight - Ly Core - Eb.ly"


def _skip_if_missing(path):
    import os
    if not os.path.exists(path):
        pytest.skip(f"lilypond-data submodule not checked out (missing {path})")


# ---------------------------------------------------------------------------
# unfold_repeats — the volta/alternative expansion fix
# ---------------------------------------------------------------------------

class TestUnfoldRepeats:
    def test_plain_text_untouched(self):
        assert unfold_repeats("c4 d4 e4 f4 | g1 |") == "c4 d4 e4 f4 | g1 |"

    def test_repeat_volta_keeps_body_once(self):
        # \repeat volta is a repeat SIGN in the engraving, not a literal
        # duplicate — the printed/lyricsto-aligned note sequence has the
        # body once.
        text = r"\repeat volta 2 { c4 d4 | e4 f4 | }"
        assert unfold_repeats(text) == " c4 d4 | e4 f4 | "

    def test_repeat_unfold_duplicates_body(self):
        # \repeat unfold IS literally duplicated when engraved.
        text = r"\repeat unfold 3 { c4 | }"
        result = unfold_repeats(text)
        assert result.count("c4") == 3

    def test_alternative_keeps_each_ending_once_in_order(self):
        # This is the exact shape that dropped the first ending's bars
        # before the fix (a non-brace-aware regex ate \volta 1's content
        # along with the \alternative wrapper).
        text = (
            r"\repeat volta 2 { body4 "
            r"\alternative { \volta 1 { end1a end1b } \volta 2 { end2a } } }"
        )
        result = unfold_repeats(text)
        # both endings must survive, in written order
        assert "end1a" in result
        assert "end1b" in result
        assert "end2a" in result
        assert result.index("end1a") < result.index("end2a")
        # and the wrapper commands themselves are gone
        assert "\\repeat" not in result
        assert "\\alternative" not in result
        assert "\\volta" not in result

    def test_nested_tuplet_braces_survive_inside_alternative(self):
        text = r"\repeat volta 2 { \alternative { \volta 1 { \tuplet 3/2 { c4 d4 e4 } } \volta 2 { g1 } } }"
        result = unfold_repeats(text)
        assert "\\tuplet 3/2 { c4 d4 e4 }" in result
        assert "g1" in result

    def test_volta_with_multiple_numbers(self):
        text = r"\alternative { \volta 1, 2 { shared } \volta 3 { third } }"
        result = unfold_repeats(text)
        assert "shared" in result
        assert "third" in result

    def test_unmatched_brace_does_not_crash(self):
        # Defensive: malformed input should not raise.
        result = unfold_repeats(r"\repeat volta 2 { c4 d4")
        assert "c4" in result and "d4" in result


# ---------------------------------------------------------------------------
# extract_sections_from_melody — \sect* variant coverage + ordering
# ---------------------------------------------------------------------------

class TestExtractSectionsFromMelody:
    def test_sect(self):
        melody = '\\time 4/4\nc4 d4 e4 f4 |\n\\sect "B"\ng4 a4 b4 c4 |'
        assert extract_sections_from_melody(melody) == [(1, "B")]

    def test_sect_no_bar_no_break_detected(self):
        # This exact mark is what "All of Me"'s A1 section uses — it was
        # invisible to the pre-fix converter entirely.
        melody = '\\sectNoBarNoBreak "A1"\nc4 d4 e4 f4 |'
        assert extract_sections_from_melody(melody) == [(0, "A1")]

    def test_all_sect_variants_recognized(self):
        variants = [
            "sect", "sectStart", "sectNoBreak", "sectNoBarNoBreak", "sectNoBar",
            "sectPageBreak", "sectGap", "sectStartRefrain", "sectNoBarNoBreakSegno",
            "sectSegno", "sectNoBarGap", "sectStartSolos", "sectNoBarSegno",
            "sectNoBarPageBreak", "sectStartRefrainSegno",
        ]
        for variant in variants:
            melody = f'\\{variant} "Marker"\nc4 |'
            result = extract_sections_from_melody(melody)
            assert result == [(0, "Marker")], f"\\{variant} not recognized"

    def test_sections_in_source_order(self):
        melody = (
            '\\sect "A1"\nc4 c4 c4 c4 |\n'
            '\\sect "B"\nd4 d4 d4 d4 |\n'
            '\\sect "A2"\ne4 e4 e4 e4 |'
        )
        result = extract_sections_from_melody(melody)
        assert [name for _, name in result] == ["A1", "B", "A2"]
        assert [bar for bar, _ in result] == [0, 1, 2]

    def test_xtextmark_quoted(self):
        melody = '\\xTextMark \\markup{ \\bold \\box "A1,A2" }\nc4 |'
        assert extract_sections_from_melody(melody) == [(0, "A1,A2")]

    def test_xtextmark_bare_quote_no_markup_braces(self):
        melody = '\\xTextMark "Verse"\nc4 |'
        assert extract_sections_from_melody(melody) == [(0, "Verse")]

    def test_xtextmark_unquoted_box_word(self):
        # Rare corpus form (e.g. "Yardbird Suite"): \box A1,A2 with no quotes
        # at all. Must not spill over into a later \bar "..." string on a
        # different line.
        melody = '\\xTextMark \\markup{ \\bold \\box A1,A2 }\nc4 |\n\\bar ".|:"\nd4 |'
        result = extract_sections_from_melody(melody)
        assert result == [(0, "A1,A2")]

    def test_bar_command_pipe_not_counted_as_bar_line(self):
        # \bar "||-||" contains a literal | inside the quoted style string;
        # it must not be counted as a bar separator.
        melody = 'c4 d4 e4 f4 | \\bar "||-||"\n\\sect "B"\ng4 |'
        result = extract_sections_from_melody(melody)
        assert result == [(1, "B")]

    def test_no_melody_returns_empty(self):
        assert extract_sections_from_melody(None) == []
        assert extract_sections_from_melody("") == []

    def test_repeat_volta_body_bars_counted_once(self):
        # Consistency with unfold_repeats: a plain repeat (no alternative)
        # contributes its body's bar count once, matching the printed score.
        melody = (
            '\\repeat volta 2 { c4 c4 c4 c4 | d4 d4 d4 d4 | }\n'
            '\\sect "B"\ne4 |'
        )
        assert extract_sections_from_melody(melody) == [(2, "B")]


# ---------------------------------------------------------------------------
# extract_header_field — headerTitle/headerComposer convention
# ---------------------------------------------------------------------------

class TestExtractHeaderField:
    def test_prefers_header_prefixed_convention(self):
        content = 'headerTitle = "My Song"\nheaderComposer = "Someone"\n'
        assert extract_header_field(content, 'title') == 'My Song'
        assert extract_header_field(content, 'composer') == 'Someone'

    def test_falls_back_to_bare_name(self):
        content = 'title = "Old Style Song"\n'
        assert extract_header_field(content, 'title') == 'Old Style Song'

    def test_bare_name_does_not_false_positive_on_prefixed(self):
        # 'title' (lowercase) must not accidentally match inside
        # "headerTitle" via a loose substring search.
        content = 'headerTitle = "Correct"\n'
        assert extract_header_field(content, 'title') == 'Correct'

    def test_missing_field_returns_empty_string(self):
        assert extract_header_field('headerComposer = "X"\n', 'title') == ''


# ---------------------------------------------------------------------------
# map_syllables_to_bars — leftover reporting (no silent drops)
# ---------------------------------------------------------------------------

class TestMapSyllablesToBars:
    def test_full_consumption_no_leftover(self):
        bar_data = [{'notes': 2, 'beat_offsets': [0.0, 1.0]}]
        syllables = [('a', False, 0, False), ('b', False, 0, False)]
        mapped, leftover = map_syllables_to_bars(syllables, bar_data, has_pickup=False)
        assert len(mapped) == 2
        assert leftover == []

    def test_leftover_syllables_reported_not_dropped_silently(self):
        bar_data = [{'notes': 1, 'beat_offsets': [0.0]}]
        syllables = [
            ('a', False, 0, False),
            ('b', False, 0, False),
            ('c', False, 0, False),
        ]
        mapped, leftover = map_syllables_to_bars(syllables, bar_data, has_pickup=False)
        assert len(mapped) == 1
        assert [text for text, *_ in leftover] == ['b', 'c']

    def test_pickup_offsets_bar_index(self):
        bar_data = [
            {'notes': 1, 'beat_offsets': [0.0]},
            {'notes': 1, 'beat_offsets': [0.0]},
        ]
        syllables = [('pick', False, 0, False), ('one', False, 0, False)]
        mapped, _ = map_syllables_to_bars(syllables, bar_data, has_pickup=True)
        assert mapped[0][0] == -1  # pickup measure
        assert mapped[1][0] == 0


# ---------------------------------------------------------------------------
# End-to-end conversions against real corpus files, validated through the
# actual barstock parser (chart_to_lilypond.parse_chart) — same one the
# backend uses for authored charts.
# ---------------------------------------------------------------------------

class TestConvertAllOfMe:
    """All of Me — the named repro for the A1-drop / silently-empty-lyrics bug."""

    def setup_method(self):
        _skip_if_missing(ALL_OF_ME_PATH)
        self.text, self.warnings = convert_ly_to_barstock(ALL_OF_ME_PATH, report_warnings=True)
        self.chart = parse_chart(self.text)

    def test_valid_barstock(self):
        assert self.chart['title'] == 'All of Me'

    def test_a1_section_present(self):
        # This is the literal repro from the issue: A1 was completely
        # missing from the output.
        names = [s['name'] for s in self.chart['sections']]
        assert names == ['A1', 'B', 'A2', 'C']

    def test_a1_has_bars(self):
        a1 = self.chart['sections'][0]
        bar_lines = [line for line in a1['lines'] if line['type'] == 'bars']
        assert len(bar_lines) >= 2
        total_bars = sum(len(line['chords']) for line in bar_lines)
        assert total_bars == 8  # AABA, 8 bars per section

    def test_all_four_sections_have_correct_bar_totals(self):
        for section in self.chart['sections']:
            bar_lines = [line for line in section['lines'] if line['type'] == 'bars']
            total_bars = sum(len(line['chords']) for line in bar_lines)
            assert total_bars == 8, f"{section['name']} has {total_bars} bars, expected 8"

    def test_lyrics_present_in_every_section(self):
        # The other half of the same repro: lyrics were silently empty.
        for section in self.chart['sections']:
            lyric_lines = [line for line in section['lines'] if line['type'] == 'lyrics']
            assert lyric_lines, f"{section['name']} has no lyrics"

    def test_no_warnings(self):
        # All of Me has no repeats/alternatives and clean lyric alignment —
        # a fully clean conversion should raise no warnings.
        assert self.warnings == []

    def test_header_fields_populated(self):
        assert self.chart['title'] == 'All of Me'
        assert 'Marks' in self.chart['author'] or 'Simons' in self.chart['author']
        assert self.chart['key'] == 'C'
        assert self.chart['tempo'] == 110


class TestConvertAsTimeGoesBy:
    """repeat volta + \\alternative with two 1st/2nd endings, real lyrics."""

    def setup_method(self):
        _skip_if_missing(AS_TIME_GOES_BY_PATH)
        self.text, self.warnings = convert_ly_to_barstock(AS_TIME_GOES_BY_PATH, report_warnings=True)
        self.chart = parse_chart(self.text)

    def test_valid_barstock(self):
        assert self.chart['title'] == 'As Time Goes By'

    def test_sections_in_order_none_dropped(self):
        names = [s['name'] for s in self.chart['sections']]
        # "A1,A2" is the combined xTextMark label covering both alternative
        # endings; B and A3 follow. No section is skipped.
        assert names == ['A1,A2', 'B', 'A3']

    def test_both_alternative_endings_contribute_bars(self):
        # Before the fix, the \alternative-stripping regex dropped the
        # first \volta ending's bars entirely.
        first_section = self.chart['sections'][0]
        bar_lines = [line for line in first_section['lines'] if line['type'] == 'bars']
        total_bars = sum(len(line['chords']) for line in bar_lines)
        # body (6 bars) + 1st ending (2 bars) + 2nd ending (2 bars) = 10
        assert total_bars == 10

    def test_all_lyric_syllables_consumed(self):
        # The full refrainLyrics block (100 syllables) should align across
        # the unfolded melody with nothing silently dropped.
        assert not any('dropped' in w for w in self.warnings)

    def test_lyrics_present(self):
        has_lyrics = any(
            line['type'] == 'lyrics'
            for section in self.chart['sections']
            for line in section['lines']
        )
        assert has_lyrics


class TestConvertChordBlockAliasResolution:
    """Corpus songs where refrainChords aliases an arbitrarily-named
    variable instead of assigning a literal \\chordmode block directly."""

    def test_bye_bye_blues_resolves_ug_chords_alias(self):
        _skip_if_missing(BYE_BYE_BLUES_PATH)
        text = convert_ly_to_barstock(BYE_BYE_BLUES_PATH)
        assert not text.startswith('# ERROR')
        chart = parse_chart(text)
        assert chart['sections']
        assert any(
            line['type'] == 'bars' and line['chords']
            for section in chart['sections']
            for line in section['lines']
        )

    def test_round_midnight_resolves_assoc_default_chord_set(self):
        # Since Eric's 2026-09-22 rearrangement the file carries four chord
        # sets picked by a Scheme `assoc` on alternateChords, none of them
        # named refrain*. The converter has to land on the default, "hlrb"
        # (halLeonardRefrainChords), which opens on Ebm.
        _skip_if_missing(ROUND_MIDNIGHT_PATH)
        text = convert_ly_to_barstock(ROUND_MIDNIGHT_PATH)
        assert not text.startswith('# ERROR')
        chart = parse_chart(text)
        assert chart['title'] == "'Round Midnight"
        assert chart['sections']
        first_bars = next(
            line for section in chart['sections']
            for line in section['lines'] if line['type'] == 'bars'
        )
        assert first_bars['chords'][0].split()[0] == 'Ebm'

    def test_assoc_picker_prefers_the_default_key_over_list_order(self):
        content = (
            'firstSet = \\chordmode { c1 }\n'
            'secondSet = \\chordmode { d1 }\n\n'
            "alternateChords = #(if (and (defined? 'alternateChords) alternateChords)\n"
            '                    alternateChords\n'
            '                    "two")\n\n'
            'refrainChords = #(let ((v (assoc alternateChords\n'
            '                           (list\n'
            '                            (cons "one" firstSet)\n'
            '                            (cons "two" secondSet)))))\n'
            '                  (if v (cdr v) #{ \\chordmode { } #}))\n'
        )
        assert choose_chord_block(content).strip() == 'd1'


class TestConvertWarnsInsteadOfSilentlyEmpty:
    def test_genuinely_empty_lyrics_block_warns(self):
        # "Call Me" defines refrainLyrics = \lyricmode { } — truly empty in
        # the source. The converter must say so rather than emit nothing
        # with no explanation.
        _skip_if_missing(CALL_ME_PATH)
        _, warnings = convert_ly_to_barstock(CALL_ME_PATH, report_warnings=True)
        assert any('no syllables' in w for w in warnings)

    def test_missing_chord_block_reports_error(self, tmp_path):
        ly_file = tmp_path / "No Chords - Ly Core - C.ly"
        ly_file.write_text('headerTitle = "No Chords"\n')
        text, warnings = convert_ly_to_barstock(str(ly_file), report_warnings=True)
        assert text.startswith('# ERROR:')
        assert any('no chord block' in w for w in warnings)


# ---------------------------------------------------------------------------
# Title emission must never produce an empty "Title: " line — the backend
# parser's HEADER_PATTERN requires a non-empty value, so an empty title
# would be misparsed as a stray lyrics line reading "Title:".
# ---------------------------------------------------------------------------

class TestTitleEmissionNeverEmpty:
    def test_all_of_me_title_line_has_a_value(self):
        _skip_if_missing(ALL_OF_ME_PATH)
        text = convert_ly_to_barstock(ALL_OF_ME_PATH)
        title_lines = [line for line in text.split('\n') if line.startswith('Title:')]
        assert len(title_lines) == 1
        assert title_lines[0].strip() != 'Title:'


# ---------------------------------------------------------------------------
# Chord quality mapping (#282).
#
# The quality table is scanned as an ORDERED PREFIX match, so a missing entry
# does not fail loudly — it silently falls through to the first shorter entry
# that happens to prefix-match. That turned `:maj` into a MINOR chord.
#
# Expected values are the "Barstock today" column of
# docs/archive.md §3, NOT the "Proposed target" column —
# the Brandt-Roemer target (`C MA 7`, `C7 SUS`) is separate, pinned work.
# Corpus counts are occurrences in lilypond-data/Core at the time of the fix.
# ---------------------------------------------------------------------------

class TestChordQualityMapping:
    # The three outright bugs named in #282.
    def test_maj_is_major_seventh_not_minor(self):
        """`c:maj` is LilyPond for major SEVENTH (convention doc §3.1 line 72).

        Regression: fell through to the `:m` entry and emitted `Cm` — a minor
        triad where the source says major. Wrong harmony, 13 corpus chords.
        """
        assert parse_ly_chord('c1:maj')[0] == 'Cmaj7'

    @pytest.mark.parametrize('token,expected', [
        ('c1:sus7', 'C7sus4'),    # 269 in corpus — the big one
        ('c1:sus9', 'C9sus4'),    # 144
        ('c1:sus13', 'C13sus4'),  # 19
        ('c1:sus', 'Csus4'),      # 12 — bare :sus is sus4 (§3.3)
        ('c1:7sus', 'C7sus4'),    # 6
        ('c1:9sus4', 'C9sus4'),   # 5
    ])
    def test_suspensions_are_not_dropped(self, token, expected):
        """Suspensions had no table entry, so the suspension vanished entirely.

        `:sus7` matched nothing and emitted a bare `C` — a plain major triad
        standing in for a dominant 7 sus. ~450 corpus chords.
        """
        assert parse_ly_chord(token)[0] == expected

    @pytest.mark.parametrize('token,expected', [
        ('c1:7.5+.9-', 'C7b9#5'),   # 53 — mirror of :7.9-.5+
        ('c1:7.5+.9+', 'C7#9#5'),   # 45 — mirror of :7.9+.5+
        ('c1:7.5-.9+', 'C7#9b5'),   # 4  — mirror of :7.9+.5-
    ])
    def test_reversed_alteration_order_keeps_both_alterations(self, token, expected):
        """LilyPond alteration order is free; the table only listed one order.

        The reversed spellings prefix-matched the plain `:7.5+` / `:7.5-`
        entry and silently dropped the ninth. 95 corpus chords.
        """
        assert parse_ly_chord(token)[0] == expected

    # Broader silent degradation found in the same corpus survey.
    @pytest.mark.parametrize('token,expected', [
        ('c1:7.13-', 'C7b13'),        # 28 — was C7, lost the b13
        ('c1:maj7.11+', 'Cmaj7#11'),  # 26 — was Cmaj7
        ('c1:1.3.5.9', 'Cadd9'),      # 25 — §3.2 line 97
        ('c1:9.5+', 'C9#5'),          # 39 — was C9
        ('c1:9.5-', 'C9b5'),          # 31 — was C9
        ('c1:5+', 'Caug'),            # 14 — §3.1 line 78, :5+ is aug
        ('c1:m7.11', 'Cm11'),         # 13 — §3.2 line 98
        ('c1:maj7.5-', 'Cmaj7b5'),    # 12 — §3.4 line 129
        ('c1:m7.5+', 'Cm7#5'),        # 6  — §3.4 line 124
    ])
    def test_extensions_are_not_silently_truncated(self, token, expected):
        assert parse_ly_chord(token)[0] == expected

    # Guard the cases that were already correct, so the table reordering
    # this fix requires cannot regress them.
    @pytest.mark.parametrize('token,expected', [
        ('c1', 'C'),
        ('c1:m', 'Cm'),
        ('c1:7', 'C7'),
        ('c1:m7', 'Cm7'),
        ('c1:maj7', 'Cmaj7'),
        ('c1:m7.5-', 'Cm7b5'),
        ('c1:dim7', 'Cdim7'),
        ('c1:dim', 'Cdim'),
        ('c1:aug', 'Caug'),
        ('c1:m7+', 'CmM7'),
        ('c1:6.9', 'C6/9'),
        ('c1:7.9-', 'C7b9'),
        ('c1:7.9-.5+', 'C7b9#5'),
        ('c1:9.11+', 'C9#11'),
        ('c1:sus4', 'Csus4'),
        ('c1:sus2', 'Csus2'),
        ('bf1:maj7', 'Bbmaj7'),
        ('cs1:m7', 'C#m7'),
    ])
    def test_previously_correct_mappings_unchanged(self, token, expected):
        assert parse_ly_chord(token)[0] == expected

    @pytest.mark.parametrize('token,expected', [
        ('c1:m6.9', 'Cm6/9'),      # 18 — §3.2 line 88
        ('c1:1.3.5+', 'Caug'),     # 11
        ('c1:1.3-.5+', 'Cm#5'),    # 6
        ('c1:3-.5.6-', 'Cm'),      # 7
        ('c1:1.3-.7', 'CmM7'),     # 2
    ])
    def test_pitch_set_spellings_keep_the_third(self, token, expected):
        """Explicit pitch-set qualities containing `3-` are MINOR.

        These fell through to a bare major triad — the same wrong-harmony
        class as `:maj`, just rarer. Extensions may be truncated here; the
        third and fifth may not be.
        """
        assert parse_ly_chord(token)[0] == expected

    def test_slash_bass_survives_quality_lookup(self):
        assert parse_ly_chord('c1:m7/g')[0] == 'Cm7/G'
        assert parse_ly_chord('c1:sus7/g')[0] == 'C7sus4/G'

    def test_every_table_entry_round_trips_to_its_own_display(self):
        """Exact-match must win over prefix-match for every entry in the table.

        This is the property the original single-pass scan violated: an entry
        listed after a shorter entry that prefixes it was unreachable.
        """
        for ly_pat, display in QUALITY_TO_DISPLAY:
            got = parse_ly_chord('c1' + ly_pat)
            assert got is not None, f'{ly_pat} failed to parse'
            assert got[0] == 'C' + display, (
                f'{ly_pat} should map to C{display}, got {got[0]} — '
                'an earlier prefix entry shadowed it'
            )
