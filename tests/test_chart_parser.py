"""Tests for parse_chart (chart_to_lilypond.py) and chart_to_html utilities."""

import re
from html import unescape

import pytest
from chart_to_lilypond import parse_chart
from chart_to_html import (
    apply_inheritance,
    chart_to_html,
    pretty_chord_html,
    render_bars_line,
    render_chord_lyric_pair,
    render_section_lines,
)


# ---------------------------------------------------------------------------
# parse_chart — header parsing
# ---------------------------------------------------------------------------

class TestParseChartHeaders:
    def test_title(self):
        result = parse_chart("Title: Morning Coffee Blues")
        assert result['title'] == 'Morning Coffee Blues'

    def test_author(self):
        result = parse_chart("Author: Nico")
        assert result['author'] == 'Nico'

    def test_key(self):
        result = parse_chart("Key: Bb")
        assert result['key'] == 'Bb'

    def test_tempo_parsed_as_int(self):
        result = parse_chart("Tempo: 120")
        assert result['tempo'] == 120

    def test_tempo_invalid_stays_none(self):
        result = parse_chart("Tempo: allegro")
        assert result['tempo'] is None

    def test_time_signature(self):
        result = parse_chart("Time: 3/4")
        assert result['timeSignature'] == '3/4'

    def test_defaults_when_empty(self):
        result = parse_chart("")
        assert result['title'] == ''
        assert result['author'] == ''
        assert result['key'] == 'C'
        assert result['tempo'] is None
        assert result['timeSignature'] == '4/4'
        assert result['sections'] == []

    def test_headers_case_insensitive(self):
        result = parse_chart("TITLE: Uppercase\nKEY: F#")
        assert result['title'] == 'Uppercase'
        assert result['key'] == 'F#'

    def test_all_headers_together(self):
        chart = "Title: My Song\nAuthor: Me\nKey: Am\nTempo: 90\nTime: 6/8"
        result = parse_chart(chart)
        assert result['title'] == 'My Song'
        assert result['author'] == 'Me'
        assert result['key'] == 'Am'
        assert result['tempo'] == 90
        assert result['timeSignature'] == '6/8'


# ---------------------------------------------------------------------------
# parse_chart — bars
# ---------------------------------------------------------------------------

class TestParseChartBars:
    def test_single_bar_line(self):
        result = parse_chart("| C | Am | F | G |")
        lines = result['sections'][0]['lines']
        assert len(lines) == 1
        assert lines[0]['type'] == 'bars'
        assert lines[0]['chords'] == ['C', 'Am', 'F', 'G']

    def test_bar_line_preserves_complex_chords(self):
        result = parse_chart("| Bb7 | Eb7/Db | F#m7b5 | % |")
        chords = result['sections'][0]['lines'][0]['chords']
        assert chords == ['Bb7', 'Eb7/Db', 'F#m7b5', '%']

    def test_multiple_bar_lines(self):
        chart = "| C | Am |\n| F | G |"
        result = parse_chart(chart)
        lines = result['sections'][0]['lines']
        assert len(lines) == 2
        assert all(l['type'] == 'bars' for l in lines)


# ---------------------------------------------------------------------------
# parse_chart — lyrics
# ---------------------------------------------------------------------------

class TestParseChartLyrics:
    def test_plain_text_is_lyrics(self):
        chart = "[Verse]\n| C | G |\nHello world"
        result = parse_chart(chart)
        lines = result['sections'][0]['lines']
        assert lines[1]['type'] == 'lyrics'
        assert lines[1]['content'] == 'Hello world'


# ---------------------------------------------------------------------------
# parse_chart — semicolon break
# ---------------------------------------------------------------------------

class TestParseChartBreak:
    def test_semicolon_produces_break(self):
        chart = "[A]\n| C | G |\n;\n| Am | F |"
        result = parse_chart(chart)
        lines = result['sections'][0]['lines']
        assert lines[1]['type'] == 'break'
        assert lines[1]['content'] == ';'

    def test_semicolon_with_other_text_is_not_break(self):
        """A line that has ';' plus other text should NOT be treated as a break."""
        chart = "[A]\n; not a break"
        result = parse_chart(chart)
        # '; not a break' is not exactly ';', so it should be lyrics
        lines = result['sections'][0]['lines']
        assert lines[0]['type'] == 'lyrics'


# ---------------------------------------------------------------------------
# parse_chart — comments
# ---------------------------------------------------------------------------

class TestParseChartComments:
    def test_comment_lines_skipped(self):
        chart = "Title: Test\n# this is a comment\n| C | G |"
        result = parse_chart(chart)
        assert result['title'] == 'Test'
        lines = result['sections'][0]['lines']
        assert len(lines) == 1
        assert lines[0]['type'] == 'bars'

    def test_comment_with_leading_space(self):
        chart = "  # indented comment\n| D | E |"
        result = parse_chart(chart)
        lines = result['sections'][0]['lines']
        assert len(lines) == 1
        assert lines[0]['type'] == 'bars'


# ---------------------------------------------------------------------------
# parse_chart — sections
# ---------------------------------------------------------------------------

class TestParseChartSections:
    def test_section_marker_creates_section(self):
        chart = "[Verse]\n| C | G |"
        result = parse_chart(chart)
        assert len(result['sections']) == 1
        assert result['sections'][0]['name'] == 'Verse'

    def test_multiple_sections(self):
        chart = "[Verse]\n| C | G |\n\n[Chorus]\n| Am | F |"
        result = parse_chart(chart)
        assert len(result['sections']) == 2
        assert result['sections'][0]['name'] == 'Verse'
        assert result['sections'][1]['name'] == 'Chorus'

    def test_numeric_section_names(self):
        chart = "[1]\n| C | G |\n\n[2]\n| Am | F |"
        result = parse_chart(chart)
        assert result['sections'][0]['name'] == '1'
        assert result['sections'][1]['name'] == '2'

    def test_section_reuse_lyrics_only(self):
        """Second [1] section has only lyrics (no bars) — common reuse pattern."""
        chart = "[1]\n| C | G |\nFirst verse\n\n[1]\nSecond verse"
        result = parse_chart(chart)
        assert len(result['sections']) == 2
        first = result['sections'][0]
        second = result['sections'][1]
        assert first['name'] == '1'
        assert second['name'] == '1'
        assert any(l['type'] == 'bars' for l in first['lines'])
        assert all(l['type'] != 'bars' for l in second['lines'])

    def test_unnamed_section_for_header_content(self):
        """Content before any section marker goes into a section with name=''."""
        chart = "| C | G |"
        result = parse_chart(chart)
        assert result['sections'][0]['name'] == ''


# ---------------------------------------------------------------------------
# apply_inheritance
# ---------------------------------------------------------------------------

class TestApplyInheritance:
    def test_section_with_bars_keeps_bars(self):
        sections = [
            {'name': '1', 'lines': [
                {'type': 'bars', 'content': '| C | G |', 'chords': ['C', 'G']},
                {'type': 'lyrics', 'content': 'Hello'},
            ]},
        ]
        result = apply_inheritance(sections)
        assert len(result) == 1
        assert 'inheritedChords' not in result[0]

    def test_same_name_no_bars_inherits_chords(self):
        bars_line = {'type': 'bars', 'content': '| C | G |', 'chords': ['C', 'G']}
        sections = [
            {'name': '1', 'lines': [bars_line, {'type': 'lyrics', 'content': 'First'}]},
            {'name': '1', 'lines': [{'type': 'lyrics', 'content': 'Second'}]},
        ]
        result = apply_inheritance(sections)
        assert 'inheritedChords' not in result[0]
        assert 'inheritedChords' in result[1]
        assert result[1]['inheritedChords'] == [bars_line]

    def test_dotted_subsection_inherits_from_parent(self):
        bars_line = {'type': 'bars', 'content': '| Am | F |', 'chords': ['Am', 'F']}
        sections = [
            {'name': '1', 'lines': [bars_line]},
            {'name': '1.1', 'lines': [{'type': 'lyrics', 'content': 'Sub-section'}]},
        ]
        result = apply_inheritance(sections)
        assert result[1]['inheritedChords'] == [bars_line]

    def test_no_matching_parent_no_inheritance(self):
        sections = [
            {'name': 'Verse', 'lines': [
                {'type': 'bars', 'content': '| C | G |', 'chords': ['C', 'G']},
            ]},
            {'name': 'Bridge', 'lines': [{'type': 'lyrics', 'content': 'No bars here'}]},
        ]
        result = apply_inheritance(sections)
        assert 'inheritedChords' not in result[1]


# ---------------------------------------------------------------------------
# chart_to_html — output structure
# ---------------------------------------------------------------------------

class TestChartToHtml:
    @pytest.fixture
    def simple_parsed(self):
        return parse_chart(
            "Title: Test Song\nAuthor: Tester\n\n"
            "[Verse]\n| Bb7 | Eb7 |\nSome lyrics here"
        )

    def test_output_is_valid_html(self, simple_parsed):
        html = chart_to_html(simple_parsed)
        assert html.startswith('<!DOCTYPE html>')
        assert '</html>' in html

    def test_title_appears_in_output(self, simple_parsed):
        html = chart_to_html(simple_parsed)
        assert 'Test Song' in html
        assert 'class="title"' in html

    def test_author_appears_in_metadata(self, simple_parsed):
        html = chart_to_html(simple_parsed)
        assert 'Tester' in html
        assert 'class="metadata"' in html

    def test_section_header_with_letters_renders(self, simple_parsed):
        html = chart_to_html(simple_parsed)
        assert 'class="section-header"' in html
        assert 'Verse' in html

    def test_numeric_section_header_does_not_render(self):
        parsed = parse_chart("[1]\n| C | G |\nLyrics")
        html = chart_to_html(parsed)
        assert 'class="section-header"' not in html

    def test_semicolon_break_renders_as_stanza_break(self):
        parsed = parse_chart("[A]\n| C | G |\n;\n| Am | F |")
        html = chart_to_html(parsed)
        assert 'class="stanza-break"' in html
        # The semicolon should NOT appear as literal text
        # Check that no element contains just ';' as visible content
        assert '>;' not in html or 'stanza-break' in html

    def test_required_css_classes_present(self, simple_parsed):
        html = chart_to_html(simple_parsed)
        for cls in ['title', 'section', 'chord-slot', 'fragment', 'bars-line',
                     'chord-cell', 'chord-root']:
            assert cls in html, f"Expected CSS class '{cls}' in HTML output"

    def test_forged_on_musicforge_footer(self, simple_parsed):
        html = chart_to_html(simple_parsed)
        assert 'Forged on MusicForge' in html


# ---------------------------------------------------------------------------
# pretty_chord_html — unicode accidentals and sup quality
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# render_chord_lyric_pair — caret mismatch
# ---------------------------------------------------------------------------

class TestChordLyricPairCaretMismatch:
    def test_extra_chords_still_render(self):
        """When there are more chords than ^ segments, extra chords should appear."""
        from chart_to_html import render_chord_lyric_pair
        # 4 chords, 3 caret segments
        html = render_chord_lyric_pair(
            ['C', 'G', 'Am', 'F'],
            '^hello ^world ^goodbye',
        )
        # All four chord roots should appear in the output (pretty_chord_html splits Am into A + sup m)
        assert '>C<' in html
        assert '>G<' in html
        assert '>A<' in html  # Root of Am
        assert '>F<' in html
        # Should have 4 fragment spans (3 from carets + 1 padded)
        assert html.count('class="fragment"') == 4

    def test_no_carets_evenly_distributes(self):
        """Without carets, chords are evenly spaced — no chords should be dropped."""
        from chart_to_html import render_chord_lyric_pair
        html = render_chord_lyric_pair(
            ['C', 'G', 'Am', 'F'],
            'some lyric text here',
        )
        assert 'F' in html


# ---------------------------------------------------------------------------
# render_chord_lyric_pair — mid-word carets must not split the word
# ---------------------------------------------------------------------------

def _rendered_text(html):
    """The lyric text a reader sees: tags stripped, entities unescaped.

    `.fragment { white-space: pre }` means every space inside a fragment span
    reaches the page verbatim, so the concatenation of the spans IS the printed
    line — which is why a hardcoded joiner between them was visible as
    "wan dered".

    The chord row is dropped first (it is a separate `.chord-slot` block above
    the lyric, not part of the lyric line) so the assertion reads the words a
    singer sees.
    """
    lyric_only = re.sub(r'<span class="chord-slot">.*?</span>', '', html)
    lyric_only = re.sub(r'<span class="line-num">.*?</span>', '', lyric_only)
    return unescape(re.sub(r'<[^>]+>', '', lyric_only)).replace('\xa0', '')


class TestChordLyricPairMidWordCarets:
    """The backend PDF path must join fragments the way the web does.

    frontend/src/lib/chordLyricAlign.ts emits a `noLeadingSpace` flag per
    fragment and both web print layouts skip the separator when it is set;
    this renderer joined with an unconditional ' ' and had no such concept, so
    every caret after the first on a line split its word. Character-resolution
    anchoring in the .docx converter (2026-08-13) made mid-word carets 52.5% of
    all carets — 5,277 non-first mid-word instances corpus-wide — so this went
    from a corner case to the common one.
    """

    def test_mid_word_caret_keeps_the_word_whole(self):
        html = render_chord_lyric_pair(['C', 'G'], "I'm a trave^ling man")
        assert 'traveling' in _rendered_text(html)

    def test_second_mid_word_caret_on_a_line_keeps_the_word_whole(self):
        # The regression the first caret cannot catch: fragment 0 was safe
        # because the leading run carried its own text, but every LATER
        # boundary took the hardcoded space.
        html = render_chord_lyric_pair(['C', 'G', 'Am'], 'and ^wan^dered far')
        assert 'wandered' in _rendered_text(html)

    def test_mid_word_caret_still_puts_its_chord_over_the_split(self):
        # Joining the word must not cost the alignment: "dered" is its own
        # fragment span, and the chord stacked above it is the second one.
        html = render_chord_lyric_pair(['C', 'G', 'Am'], 'and ^wan^dered far')
        slot = f'<span class="chord-slot">{pretty_chord_html("G")}</span>'
        chunks = [c for c in html.split('<span class="fragment">')[1:]
                  if c.startswith(slot)]
        assert len(chunks) == 1, html
        under_g = unescape(re.sub(r'<[^>]+>', '', chunks[0][len(slot):]))
        assert under_g.strip() == 'dered far'

    def test_two_carets_inside_one_short_word(self):
        # A packed chord run over one syllable — what force-placing in the
        # converter produces. Three chords, two splits, one word.
        html = render_chord_lyric_pair(['C', 'G'], '^o^h')
        assert _rendered_text(html).strip() == 'oh'

    def test_word_boundary_caret_still_separates_words(self):
        # The other half of the contract: a caret the author put at a real word
        # boundary must still render a space, exactly one.
        html = render_chord_lyric_pair(['C', 'G'], '^hello ^world')
        assert _rendered_text(html).strip() == 'hello world'

    def test_leading_run_joins_a_mid_word_first_caret(self):
        # The leading (chord-less) run is a separate span, so its boundary
        # needs the same rule — "wan" before the first caret, "dered" after.
        html = render_chord_lyric_pair(['C'], 'wan^dered')
        assert _rendered_text(html).strip() == 'wandered'

    def test_leading_run_keeps_its_space_at_a_word_boundary(self):
        html = render_chord_lyric_pair(['C'], 'well ^hello')
        assert _rendered_text(html).strip() == 'well hello'

    def test_caret_before_punctuation_does_not_gain_a_space(self):
        # "alone^, ^there" — the #258 bug's other shape.
        html = render_chord_lyric_pair(['C', 'G'], 'alone^, ^there')
        assert _rendered_text(html).strip() == 'alone, there'

    def test_beat_marker_fragment_always_starts_a_new_word(self):
        # "^. words" is a beat-offset marker (#234), never a mid-word split,
        # so it takes the separator regardless of the surrounding whitespace.
        html = render_chord_lyric_pair(['C', 'G'], 'hold^. on')
        assert 'holdon' not in _rendered_text(html)

    def test_source_double_spacing_does_not_reach_the_page(self):
        # Fragments are stripped and a single separator re-inserted, so the raw
        # trailing space a caret split leaves behind no longer doubles up under
        # white-space: pre.
        html = render_chord_lyric_pair(['C', 'G'], '^hello   ^world')
        assert _rendered_text(html).strip() == 'hello world'


# ---------------------------------------------------------------------------
# render_chord_lyric_pair — #308: beat-marker dots (^. word) must render as
# an indent, matching the web app, not as literal dot characters.
# ---------------------------------------------------------------------------

class TestBeatMarkerDotsRenderAsIndent:
    def test_single_dot_marker_does_not_render_literally(self):
        html = render_chord_lyric_pair(['C', 'G'], 'hold^. on')
        assert '.' not in _rendered_text(html)
        assert _rendered_text(html).strip() == 'hold on'

    def test_multiple_dot_marker_does_not_render_literally(self):
        html = render_chord_lyric_pair(['C', 'G'], 'hold^... on')
        assert '.' not in _rendered_text(html)
        assert _rendered_text(html).strip() == 'hold on'

    def test_single_dot_marker_gets_indent_matching_web_formula(self):
        # frontend/src/lib/chordLyricAlign.ts + chartRendering.tsx:
        # beatPadding = `${2 + dots * 12}px`.
        html = render_chord_lyric_pair(['C', 'G'], 'hold^. on')
        assert 'padding-left:14px' in html

    def test_two_dot_marker_gets_proportionally_larger_indent(self):
        html = render_chord_lyric_pair(['C', 'G'], 'hold^.. on')
        assert 'padding-left:26px' in html

    def test_fragment_without_dots_gets_no_indent(self):
        html = render_chord_lyric_pair(['C', 'G'], '^hello ^world')
        assert 'padding-left' not in html

    def test_trailing_ellipsis_before_a_caret_still_renders_literally(self):
        # "day ...^" — the #234 rule is: dots are a beat marker only when
        # they LEAD a fragment (immediately after the caret that opens it).
        # Trailing dots that close out the PRECEDING fragment are lyric
        # punctuation (confirmed by the product owner 2026-07-12 on "Every
        # Morning": "in my ^mind for the ^day ... ^") and must print as-is.
        html = render_chord_lyric_pair(
            ['Emin', 'Dmin', 'G7'],
            'in my ^mind for the ^day ... ^',
        )
        assert '...' in _rendered_text(html)

    def test_ellipsis_with_no_carets_at_all_is_untouched(self):
        # The dot-marker rule only ever applies inside caret-aligned lyrics
        # (align_lyric_fragments); an even-split line with literal dots must
        # be completely unaffected by this fix.
        html = render_chord_lyric_pair(['C', 'G'], 'wait... for it')
        assert '...' in _rendered_text(html)


class TestPrettyChordHtml:
    def test_flat_becomes_unicode(self):
        html = pretty_chord_html('Bb7')
        assert '\u266d' in html  # unicode flat
        assert 'b' not in html.split('class')[0] or '\u266d' in html

    def test_sharp_becomes_unicode(self):
        html = pretty_chord_html('F#m')
        assert '\u266f' in html  # unicode sharp

    def test_quality_in_sup_tag(self):
        html = pretty_chord_html('Cm7')
        assert '<sup' in html
        assert 'm7' in html

    def test_slash_chord_bass(self):
        html = pretty_chord_html('C/E')
        assert '/E' in html
        assert 'chord-bass' in html

    def test_percent_passthrough(self):
        html = pretty_chord_html('%')
        assert html == '%'

    def test_dash_passthrough(self):
        html = pretty_chord_html('-')
        assert html == '-'

    def test_simple_root_no_quality(self):
        html = pretty_chord_html('C')
        assert 'chord-root' in html
        assert '<sup' not in html


# ---------------------------------------------------------------------------
# render_section_lines — break handling
# ---------------------------------------------------------------------------

class TestRenderSectionLines:
    def test_break_line_renders_stanza_break_div(self):
        lines = [
            {'type': 'bars', 'content': '| C | G |', 'chords': ['C', 'G']},
            {'type': 'break', 'content': ';'},
            {'type': 'bars', 'content': '| Am | F |', 'chords': ['Am', 'F']},
        ]
        html, _ = render_section_lines(lines)
        assert 'stanza-break' in html
        # No literal semicolon text should leak out
        assert '>;' not in html

    def test_bars_followed_by_lyrics_paired(self):
        lines = [
            {'type': 'bars', 'content': '| C | G |', 'chords': ['C', 'G']},
            {'type': 'lyrics', 'content': 'Hello world'},
        ]
        html, _ = render_section_lines(lines)
        assert 'chord-lyric-pair' in html
        assert 'Hello world' in html or 'Hello' in html

    def test_standalone_lyrics_line(self):
        lines = [
            {'type': 'lyrics', 'content': 'Just a lyric'},
        ]
        html, _ = render_section_lines(lines)
        assert 'lyric-line' in html
        assert 'Just a lyric' in html

    def test_bar_count_tracks_chords(self):
        lines = [
            {'type': 'bars', 'content': '| C | G |', 'chords': ['C', 'G']},
            {'type': 'bars', 'content': '| Am | F | Dm |', 'chords': ['Am', 'F', 'Dm']},
        ]
        _, bar_count = render_section_lines(lines)
        assert bar_count == 5


# ---------------------------------------------------------------------------
# measure numbers
# ---------------------------------------------------------------------------

class TestMeasureNumbers:
    def test_bars_line_includes_measure_num(self):
        html = render_bars_line(['C', 'G'], measure_num=1)
        assert 'class="measure-num"' in html
        assert '>1<' in html

    def test_bars_line_no_measure_num_by_default(self):
        html = render_bars_line(['C', 'G'])
        assert 'measure-num' not in html

    def test_measure_nums_in_full_html(self):
        parsed = parse_chart("[A]\n| C | G |\n| Am | F |")
        html = chart_to_html(parsed)
        assert 'class="measure-num"' in html
        # First line starts at measure 1
        assert '>1<' in html
        # Second line starts at measure 3 (after 2 chords)
        assert '>3<' in html

    def test_measure_nums_continuous_across_sections(self):
        parsed = parse_chart("[A]\n| C | G |\n\n[B]\n| Am | F | Dm |")
        html = chart_to_html(parsed)
        # Section A: measure 1 (2 chords), Section B: measure 3 (3 chords)
        assert '>1<' in html
        assert '>3<' in html


# ---------------------------------------------------------------------------
# metadata block
# ---------------------------------------------------------------------------

class TestMetadataBlock:
    def test_metadata_contains_key_and_time(self):
        parsed = parse_chart("Title: Test\nKey: Am\nTempo: 120\nTime: 3/4")
        html = chart_to_html(parsed)
        assert 'Key: Am' in html
        assert 'Tempo: 120 BPM' in html
        assert 'Time: 3/4' in html

    def test_date_in_footer_not_metadata(self):
        parsed = parse_chart("Title: Test")
        html = chart_to_html(parsed, updated_at='2026-03-08T15:00:00Z')
        # Date should be in @page footer CSS, not in metadata div
        assert 'Last edited Mar 8, 2026' in html
        assert 'class="metadata"' in html

    def test_date_fallback_to_today(self):
        from datetime import date
        parsed = parse_chart("Title: Test")
        html = chart_to_html(parsed)
        today = date.today().strftime('%b %-d, %Y')
        assert f'Last edited {today}' in html


# ---------------------------------------------------------------------------
# page footer CSS
# ---------------------------------------------------------------------------

class TestPageFooter:
    def test_forged_on_musicforge_in_bottom_right(self):
        parsed = parse_chart("Title: Test")
        html = chart_to_html(parsed)
        assert 'Forged on MusicForge' in html
        assert '@bottom-right' in html

    def test_page_counter_for_subsequent_pages(self):
        parsed = parse_chart("Title: Test")
        html = chart_to_html(parsed)
        assert 'counter(page)' in html
        assert 'counter(pages)' in html

    def test_doc_title_string_set(self):
        parsed = parse_chart("Title: Test")
        html = chart_to_html(parsed)
        assert 'string-set: doc-title' in html
        assert 'string(doc-title)' in html
