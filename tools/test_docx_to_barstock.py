"""Tests for the .docx -> BarStock spike converter (tools/docx_to_barstock.py).

These exercise the parsing core against small hand-written fixtures, not the
real corpus -- corpus-scale numbers live in docs/archive.md and
are produced by tools/docx_to_barstock_qa.py.

Each fixture is drawn from a shape that actually occurs in Eric's chord-docx
sources, so the cases double as documentation of the format. This file is
deliberately NOT in ci.yml's backend test list: the converter is a spike, and
nothing in production imports it.
"""
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from docx_alignment_qa import reference_anchors_from_columns  # noqa: E402
from docx_to_barstock import (  # noqa: E402
    align_lyrics,
    audit_filename,
    capo_report,
    classify_barline_content,
    convert_docx_to_barstock,
    docx_text,
    key_interval,
    validate_capo,
    is_chord_token,
    looks_like_chord_line,
    normalize_chord,
    parse_chord_line,
    parse_filename,
    snap_index_to_syllable,
    strip_bar_markup,
    text_width,
    transpose_key,
)
from chart_to_lilypond import parse_chart  # noqa: E402


# ---------------------------------------------------------------------------
# Filename grammar
# ---------------------------------------------------------------------------

class TestParseFilename:
    def test_plain_three_part(self):
        m = parse_filename("Act Naturally - Chords - E")
        assert m.title == "Act Naturally"
        assert m.kind == "chords"
        assert m.sounding_key == "E"
        assert m.shape_key == "E"
        assert m.capo == 0

    def test_title_may_contain_a_dash(self):
        m = parse_filename("Red Cadillac - And A Moustache - Chords - D")
        assert m.title == "Red Cadillac - And A Moustache"
        assert m.sounding_key == "D"

    def test_s_spelling_of_sharp_is_the_apps_own_key_form(self):
        # "Fsm" is MusicForge's API key form (fsm) showing up in a filename.
        assert parse_filename("Flowers on the Wall - Chords - Fsm").sounding_key == "F#m"

    def test_minor_key(self):
        assert parse_filename("Paint It Black - Chords - Em").sounding_key == "Em"

    @pytest.mark.parametrize("name,capo,shape,sounding", [
        # Filename key is the SOUNDING key; the body holds capo shapes.
        ("Photograph - Capo 2 Chords - A", 2, "G", "A"),
        ("Arm's Length Away - Capo 5 Chords - C", 5, "G", "C"),
        ("Into the Mystic - Capo 3 Chords - Eb", 3, "C", "Eb"),
        ("Angel From Montgomery - Chords - E Capo 2", 2, "D", "E"),
    ])
    def test_capo_derives_the_shape_key(self, name, capo, shape, sounding):
        m = parse_filename(name)
        assert (m.capo, m.shape_key, m.sounding_key) == (capo, shape, sounding)

    def test_x_to_y_states_both_keys_explicitly(self):
        m = parse_filename("Cold Cold World - Chords - C to E Capo 4")
        assert m.shape_key == "C" and m.sounding_key == "E"
        assert m.explicit_shape is True

    def test_the_regularized_template_is_self_consistent(self):
        # Eric's 2026-08-07 rename: shape key, sounding key AND fret, so the
        # three check each other. C -> E is 4 semitones, capo 4. Agrees.
        m = parse_filename("Cold Cold World - Chords - C to E Capo 4")
        assert m.capo_source == "stated"
        assert m.capo_issue is None

    def test_a_fret_that_contradicts_the_two_keys_is_reported_not_resolved(self):
        # C -> E is 4 semitones; the name says 3. Every stated value survives.
        m = parse_filename("Nonesuch - Chords - C to E Capo 3")
        assert m.capo_source == "mismatch"
        assert "does not match" in m.capo_issue
        assert (m.shape_key, m.sounding_key, m.capo) == ("C", "E", 3)

    def test_two_keys_of_different_modes_are_reported(self):
        m = parse_filename("Nonesuch - Chords - Am to C Capo 3")
        assert m.capo_source == "mismatch"
        assert "different modes" in m.capo_issue

    def test_two_keys_with_no_fret_are_reported(self):
        m = parse_filename("Nonesuch - Chords - C to E")
        assert m.capo_source == "mismatch"
        assert "no fret" in m.capo_issue

    def test_minor_keys_validate_on_the_same_interval(self):
        m = parse_filename("Nonesuch - Chords - Am to Bm Capo 2")
        assert m.capo_source == "stated" and m.capo_issue is None

    def test_old_style_capo_names_are_marked_derived(self):
        # One key and a fret: the shape is computed, and there is nothing to
        # check it against. This is what the rename was meant to retire.
        m = parse_filename("Photograph - Capo 2 Chords - A")
        assert m.capo_source == "derived" and m.capo_issue is None

    def test_a_plain_chart_carries_no_capo_classification(self):
        assert parse_filename("Act Naturally - Chords - E").capo_source == "none"

    def test_no_capo_variant_is_not_a_capo(self):
        m = parse_filename("Arm's Length Away - No Capo Chords - C")
        assert m.capo == 0 and m.shape_key == "C"

    def test_two_keys_are_reported_not_merged(self):
        m = parse_filename("I Never Cared for You - Chords - Am-Cm")
        assert m.sounding_key == "Am" and m.modulates_to == "Cm"

    def test_bass_and_lyrics_kinds(self):
        assert parse_filename("Arm's Length Away - Bass - C").kind == "bass"
        assert parse_filename("Waiting For The End Of The World - Lyrics").kind == "lyrics"

    def test_chords_only_is_a_bass_kind_synonym(self):
        # Eric renamed "Arm's Length Away - Bass - C" to "... - Chords Only -
        # C" (chord-docx commit 6ac8d08); it must still resolve to the
        # chords-without-lyrics exemption class, not fall through to
        # "treat whole basename as title".
        m = parse_filename("Arm's Length Away - Chords Only - C")
        assert m.title == "Arm's Length Away"
        assert m.kind == "bass"
        assert m.sounding_key == "C"

    def test_chords_only_is_case_and_capo_insensitive(self):
        assert parse_filename("X - chords only - E").kind == "bass"
        m = parse_filename("X - Capo 2 Chords Only - D")
        assert m.kind == "bass" and m.capo == 2

    def test_missing_key_field(self):
        m = parse_filename("Forbidden Wine - Chords")
        assert m.title == "Forbidden Wine" and m.sounding_key is None

    def test_bare_title_with_no_kind_or_key(self):
        m = parse_filename("A Song for You")
        assert m.title == "A Song for You" and m.sounding_key is None


class TestTransposeKey:
    @pytest.mark.parametrize("key,semis,want", [
        ("A", -2, "G"), ("C", -5, "G"), ("Eb", -3, "C"),
        ("E", -2, "D"), ("Am", -2, "Gm"), ("G", 5, "C"),
    ])
    def test_transpose(self, key, semis, want):
        assert transpose_key(key, semis) == want

    def test_minor_quality_is_preserved(self):
        assert transpose_key("Am", -2) == "Gm"

    def test_unparseable_key(self):
        assert transpose_key("H", 1) is None


# ---------------------------------------------------------------------------
# Position model
# ---------------------------------------------------------------------------

class TestTextWidth:
    def test_proportional_not_monospace(self):
        # The whole reason character columns are not used: in Arial an "l" is
        # 222 units and a "W" is 944, so equal character counts are not equal
        # widths. A monospace model would call these two strings the same.
        assert text_width("llll") != text_width("WWWW")

    def test_space_is_narrower_than_a_letter(self):
        assert text_width(" ") < text_width("a")

    def test_width_is_additive(self):
        assert text_width("ab") == text_width("a") + text_width("b")

    def test_text_width_is_bold(self):
        # The corpus is set in Arial Bold (#297); the converter's own
        # text_width must measure in bold, not regular -- 'l' is 222 regular,
        # 278 bold. This is the drift mechanism issue #4 removes.
        assert text_width("l") == 278


# ---------------------------------------------------------------------------
# Chord tokens
# ---------------------------------------------------------------------------

class TestChordTokens:
    @pytest.mark.parametrize("tok", [
        "E", "B7", "F#7", "Bb", "Am", "Cmaj7", "Asus4", "C/G", "F#m7b5",
        "Csus2", "G6", "Am7", "N.C.",
    ])
    def test_recognized(self, tok):
        assert is_chord_token(tok)

    @pytest.mark.parametrize("tok", ["gonna", "the", "open", "I'll", ""])
    def test_rejected(self, tok):
        assert not is_chord_token(tok)

    def test_barstock_beat_vocabulary_is_legal_cell_content(self):
        # "/" and "%" are BarStock's own marks, not chords. Treating them as
        # unknown dropped 70 beat divisions from the corpus.
        assert is_chord_token("/") and normalize_chord("/") == "/"
        assert is_chord_token("%") and normalize_chord("%") == "%"

    def test_annotation_only_token_is_legal_but_emits_nothing(self):
        assert is_chord_token("(stop)")
        assert normalize_chord("(stop)") == ""

    def test_stop_becomes_a_barstock_stop_prefix(self):
        assert normalize_chord("E(stop)") == "^E"

    def test_no_chord_becomes_a_dash(self):
        assert normalize_chord("N.C.") == "-"

    def test_delta_is_major_seventh(self):
        assert normalize_chord("C∆7") == "Cmaj7"

    def test_looks_like_chord_line_needs_a_real_symbol(self):
        assert looks_like_chord_line("A7 E")
        assert not looks_like_chord_line("(stop)")   # annotation alone
        assert not looks_like_chord_line("/ /")      # beat marks alone
        assert not looks_like_chord_line("left the gate wide open")


# ---------------------------------------------------------------------------
# Chord lines
# ---------------------------------------------------------------------------

class TestParseChordLine:
    def test_simple_bars(self):
        cl = parse_chord_line("| E | E | A | A |")
        assert cl.bars == ["E", "E", "A", "A"]

    def test_missing_opening_barline_still_yields_bar_one(self):
        # "E   | E   | A   | A |" -- the first bar has no opening pipe.
        cl = parse_chord_line("E     | E     | A    | A  |")
        assert cl.bars == ["E", "E", "A", "A"]

    def test_double_barlines_collapse(self):
        cl = parse_chord_line("|| B7 | B7 | E | E ||")
        assert cl.bars == ["B7", "B7", "E", "E"]

    def test_two_chords_in_one_bar(self):
        assert parse_chord_line("| A | A D | A |").bars == ["A", "A D", "A"]

    def test_label_prefix_is_lifted_off(self):
        cl = parse_chord_line("Solo: || B7 | B7 | E | E")
        assert cl.label == "Solo"
        assert cl.bars == ["B7", "B7", "E", "E"]

    def test_arrangement_word_before_the_first_bar_is_dropped_with_a_warning(self):
        cl = parse_chord_line("pedal steel || A | A D | A | A |")
        assert cl.bars == ["A", "A D", "A", "A"]
        assert any("dropped non-chord text" in w for w in cl.warnings)

    def test_beat_divider_splits_chords_inside_a_bar(self):
        cl = parse_chord_line("| A ⋮ A | A ⋮ A |")
        assert cl.bars == ["A A", "A A"]

    def test_rhythm_glyphs_are_stripped_not_emitted(self):
        cl = parse_chord_line("\U0001D15F \U0001D15F || B7 | B7 | E | E ||")
        assert cl.bars == ["B7", "B7", "E", "E"]

    def test_repeat_colons_are_scrubbed(self):
        cl = parse_chord_line("||: C | F | C | G :||")
        assert cl.bars == ["C", "F", "C", "G"]

    def test_inline_meter_change_is_warned_and_removed(self):
        cl = parse_chord_line("|| 3/4 D | 5/4 G | 3/4 D |")
        assert cl.bars == ["D", "G", "D"]
        assert any("inline meter" in w for w in cl.warnings)

    def test_barless_chord_line_is_flagged(self):
        cl = parse_chord_line("A7                        E")
        assert cl.barless is True
        assert any("bar-less" in w for w in cl.warnings)

    def test_lyrics_are_not_a_chord_line(self):
        assert parse_chord_line("Somebody left the gate wide open") is None

    def test_first_chord_in_a_bar_anchors_on_its_glyph_not_the_barline(self):
        # Eric, #304: "The lyrics are aligned with the chord symbols, not the
        # bar lines. The bar lines can fall anywhere between chord symbols."
        # Anchoring the first chord of each cell on the opening pipe biases
        # every barred chord left by the width of "| ".
        cl = parse_chord_line("| C | F |")
        assert [x for x, _c in cl.columns] == [
            text_width("| "),        # the 'C' glyph, not the pipe at 0
            text_width("| C | "),    # the 'F' glyph, not the pipe at 4
        ]

    def test_extra_space_after_the_barline_moves_the_anchor_right(self):
        # The gap between a bar line and its chord is real horizontal
        # position, not padding to be normalized away: bar lines "can fall
        # anywhere between chord symbols".
        cl = parse_chord_line("|     C |")
        assert [x for x, _c in cl.columns] == [text_width("|     ")]


class TestClassifyBarlineContent:
    def test_rhythm_glyph_line(self):
        assert classify_barline_content(
            " \U0001D15F  \U0001D13D | \U0001D13D  \U0001D15F |") == "rhythm"

    def test_arrangement_ruler(self):
        assert classify_barline_content(
            "||---------------steel--------------------||") == "ruler"

    def test_roman_numeral_chart(self):
        assert classify_barline_content("| I | I | I7 | IV |") == "numeral"

    def test_lyric_carrying_repeat_markers(self):
        assert classify_barline_content("||: Panama Red, Panama Red, ") == "lyric"


class TestStripBarMarkup:
    def test_removes_bars_and_repeat_colons(self):
        assert strip_bar_markup("||: Panama Red, Panama Red :||") == "Panama Red, Panama Red"


# ---------------------------------------------------------------------------
# Caret alignment
# ---------------------------------------------------------------------------

class TestAlignLyrics:
    def test_align_lyrics_returns_picks(self):
        lyric = "Blue days all of them gone"
        columns = [(0, "C"), (text_width("Blue days all "), "F")]
        text, aligned, picks = align_lyrics(lyric, columns)
        assert aligned
        assert len(picks) == text.count("^")
        # Reconstruct: inserting ^ at each pick (right-to-left) yields the output.
        rebuilt = lyric
        for p in sorted(picks, reverse=True):
            rebuilt = rebuilt[:p] + "^" + rebuilt[p:]
        assert rebuilt.strip() == text

    def test_places_a_caret_per_chord_in_order(self):
        chords = parse_chord_line("| E     | A     |")
        text, ok, picks = align_lyrics("aaaaaaaaaa bbbbbbbbbb", chords.columns)
        assert ok
        assert text.count("^") == len(chords.columns)
        assert picks == sorted(picks)
        # The 'E' glyph sits two characters into "| E", so raw geometry lands
        # it over the second 'a'; snapping walks it back to the onset of the
        # (single) syllable of "aaaaaaaaaa".
        assert picks[0] == 0

    def test_chords_past_the_end_of_the_lyric_are_simply_unused(self):
        # A four-bar chord line over a short lyric: bars 3 and 4 have no words.
        chords = parse_chord_line("| E | E | A | A |")
        text, ok, _picks = align_lyrics("one two", chords.columns)
        assert ok
        assert text.count("^") < 4

    def test_no_carets_when_there_are_no_words(self):
        chords = parse_chord_line("| E | A |")
        assert align_lyrics("   ", chords.columns) == ("", False, [])

    def test_no_carets_without_chords(self):
        assert align_lyrics("some words", []) == ("some words", False, [])

    def test_caret_count_never_exceeds_chord_count(self):
        chords = parse_chord_line("| E | A |")
        text, _ok, _picks = align_lyrics("a b c d e f g h i j k", chords.columns)
        assert text.count("^") <= len(chords.columns)

    def test_a_mid_word_chord_snaps_back_to_the_syllable_onset(self):
        # Eric, #304: "Can we put the chords on syllable boundaries? That
        # makes more sense than random letters."  trav-el-ing, so a column
        # inside the 'l' belongs to the "el" syllable, not to the 'l'.
        lyric = "I'm a traveling man"
        x = text_width("I'm a trave") + 1        # inside 'l' of traveling
        text, aligned, picks = align_lyrics(lyric, [(x, "D")])
        assert aligned
        assert picks == [len("I'm a trav")]
        assert text == "I'm a trav^eling man"

    def test_a_chord_just_inside_a_short_word_snaps_to_the_word_start(self):
        # The dominant corpus shape: a one-character overhang into a
        # monosyllable ("ru^n"), which has exactly one onset -- its start.
        lyric = "and run home"
        x = text_width("and r") + 1              # inside the 'u' of "run"
        text, aligned, picks = align_lyrics(lyric, [(x, "C")])
        assert aligned
        assert picks == [4]
        assert text == "and ^run home"

    def test_exact_boundary_belongs_to_the_character_on_the_left(self):
        # Ties are common (chord columns are bar anchors, so a chord line
        # opening with spaces lands exactly on a lyric character boundary) and
        # the convention must match the reference model in docx_alignment_qa.
        lyric = "I'm a traveling man"
        x = text_width("I'm a trave")            # boundary 'e' | 'l'
        _text, _aligned, picks = align_lyrics(lyric, [(x, "D")])
        assert picks == [len("I'm a trav")]

    def test_chord_over_space_snaps_to_next_char(self):
        lyric = "go on"
        x = text_width("go") + 100               # inside the space
        text, aligned, picks = align_lyrics(lyric, [(x, "C")])
        assert aligned
        assert picks == [3]                      # the 'o' of "on"
        assert text == "go ^on"

    def test_colliding_chords_force_place_instead_of_truncating(self):
        lyric = "oh"
        cols = [(0, "C"), (10, "F")]             # both land on 'o'
        text, aligned, picks = align_lyrics(lyric, cols)
        assert aligned
        assert picks == [0, 1]                   # F forced to the next char
        assert text == "^o^h"

    def test_trailing_chord_still_unplaced(self):
        lyric = "end"
        far = text_width("end") + 5000
        text, aligned, picks = align_lyrics(lyric, [(0, "C"), (far, "G")])
        assert aligned
        assert picks == [0]
        assert text == "^end"

    def test_chord_exactly_on_the_lyrics_right_edge_lands_on_the_last_word(self):
        # The right edge is a boundary like any other, so it belongs to the
        # character on its left -- the chord is over the last character, not
        # past the end. Snapping then walks it to that word's onset: "end" is
        # one syllable, so the chord sits on the word rather than on its 'd'.
        # A chord genuinely PAST the edge is a different case Eric described
        # on #304 (a trailing chord with no words) and is not yet modelled.
        lyric = "end"
        text, aligned, picks = align_lyrics(lyric, [(text_width("end"), "C")])
        assert aligned
        assert picks == [0]
        assert text == "^end"

    def test_picks_are_the_reference_anchors_snapped_to_syllable_onsets(self):
        """The converter and docx_alignment_qa's reference share one rule.

        `char_at` is a deliberate re-implementation of the reference model's
        anchoring rule (character spans, boundary to the LEFT, whitespace skip,
        past-the-end exclusion). Nothing but this test couples them, and a
        silent drift on either side would show up only as a degraded agreement
        percentage with no failing test to explain it.

        The converter then applies one transform the reference deliberately
        does NOT model: snapping each anchor back to the onset of the syllable
        it falls inside (#304). Stating the relationship as "reference, then
        snap" keeps the geometry coupled while naming the divergence exactly --
        and keeps the reference on raw geometry, which is what lets the metric
        see snapping go wrong.

        Collision cases are excluded from the equality: force-placing is the
        converter's own rule and the reference cannot express it (it emits
        repeated indices). The documented relationship for those --
        picks == monotonized(reference) -- is asserted separately below.
        """
        cases = [
            # (lyric, columns, what the case probes)
            ("I'm a traveling man", [text_width("I'm a trave") + 1], "mid-word"),
            ("I'm a traveling man", [text_width("I'm a trave")], "boundary tie"),
            ("go on", [text_width("go") + 100], "column over a space"),
            ("   hi   ", [text_width(" "), text_width("   hi ")],
             "leading indent + column over the trailing spaces"),
            ("end", [text_width("end")], "column exactly on the right edge"),
            ("end", [text_width("end") + 5000], "column past the end"),
            ("Blue days all of them gone",
             [0, text_width("Blue d"), text_width("Blue days all "),
              text_width("Blue days all of them go")],
             "several chords across one line"),
        ]
        for lyric, cols, probe in cases:
            columns = [(x, "C") for x in cols]
            _text, _aligned, picks = align_lyrics(lyric, columns)
            expected = [snap_index_to_syllable(lyric, i)
                        for i in reference_anchors_from_columns(columns, lyric)]
            assert picks == expected, f"{probe}: {picks} != snapped reference {expected}"

    def test_collisions_are_the_reference_anchors_monotonized(self):
        # The one documented divergence from the reference, pinned as a rule
        # rather than a number: force-placing is exactly "take the reference
        # anchors and push each repeat to the next legal character".
        lyric = "Oh well"
        columns = [(0, "C"), (10, "F"), (20, "G"), (30, "D")]
        _text, _aligned, picks = align_lyrics(lyric, columns)
        reference = reference_anchors_from_columns(columns, lyric)
        assert reference == [0, 0, 0, 0]        # all four over the same "O"

        monotonized = []
        for i in reference:
            if monotonized and i <= monotonized[-1]:
                i = monotonized[-1] + 1
                while i < len(lyric) and lyric[i].isspace():
                    i += 1
                if i >= len(lyric):
                    break
            monotonized.append(i)
        assert picks == monotonized
        # ...and the accumulating cost the docstring states: the fourth chord
        # of a pileup lands three characters right of its true anchor.
        assert picks == [0, 1, 3, 4]

    def test_leading_and_trailing_whitespace_never_carries_a_caret(self):
        # Indented lyric line, and a chord over the trailing run of spaces:
        # the first is skipped forward onto a character, the second has no
        # character left to own it and is simply unplaced.
        lyric = "   hi   "
        over_indent = text_width(" ")
        over_tail = text_width("   hi ")
        text, aligned, picks = align_lyrics(
            lyric, [(over_indent, "C"), (over_tail, "G")])
        assert aligned
        assert picks == [3]
        assert text == "^hi"


class TestBeatMarkerIsNeverASplitPoint:
    """A caret immediately before ". " would read as a #234 beat offset.

    "^. words" is the beat-offset marker on every reader
    (frontend/src/lib/chordLyricAlign.ts's DOT_PATTERN, and iOS), so a caret
    placed just before a dot-run-plus-space silently converts a chord anchor
    into a timing instruction and swallows the dots. 10 occurrences corpus-wide
    before this guard. It is the second documented divergence from the
    reference model (collision force-place is the first) -- an addressability
    constraint of BarStock, which the reference deliberately does not model.
    """

    def test_a_column_over_a_marker_dot_advances_to_the_next_word(self):
        lyric = "hold ... on now"
        # A column landing on the first dot.
        text, aligned, picks = align_lyrics(
            lyric, [(text_width("hold ") + 1, "C")])
        assert aligned
        assert lyric[picks[0]] == "o"          # the "on", not the dot
        assert picks == [9]
        assert "^. " not in text
        assert text == "hold ... ^on now"

    def test_trailing_lyric_dots_are_punctuation_and_stay_addressable(self):
        # "day ...^" with no word after the dots is punctuation, not markup
        # (confirmed intent, 2026-07-12) -- so a caret before it is legal and
        # the dots must not be skipped past the end of the line.
        # The column is placed ON the first dot: a dot run at end-of-line is
        # addressable, so the caret stays there rather than walking off the
        # end. Snapping does not disturb it -- a dot is not a word character,
        # so there is no syllable to walk back to.
        lyric = "every day..."
        text, aligned, picks = align_lyrics(
            lyric, [(text_width("every day") + 1, "C")])
        assert aligned
        assert picks == [9]                    # the first "."
        assert text == "every day^..."

    def test_a_forced_collision_also_skips_a_marker(self):
        # Force-place walks forward one character at a time; that walk must
        # honour the same rule as the initial pick, or a collision lands the
        # caret exactly where char_at refused to put it. Three chords packed
        # over "oh." walks 0 -> 1 -> the "." (illegal) -> the "m" of "me".
        lyric = "oh. me"
        text, aligned, picks = align_lyrics(
            lyric, [(0, "C"), (1, "F"), (2, "G")])
        assert aligned
        assert picks == [0, 1, 4]              # o, h, m -- never the "."
        assert "^. " not in text
        assert text == "^o^h. ^me"


class TestAlignmentTraceContract:
    """The producer side of the trace contract.

    `convert_docx_to_barstock` emits `stats["alignmentTrace"]`; both
    tools/docx_alignment_qa.py and tools/docx_to_barstock_qa.py read it with
    `.get(key, "")`/`.get("picks") or []`, so renaming or dropping a key does
    not raise -- it silently scores every chord against an empty reference and
    the agreement metric quietly reads 0 with the whole suite green. This test
    is the only thing that fails in that case, so it runs the REAL converter
    over a REAL .docx and then scores it end to end.
    """

    LINES = [
        ["Act Naturally"],
        ["Vonie Morrison"],
        [""],
        ["| C            | G            |", "<br>",
         "Somebody left the gate wide open"],
        ["| C            | G            |", "<br>",
         "Somebody let the old grey mare run free"],
    ]

    def _convert(self, tmp_path):
        p = tmp_path / "Act Naturally - Chords - C.docx"
        _make_docx(p, self.LINES)
        return convert_docx_to_barstock(str(p))

    def test_entries_carry_lyric_chordline_picks_with_the_right_types(self, tmp_path):
        trace = self._convert(tmp_path).stats["alignmentTrace"]
        assert trace, "no chord+lyric pairs traced -- fixture no longer exercises it"
        for entry in trace:
            assert set(entry) == {"lyric", "chordLine", "picks"}, entry
            assert isinstance(entry["lyric"], str) and entry["lyric"].strip()
            assert isinstance(entry["chordLine"], str) and entry["chordLine"].strip()
            assert isinstance(entry["picks"], list)
            assert all(isinstance(p, int) for p in entry["picks"])

    def test_the_scorer_actually_scores_it(self, tmp_path):
        # The end the contract exists for. `total > 0` alone is NOT enough to
        # catch a rename: `score()` takes max(len(picks), len(expected)), so
        # dropping either side still leaves a positive total.
        #
        # `exact > 0` is what has teeth. Renaming "picks" empties the converter
        # side, renaming "chordLine" or "lyric" empties the reference side, and
        # either way NOTHING can match, so `exact` goes to zero.
        #
        # It used to assert exact == total, because the converter conformed to
        # the reference perfectly. That no longer holds by design: the
        # converter snaps anchors to syllable onsets (#304) and the reference
        # deliberately stays on raw geometry, so a partial match is the healthy
        # state and equality would be the suspicious one.
        from docx_alignment_qa import score_conversion

        totals = score_conversion(self._convert(tmp_path))
        assert totals["total"] > 0
        assert totals["exact"] > 0

    def test_the_dead_columns_payload_is_not_carried(self, tmp_path):
        # `columns` was the bulk of the trace's size and no consumer read it --
        # docx_alignment_qa re-derives columns from `chordLine` via
        # `bold_columns`, precisely so the trace need not carry them.
        trace = self._convert(tmp_path).stats["alignmentTrace"]
        assert all("columns" not in entry for entry in trace)


# ---------------------------------------------------------------------------
# .docx extraction
# ---------------------------------------------------------------------------

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _make_docx(path, paragraphs):
    """Build a minimal .docx whose body holds `paragraphs` (lists of parts).

    A part is either a string (text run), "\\n" style {"br": True}, or
    {"tab": True}.
    """
    body = []
    for parts in paragraphs:
        runs = []
        for part in parts:
            if part == "<br>":
                runs.append("<w:r><w:br/></w:r>")
            elif part == "<tab>":
                runs.append("<w:r><w:tab/></w:r>")
            else:
                runs.append(f'<w:r><w:t xml:space="preserve">{part}</w:t></w:r>')
        body.append("<w:p>" + "".join(runs) + "</w:p>")
    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W}"><w:body>' + "".join(body) + "</w:body></w:document>"
    )
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("word/document.xml", xml)


class TestDocxText:
    def test_paragraphs_become_lines(self, tmp_path):
        p = tmp_path / "x.docx"
        _make_docx(p, [["Act Naturally"], ["Vonie Morrison"]])
        assert docx_text(p).split("\n") == ["Act Naturally", "Vonie Morrison"]

    def test_runs_within_a_paragraph_are_joined(self, tmp_path):
        p = tmp_path / "x.docx"
        _make_docx(p, [["| B7 ", "| E |"]])
        assert docx_text(p) == "| B7 | E |"

    def test_br_splits_a_paragraph_into_two_lines(self, tmp_path):
        # Real sources put a chord line and its lyric in one paragraph
        # separated by <w:br/>; missing this merges them into one line.
        p = tmp_path / "x.docx"
        _make_docx(p, [["| E | A |", "<br>", "some words"]])
        assert docx_text(p).split("\n") == ["| E | A |", "some words"]

    def test_tabs_expand_to_fixed_stops(self, tmp_path):
        p = tmp_path / "x.docx"
        _make_docx(p, [["G", "<tab>", "A"]])
        assert docx_text(p) == "G" + " " * 7 + "A"


# ---------------------------------------------------------------------------
# End to end
# ---------------------------------------------------------------------------

SAMPLE = """Act Naturally
Vonie Morrison/Johnny Russell
\U0001D15F = 120

E                     | A                        | E           | E  |
Somebody left the gate wide open

Solo: || A | A | E | B7 ||
"""


class TestConvert:
    def _convert(self, name=" Act Naturally - Chords - E.docx", text=SAMPLE):
        return convert_docx_to_barstock(name.strip(), source_text=text)

    def test_headers(self):
        chart = parse_chart(self._convert().chart)
        assert chart["title"] == "Act Naturally"
        assert chart["author"] == "Vonie Morrison/Johnny Russell"
        assert chart["key"] == "E"
        assert chart["tempo"] == 120
        assert chart["timeSignature"] == "4/4"

    def test_output_parses_and_carries_bars_and_lyrics(self):
        chart = parse_chart(self._convert().chart)
        kinds = [ln["type"] for s in chart["sections"] for ln in s["lines"]]
        assert "bars" in kinds and "lyrics" in kinds

    def test_explicit_label_becomes_a_named_section(self):
        chart = parse_chart(self._convert().chart)
        assert "Solo" in [s["name"] for s in chart["sections"]]

    def test_unlabelled_stanzas_get_structural_numeric_sections(self):
        # song-formats.md: a numeric-only section name renders no visible label.
        chart = parse_chart(self._convert().chart)
        assert any(s["name"].isdigit() for s in chart["sections"])

    def test_no_emitted_lyric_line_contains_a_barline(self):
        # parse_chart treats ANY line containing "|" as bars, so a lyric that
        # kept its repeat markers would come back as chord cells.
        chart = parse_chart(self._convert(text="Song\nWriter\n\n||: la la la :||\n").chart)
        for s in chart["sections"]:
            for ln in s["lines"]:
                if ln["type"] == "lyrics":
                    assert "|" not in ln["content"]

    def test_a_capo_chart_is_filed_under_the_sounding_key(self):
        # docs/capo-chart-design.md decision 1: the header is the key the band
        # calls the song by; the written shapes are left exactly as authored.
        conv = convert_docx_to_barstock(
            "Photograph - Capo 2 Chords - A.docx",
            source_text="Photograph\nJim Cuddy\n\n| G | G | D | D |\nwords here\n",
        )
        chart = parse_chart(conv.chart)
        assert chart["key"] == "A"
        assert "G" in str(chart["sections"])          # shapes untouched
        assert any(w.startswith("capo 2") for w in conv.warnings)

    def test_capo_key_shape_restores_the_spike_behaviour(self):
        conv = convert_docx_to_barstock(
            "Photograph - Capo 2 Chords - A.docx",
            source_text="Photograph\nJim Cuddy\n\n| G | G |\nwords here\n",
            capo_key="shape",
        )
        assert parse_chart(conv.chart)["key"] == "G"

    def test_a_non_capo_chart_is_unaffected_by_the_capo_key_choice(self):
        text = "Act Naturally\nSomebody\n\n| E | A |\nwords\n"
        name = "Act Naturally - Chords - E.docx"
        for mode in ("sounding", "shape"):
            assert parse_chart(
                convert_docx_to_barstock(name, source_text=text, capo_key=mode).chart
            )["key"] == "E"

    def test_the_capo_facts_survive_as_a_structured_comment(self):
        # BarStock has one Key header and no capo vocabulary, so this line is
        # the only place both keys and the fret survive together. It is a
        # comment, so it must never reach the parsed chart.
        conv = convert_docx_to_barstock(
            "Cold Cold World - Chords - C to E Capo 4.docx",
            source_text="Cold Cold World\nSomebody\n\n| C | F |\nwords\n",
        )
        assert ("# capo: fret=4 shape-key=C sounding-key=E source=stated"
                in conv.chart)
        assert "capo" not in str(parse_chart(conv.chart)["sections"]).lower()

    def test_a_capo_mismatch_is_warned_into_the_chart(self):
        conv = convert_docx_to_barstock(
            "Nonesuch - Chords - C to E Capo 3.docx",
            source_text="Nonesuch\nSomebody\n\n| C | F |\nwords\n",
        )
        assert any(w.startswith("capo mismatch") for w in conv.warnings)
        assert "source=mismatch" in conv.chart
        # Nothing was resolved: the stated sounding key still heads the chart.
        assert parse_chart(conv.chart)["key"] == "E"

    def test_an_unknown_capo_key_mode_is_rejected(self):
        with pytest.raises(ValueError):
            convert_docx_to_barstock(
                "x - Chords - E.docx", source_text="x\n\n| E |\n", capo_key="both")

    def test_title_mismatch_between_filename_and_body_is_reported(self):
        conv = convert_docx_to_barstock(
            "A Song for You.docx",
            source_text="Whiskey in My Whiskey\nSomebody\n\n| C | G |\nwords\n",
        )
        assert any("title mismatch" in w for w in conv.warnings)

    def test_a_parenthetical_in_the_body_title_is_not_a_mismatch(self):
        conv = convert_docx_to_barstock(
            "Angel From Montgomery - Chords - E Capo 2.docx",
            source_text="Angel From Montgomery (Capo 2)\nJohn Prine\n\n| D | G |\nwords\n",
        )
        assert not any("title mismatch" in w for w in conv.warnings)

    def test_warnings_are_emitted_into_the_chart_as_comments(self):
        conv = convert_docx_to_barstock(
            "Photograph - Capo 2 Chords - A.docx",
            source_text="Photograph\nJim Cuddy\n\n| G | G |\nwords\n",
        )
        assert "# WARNING: capo 2" in conv.chart
        # ...and comments must not survive into the parsed chart.
        assert "WARNING" not in str(parse_chart(conv.chart)["sections"])


class TestKeyInterval:
    @pytest.mark.parametrize("low,high,want", [
        ("C", "E", 4),
        ("C", "Eb", 3),
        ("Am", "Bm", 2),
        ("E", "C", 8),          # wraps, never negative
        ("G", "G", 0),
        ("H", "C", None),       # not a key
        (None, "C", None),
    ])
    def test_interval(self, low, high, want):
        assert key_interval(low, high) == want


class TestValidateCapo:
    def test_agreement_returns_none(self):
        assert validate_capo("C", "E", 4) is None

    def test_fret_disagreeing_with_the_interval(self):
        assert "does not match" in validate_capo("C", "E", 3)

    def test_mode_disagreement_beats_the_interval_check(self):
        # A -> C is 3 semitones, so the fret is "right" -- but a minor shape
        # under a major sounding key is a data error either way.
        assert "different modes" in validate_capo("Am", "C", 3)

    def test_missing_fret(self):
        assert "no fret" in validate_capo("C", "E", 0)

    def test_a_fret_above_an_octave_wraps(self):
        assert validate_capo("C", "E", 16) is None

    def test_nothing_to_check_without_two_keys(self):
        assert validate_capo(None, "E", 4) is None
        assert validate_capo("C", None, 4) is None


class TestAuditFilename:
    @pytest.mark.parametrize("name,verdict", [
        ("Cold Cold World - Chords - C to E Capo 4", "regularized"),
        ("Nonesuch - Chords - C to E Capo 3", "mismatch"),
        ("Photograph - Capo 2 Chords - A", "old-style"),
        ("Act Naturally - Chords - E", "not-capo"),
        ("Arm's Length Away - No Capo Chords - C", "not-capo"),
        ("A Song for You", "unparsed"),
    ])
    def test_verdicts(self, name, verdict):
        assert audit_filename(name)["verdict"] == verdict

    def test_a_capo_chart_is_held_out_of_ingest(self):
        # docs/capo-chart-design.md decision 3: nothing renders "Capo 4" today.
        assert audit_filename("Cold Cold World - Chords - C to E Capo 4")["hold"]
        assert not audit_filename("Act Naturally - Chords - E")["hold"]

    def test_the_issue_travels_with_the_row(self):
        row = audit_filename("Nonesuch - Chords - C to E Capo 3")
        assert row["fret"] == 3 and row["shape_key"] == "C"
        assert "does not match" in row["issue"]

    def test_report_groups_and_counts(self):
        rows, counts = capo_report([
            "/x/Act Naturally - Chords - E.docx",
            "/x/Cold Cold World - Chords - C to E Capo 4.docx",
            "/x/Nonesuch - Chords - C to E Capo 3.docx",
        ])
        assert counts == {"regularized": 1, "mismatch": 1, "old-style": 0,
                          "not-capo": 1, "unparsed": 0}
        # Grouped worst-first: regularized, then mismatch, then the rest.
        assert [r["verdict"] for r in rows][:2] == ["regularized", "mismatch"]
        assert rows[0]["file"] == "Cold Cold World - Chords - C to E Capo 4"
