"""Tests for page_start_passes.py — pure pass-decision logic for the
page-start clef+key two-pass compile (Lane A, Task 2).

Hermetic: no subprocess, no LilyPond, no filesystem I/O, no app import.
"""
import unittest

from page_start_passes import (
    MAX_PASSES,
    Action,
    PageStarts,
    parse_page_starts,
    render_settings,
    next_action,
    DONE,
    RECOMPILE,
    CAPPED,
    PRUNE,
    COVERED,
    REVERT,
)


class TestParsePageStarts(unittest.TestCase):
    def test_one_page_no_start_lines(self):
        self.assertEqual(parse_page_starts('pages 1\nend\n'), PageStarts(pages=1, starts=()))

    def test_page_without_music_writes_a_none_line(self):
        # A page with no music system (a lyrics-only or markup page) writes
        # `none` in its slot, so every complete sidecar has exactly pages-1
        # lines between the header and `end` (ruling 2026-10-22, #650 item 4).
        self.assertEqual(parse_page_starts('pages 2\nnone\nend\n'), PageStarts(pages=2, starts=()))
        self.assertEqual(parse_page_starts('pages 3\nnone\n9 3 4\nend\n'),
                         PageStarts(pages=3, starts=((9, 3, 4),)))

    def test_none_line_with_extra_fields_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages 2\nnone 1\nend\n')

    def test_multi_page_with_start_lines(self):
        text = 'pages 3\n5 1 4\n9 3 4\nend\n'
        self.assertEqual(
            parse_page_starts(text),
            PageStarts(pages=3, starts=((5, 1, 4), (9, 3, 4))),
        )

    def test_trailing_blank_lines_ignored(self):
        text = 'pages 2\n5 1 4\n\nend\n\n'
        self.assertEqual(parse_page_starts(text), PageStarts(pages=2, starts=((5, 1, 4),)))

    def test_missing_pages_line_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('')

    def test_malformed_pages_line_wrong_keyword_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('page 2\nend\n')

    def test_malformed_pages_line_wrong_field_count_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages\nend\n')
        with self.assertRaises(ValueError):
            parse_page_starts('pages 2 extra\nend\n')

    def test_non_integer_page_count_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages many\nend\n')

    def test_start_line_wrong_field_count_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages 2\n5 1\nend\n')
        with self.assertRaises(ValueError):
            parse_page_starts('pages 2\n5 1 4 4\nend\n')

    def test_start_line_non_integer_fields_raise(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages 2\nfive 1 4\nend\n')

    def test_more_start_lines_than_pages_minus_one_raises(self):
        # pages 2 allows at most 1 start line.
        with self.assertRaises(ValueError):
            parse_page_starts('pages 2\n5 1 4\n9 3 4\nend\n')

    def test_one_page_with_a_start_line_raises(self):
        # pages 1 allows zero start lines (pages - 1 == 0).
        with self.assertRaises(ValueError):
            parse_page_starts('pages 1\n5 1 4\nend\n')


class TestSidecarEndMarker(unittest.TestCase):
    """#650 item 4: the include writes a final `end` line (write-then-rename),
    so a sidecar cut short mid-write can never parse as a complete report."""

    def test_truncated_sidecar_without_end_raises(self):
        # pages 3 but only one start line and no end: the write stopped early.
        with self.assertRaises(ValueError):
            parse_page_starts('pages 3\n5 1 4\n')

    def test_header_only_without_end_raises(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages 1\n')

    def test_complete_sidecar_with_end_parses(self):
        self.assertEqual(parse_page_starts('pages 3\n5 1 4\n9 3 4\nend\n'),
                         PageStarts(pages=3, starts=((5, 1, 4), (9, 3, 4))))

    def test_lines_after_end_raise(self):
        with self.assertRaises(ValueError):
            parse_page_starts('pages 3\n5 1 4\nend\n9 3 4\n')


class TestSidecarStartCount(unittest.TestCase):
    """Ruling 2026-10-22 (#650 item 4): a sidecar with fewer lines than
    pages-1 between the header and `end` is a failed pass, never a complete
    report. The include writes `none` for a page without a music system, so
    a short file can only mean the write was cut short."""

    def test_fewer_lines_than_pages_minus_one_raises(self):
        for text in ('pages 2\nend\n', 'pages 3\n5 1 4\nend\n', 'pages 3\nnone\nend\n'):
            with self.subTest(text=text):
                with self.assertRaises(ValueError) as cm:
                    parse_page_starts(text)
                self.assertIn('fewer', str(cm.exception))

    def test_exactly_pages_minus_one_lines_parses(self):
        self.assertEqual(parse_page_starts('pages 3\n5 1 4\nnone\nend\n'),
                         PageStarts(pages=3, starts=((5, 1, 4),)))


class TestRenderSettings(unittest.TestCase):
    def test_empty_locations_golden(self):
        text = render_settings(
            '/abs/outdir/Song.pagestarts',
            (),
            '/abs/repo/lilypond/page-start-clef-key.ily',
        )
        self.assertEqual(
            text,
            '#(define page-start-report-file "/abs/outdir/Song.pagestarts")\n'
            "#(define page-start-locations '())\n"
            '\\include "/abs/repo/lilypond/page-start-clef-key.ily"\n',
        )

    def test_nonempty_locations_golden(self):
        text = render_settings(
            '/abs/outdir/Song.pagestarts',
            ((5, 1, 4), (9, 3, 4)),
            '/abs/repo/lilypond/page-start-clef-key.ily',
        )
        self.assertEqual(
            text,
            '#(define page-start-report-file "/abs/outdir/Song.pagestarts")\n'
            "#(define page-start-locations '((5 1 . 4) (9 3 . 4)))\n"
            '\\include "/abs/repo/lilypond/page-start-clef-key.ily"\n',
        )

    def test_defines_precede_include(self):
        text = render_settings('/r.pagestarts', ((1, 0, 1),), '/i.ily')
        report_idx = text.index('page-start-report-file')
        locations_idx = text.index('page-start-locations')
        include_idx = text.index('\\include')
        self.assertLess(report_idx, locations_idx)
        self.assertLess(locations_idx, include_idx)

    def test_path_with_quote_and_backslash_escaped(self):
        report_file = r'/abs/out"dir\Song.pagestarts'
        include_path = r'/abs/repo\lily"pond.ily'
        text = render_settings(report_file, (), include_path)
        self.assertEqual(
            text,
            '#(define page-start-report-file "/abs/out\\"dir\\\\Song.pagestarts")\n'
            "#(define page-start-locations '())\n"
            '\\include "/abs/repo\\\\lily\\"pond.ily"\n',
        )


class TestNextAction(unittest.TestCase):
    def test_pass_one_single_page_is_done(self):
        result = PageStarts(pages=1, starts=())
        self.assertEqual(next_action(1, (), result), Action(DONE))

    def test_pass_one_multi_page_no_music_after_page_one_is_done(self):
        result = PageStarts(pages=3, starts=())
        self.assertEqual(next_action(1, (), result), Action(DONE))

    def test_pass_one_multi_page_recompiles_with_pass_one_starts(self):
        result = PageStarts(pages=3, starts=((5, 1, 4), (9, 3, 4)))
        action = next_action(1, (), result)
        self.assertEqual(action, Action(RECOMPILE, ((5, 1, 4), (9, 3, 4))))

    def test_pass_two_converged_equal_is_done(self):
        given = ((5, 1, 4), (9, 3, 4))
        result = PageStarts(pages=3, starts=given)
        self.assertEqual(next_action(2, given, result), Action(DONE))

    def test_pass_two_subset_prunes_to_the_reported_starts(self):
        # #650 item 3: pass two was given {A, B} and reports only {A}. Every
        # page start is covered, but B is still forced where it is no longer
        # a page start (a clef+key mid-page). One confirming pass with
        # exactly {A}, instead of DONE.
        given = ((5, 1, 4), (9, 3, 4))
        result = PageStarts(pages=2, starts=((5, 1, 4),))
        self.assertEqual(next_action(2, given, result), Action(PRUNE, ((5, 1, 4),)))

    def test_pruned_pass_reporting_its_input_is_done(self):
        result = PageStarts(pages=2, starts=((5, 1, 4),))
        self.assertEqual(next_action(3, ((5, 1, 4),), result, pruning=True), Action(DONE))

    def test_pruned_pass_with_an_uncovered_start_reverts(self):
        # Pruning moved a break: a page now starts where nothing is forced.
        # The previous pass covered every page start, so it ships instead.
        result = PageStarts(pages=2, starts=((7, 0, 1),))
        self.assertEqual(next_action(2, ((5, 1, 4),), result, pruning=True), Action(REVERT))
        self.assertEqual(next_action(3, ((5, 1, 4),), result, pruning=True), Action(REVERT))

    def test_pruned_pass_reporting_a_smaller_subset_at_the_cap_is_covered(self):
        given = ((5, 1, 4), (9, 3, 4))
        result = PageStarts(pages=2, starts=((5, 1, 4),))
        self.assertEqual(next_action(3, given, result, pruning=True), Action(COVERED))

    def test_subset_at_the_last_pass_is_covered(self):
        # No pass left to prune with: every page start is covered, extras stay.
        given = ((5, 1, 4), (9, 3, 4))
        result = PageStarts(pages=3, starts=((5, 1, 4),))
        self.assertEqual(next_action(MAX_PASSES, given, result), Action(COVERED))

    def test_subset_down_to_no_starts_is_covered_without_a_pass(self):
        # Pruning to the empty list would rerun pass one exactly, which
        # reported starts; skip that pass and keep this one.
        result = PageStarts(pages=2, starts=())
        self.assertEqual(next_action(2, ((5, 1, 4),), result), Action(COVERED))

    def test_pass_two_new_start_recompiles_with_union(self):
        given = ((5, 1, 4),)
        # Forcing the page-2 clef+key pushed a system onto a new page 3.
        result = PageStarts(pages=3, starts=((5, 1, 4), (12, 0, 1)))
        action = next_action(2, given, result)
        self.assertEqual(action, Action(RECOMPILE, ((5, 1, 4), (12, 0, 1))))

    def test_oscillation_pattern_pass_three_is_covered(self):
        # Pass 1 reports A. Pass 2 (input {A}) reports B (A moved away, a new
        # page start appeared) -> union {A, B}. Pass 3 (input {A, B}) reports
        # A again (oscillating back) -> A is a strict subset of {A, B} ->
        # covered (every page start forced), not exact.
        a = (5, 1, 4)
        b = (7, 1, 2)
        pass1 = PageStarts(pages=3, starts=(a,))
        action1 = next_action(1, (), pass1)
        self.assertEqual(action1, Action(RECOMPILE, (a,)))

        pass2 = PageStarts(pages=3, starts=(b,))
        action2 = next_action(2, action1.locations, pass2)
        self.assertEqual(action2, Action(RECOMPILE, tuple(sorted((a, b)))))

        # Every page start covered, but B stays forced and no pass is left
        # to prune it (the Gaby Glide shape): COVERED, not a clean DONE.
        pass3 = PageStarts(pages=3, starts=(a,))
        action3 = next_action(3, action2.locations, pass3)
        self.assertEqual(action3, Action(COVERED))

    def test_pass_three_not_converged_is_capped(self):
        given = ((5, 1, 4),)
        result = PageStarts(pages=3, starts=((5, 1, 4), (20, 0, 1)))
        action = next_action(MAX_PASSES, given, result)
        self.assertEqual(action, Action(CAPPED))

    def test_max_passes_is_three(self):
        self.assertEqual(MAX_PASSES, 3)


if __name__ == '__main__':
    unittest.main()
