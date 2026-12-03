"""Two-pass compile for clef + key at the top of every page (Lane A, Task 3).

Two halves:

* Mocked-subprocess tests of app.compile_lilypond_with_page_starts and its
  wiring into POST /api/v2/generate: pass budgeting, every degradation path
  (a later-pass failure ships the best earlier PDF), scratch cleanup. These
  run everywhere, CI included.

* Real LilyPond compiles against Eric's sources. Skipped when `lilypond` is
  not on PATH (CI) or the sources root has no Core/. The sources root is
  $MUSICFORGE_SOURCES_DIR when set, else the repo's lilypond-data submodule;
  it is only ever read — every output goes to a pytest temp dir that mirrors
  the app's layout (Core/ and Include/ symlinked, a real Generated/).
"""
import io
import itertools
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

import app
import page_start_passes
from test_generate_endpoint import _CompilePathHarness

REPO = Path(__file__).resolve().parent.parent


# ---------------------------------------------------------------------------
# Mocked subprocess
# ---------------------------------------------------------------------------

def _settings_of(cmd):
    """(settings path, sidecar path, settings text) from a LilyPond argv."""
    arg = next(a for a in cmd if a.startswith('-dinclude-settings='))
    settings = Path(arg.split('=', 1)[1])
    text = settings.read_text()
    first = text.splitlines()[0]
    sidecar = Path(first[first.index('"') + 1:first.rindex('"')])
    return settings, sidecar, text


class FakeLilyPond:
    """Scripted stand-in for app.subprocess: one behaviour dict per pass.

    Keys: pdf (bytes or None: write <target>.pdf), sidecar (text or None:
    write the .pagestarts file), partial_tmp (text: write only the
    .pagestarts.tmp the include renames from), returncode, stderr,
    raise_timeout.
    """

    def __init__(self, *passes):
        self.passes = list(passes)
        self.calls = []  # (cmd, kwargs, settings text)
        self.TimeoutExpired = subprocess.TimeoutExpired

    def run(self, cmd, **kwargs):
        if any(a.startswith('-dinclude-settings=') for a in cmd):
            settings, sidecar, text = _settings_of(cmd)
        else:  # the plain, pre-Lane-A compile
            sidecar, text = None, None
        self.calls.append((cmd, kwargs, text))
        spec = self.passes[len(self.calls) - 1]
        target = Path(cmd[cmd.index('-o') + 1])
        if spec.get('pdf') is not None:
            target.with_name(f'{target.name}.pdf').write_bytes(spec['pdf'])
        if spec.get('sidecar') is not None and sidecar is not None:
            sidecar.write_text(spec['sidecar'])
        if spec.get('partial_tmp') is not None and sidecar is not None:
            # The include died mid-write: only its temp file exists.
            sidecar.with_name(f'{sidecar.name}.tmp').write_text(spec['partial_tmp'])
        if spec.get('raise_timeout'):
            raise subprocess.TimeoutExpired(cmd, kwargs.get('timeout'))
        return SimpleNamespace(returncode=spec.get('returncode', 0), stdout='',
                               stderr=spec.get('stderr', f'pass {len(self.calls)} stderr'))


TWO_PAGES = 'pages 2\n25 0 1\nend\n'
TWO_PAGES_MOVED = 'pages 2\n27 0 1\nend\n'
ONE_PAGE = 'pages 1\nend\n'


class TestCompileHelper(unittest.TestCase):

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.out = Path(self._tmp.name)
        self.wrapper = self.out / 'song-aaaaaaaa.ly'
        self.wrapper.write_text('% wrapper')

    def tearDown(self):
        self._tmp.cleanup()

    def compile(self, fake, **kwargs):
        with patch.object(app, 'subprocess', fake):
            return app.compile_lilypond_with_page_starts(
                self.wrapper, self.out, 'song-aaaaaaaa', self.out,
                file_base='song', **kwargs)

    def pdf(self, n):
        return self.out / ('song-aaaaaaaa.pdf' if n == 1 else f'song-aaaaaaaa.pass{n}.pdf')

    # --- the happy paths ----------------------------------------------------

    def test_single_page_runs_once(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=ONE_PAGE))
        r = self.compile(fake)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass, r.pages),
                         (1, app.PAGE_START_SINGLE_PAGE, 1, 1))
        self.assertEqual(r.pdf_path, self.pdf(1))

    def test_pass_one_contract(self):
        """Pass one: today's 60s timeout, -o <out_base>, empty location list,
        absolute include path, sidecar next to the outputs."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=ONE_PAGE))
        self.compile(fake)
        cmd, kwargs, text = fake.calls[0]
        self.assertEqual(kwargs['timeout'], 60)
        self.assertEqual(kwargs['cwd'], str(self.out))
        self.assertEqual(cmd[0], 'lilypond')
        self.assertEqual(cmd[cmd.index('-o') + 1], str(self.out / 'song-aaaaaaaa'))
        self.assertEqual(cmd[-1], str(self.wrapper))
        self.assertEqual(text, page_start_passes.render_settings(
            str(self.out / 'song-aaaaaaaa.pass1.pagestarts'), (),
            str(app.PAGE_START_INCLUDE)))
        self.assertTrue(app.PAGE_START_INCLUDE.is_absolute())
        self.assertTrue(app.PAGE_START_INCLUDE.exists())

    def test_multi_page_converges_at_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar=TWO_PAGES))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass), (2, app.PAGE_START_CONVERGED, 2))
        self.assertEqual(r.pdf_path, self.pdf(2))
        self.assertEqual(r.stderr, 'pass 2 stderr')
        self.assertEqual(r.locations, ((25, 0, 1),))
        # Pass two got the locations, a distinct output name, and the rest of
        # the 90s budget as its timeout.
        cmd2, kwargs2, text2 = fake.calls[1]
        self.assertIn("'((25 0 . 1))", text2)
        self.assertEqual(cmd2[cmd2.index('-o') + 1], str(self.out / 'song-aaaaaaaa.pass2'))
        self.assertTrue(85 < kwargs2['timeout'] <= 90)
        # Pass one's PDF survives as the fallback.
        self.assertEqual(self.pdf(1).read_bytes(), b'p1')
        log = [l for l in buf.getvalue().splitlines() if l.startswith('PAGE_START ')]
        self.assertEqual(len(log), 1)
        self.assertIn('file_base=song passes=2 outcome=converged', log[0])
        self.assertIn('total_ms=', log[0])

    def test_multi_page_without_music_after_page_one_runs_once(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='pages 2\nnone\nend\n'))
        r = self.compile(fake)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_CONVERGED, 1))

    def test_capped_at_three_ships_pass_three(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='pages 3\n33 0 1\n73 0 1\nend\n'),
                            dict(pdf=b'p2', sidecar='pages 3\n33 0 1\n69 0 1\nend\n'),
                            dict(pdf=b'p3', sidecar='pages 3\n33 0 1\n71 0 1\nend\n'))
        r = self.compile(fake)
        self.assertEqual(len(fake.calls), page_start_passes.MAX_PASSES)
        self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_CAPPED, 3))
        self.assertEqual(r.pdf_path, self.pdf(3))
        # Pass three got the union of every start seen so far.
        self.assertIn("'((33 0 . 1) (69 0 . 1) (73 0 . 1))", fake.calls[2][2])

    def test_union_subset_at_pass_three_is_covered(self):
        """The Gaby Glide shape: pass three (the union) covers every page
        start but one forced location is no longer a page start, and no pass
        is left to prune it. Ships pass three, labelled with extras."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='pages 3\n33 0 1\n73 0 1\nend\n'),
                            dict(pdf=b'p2', sidecar='pages 3\n33 0 1\n69 0 1\nend\n'),
                            dict(pdf=b'p3', sidecar='pages 3\n33 0 1\n73 0 1\nend\n'))
        r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass, r.transient),
                         (3, app.PAGE_START_CONVERGED_WITH_EXTRAS, 3, False))
        self.assertEqual(r.locations, ((33, 0, 1), (69, 0, 1), (73, 0, 1)))

    # --- #650 item 3: a pass that reports fewer starts than it was given ----

    PRUNE_P1 = 'pages 3\n33 0 1\n73 0 1\nend\n'
    PRUNE_P2 = 'pages 2\n33 0 1\nend\n'   # given {33, 73}, reports {33}

    def test_subset_at_pass_two_confirms_with_exactly_the_reported_starts(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=self.PRUNE_P1),
                            dict(pdf=b'p2', sidecar=self.PRUNE_P2),
                            dict(pdf=b'p3', sidecar=self.PRUNE_P2))
        r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass, r.pdf_path, r.pages),
                         (3, app.PAGE_START_CONVERGED, 3, self.pdf(3), 2))
        self.assertEqual(r.locations, ((33, 0, 1),))
        self.assertIn("'((33 0 . 1))", fake.calls[2][2])

    def test_confirming_pass_with_an_uncovered_start_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=self.PRUNE_P1),
                            dict(pdf=b'p2', sidecar=self.PRUNE_P2),
                            dict(pdf=b'p3', sidecar='pages 2\n35 0 1\nend\n'))
        r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass, r.pdf_path, r.transient),
                         (3, app.PAGE_START_CONVERGED_WITH_EXTRAS, 2, self.pdf(2), False))
        self.assertEqual((r.locations, r.pages, r.stderr), (((33, 0, 1), (73, 0, 1)), 2, 'pass 2 stderr'))

    def test_confirming_pass_with_a_bad_or_missing_sidecar_ships_pass_two(self):
        """Pass two is known to cover every page start; an unverifiable
        confirming pass does not replace it, and the result is not a
        fallback: pass two is final, so it is not re-rendered."""
        for sidecar in ('pages 2\n33 0 1\n', None):
            with self.subTest(sidecar=sidecar):
                fake = FakeLilyPond(dict(pdf=b'p1', sidecar=self.PRUNE_P1),
                                    dict(pdf=b'p2', sidecar=self.PRUNE_P2),
                                    dict(pdf=b'p3', sidecar=sidecar))
                with patch('sys.stdout', io.StringIO()):
                    r = self.compile(fake)
                self.assertEqual((r.outcome, r.shipped_pass, r.pdf_path, r.transient),
                                 (app.PAGE_START_CONVERGED_WITH_EXTRAS, 2, self.pdf(2), False))
                self.assertIn('pruning pass 3', r.detail)

    def test_confirming_pass_timeout_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=self.PRUNE_P1),
                            dict(pdf=b'p2', sidecar=self.PRUNE_P2),
                            dict(pdf=b'partial', raise_timeout=True))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual((r.outcome, r.shipped_pass, r.pdf_path, r.transient),
                         (app.PAGE_START_CONVERGED_WITH_EXTRAS, 2, self.pdf(2), False))
        self.assertIn('timed out', r.detail)

    def test_confirming_pass_skipped_for_budget_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=self.PRUNE_P1),
                            dict(pdf=b'p2', sidecar=self.PRUNE_P2))
        clock = [0.0]
        real_run = fake.run

        def slow_run(cmd, **kwargs):  # each pass takes 10 s of a 22 s budget
            clock[0] += 10.0
            return real_run(cmd, **kwargs)

        fake.run = slow_run
        with patch.object(app.time, 'monotonic', lambda: clock[0]), \
                patch('sys.stdout', io.StringIO()):
            r = self.compile(fake, total_budget=22)
        self.assertEqual(len(fake.calls), 2)
        self.assertEqual((r.outcome, r.shipped_pass, r.transient),
                         (app.PAGE_START_CONVERGED_WITH_EXTRAS, 2, False))

    def test_confirming_pass_without_pdf_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=self.PRUNE_P1),
                            dict(pdf=b'p2', sidecar=self.PRUNE_P2),
                            dict(pdf=None, returncode=1))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual((r.outcome, r.shipped_pass, r.transient),
                         (app.PAGE_START_CONVERGED_WITH_EXTRAS, 2, False))

    def test_subset_down_to_no_starts_ships_pass_two_without_a_third_pass(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar='pages 2\nnone\nend\n'))
        r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass),
                         (2, app.PAGE_START_CONVERGED_WITH_EXTRAS, 2))

    # --- degradation --------------------------------------------------------

    def test_pass_two_timeout_ships_pass_one(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'partial', raise_timeout=True))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass), (2, app.PAGE_START_FELL_BACK, 1))
        self.assertEqual(r.pdf_path, self.pdf(1))
        self.assertEqual(r.stderr, 'pass 1 stderr')
        self.assertIn('timed out', r.detail)
        out = buf.getvalue()
        self.assertIn('page-start song:', out)  # the warning names file_base
        self.assertIn('outcome=fell-back', out)

    def test_bad_sidecar_after_pass_one_ships_pass_one(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='garbage\n'))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_FELL_BACK, 1))
        self.assertEqual(r.pdf_path, self.pdf(1))
        self.assertIn('page-start song: pass 1 sidecar unreadable', buf.getvalue())

    def test_missing_or_empty_sidecar_after_pass_one_ships_pass_one(self):
        for sidecar in (None, ''):
            with self.subTest(sidecar=sidecar):
                fake = FakeLilyPond(dict(pdf=b'p1', sidecar=sidecar))
                with patch('sys.stdout', io.StringIO()):
                    r = self.compile(fake)
                self.assertEqual(len(fake.calls), 1)
                self.assertEqual((r.outcome, r.pdf_path), (app.PAGE_START_FELL_BACK, self.pdf(1)))

    def test_truncated_sidecar_after_pass_one_ships_pass_one(self):
        """#650 item 4: a report cut short (no `end` line) is present but
        unusable -> deterministic fallback, never a 'converged' PDF."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='pages 3\n33 0 1\n'))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual((r.outcome, r.shipped_pass, r.transient),
                         (app.PAGE_START_FELL_BACK, 1, False))
        self.assertIn("no final 'end' line", r.detail)

    def test_short_sidecar_after_pass_one_ships_pass_one(self):
        """Ruling 2026-10-22 (#650 item 4): fewer lines than pages-1 is a
        failed pass (deterministic: the include writes `none` for a page
        without music, so a short file is not a complete report)."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='pages 3\n33 0 1\nend\n'))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual((r.outcome, r.shipped_pass, r.transient),
                         (app.PAGE_START_FELL_BACK, 1, False))
        self.assertIn('fewer', r.detail)

    def test_short_sidecar_after_pass_two_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar='pages 3\n33 0 1\n73 0 1\nend\n'),
                            dict(pdf=b'p2', sidecar='pages 3\n33 0 1\nend\n'))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 2)
        self.assertEqual((r.outcome, r.shipped_pass, r.transient),
                         (app.PAGE_START_FELL_BACK, 2, False))
        self.assertEqual(r.pdf_path, self.pdf(2))

    def test_stale_sidecar_is_deleted_before_each_pass(self):
        (self.out / 'song-aaaaaaaa.pass1.pagestarts').write_text(TWO_PAGES)
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=None))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual(r.outcome, app.PAGE_START_FELL_BACK)
        self.assertIn('sidecar missing', r.detail)

    def test_bad_sidecar_after_pass_two_ships_pass_two(self):
        """Pass two compiled cleanly, so its PDF ships and the loop stops."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar='pages x\n'))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 2)
        self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_FELL_BACK, 2))
        self.assertEqual(r.pdf_path, self.pdf(2))

    def test_pass_two_nonzero_exit_with_pdf_still_counts(self):
        """A nonzero exit that still wrote a PDF is what pass one ships today,
        so a later pass is judged by its PDF + sidecar, with a warning."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar=TWO_PAGES, returncode=1,
                                 stderr='x.ly:3:1: error: something non-fatal'))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass), (2, app.PAGE_START_CONVERGED, 2))
        self.assertEqual(r.pdf_path, self.pdf(2))
        self.assertIn('page-start song: pass 2 exited 1 but wrote a PDF (x.ly:3:1: error: something non-fatal)',
                      buf.getvalue())

    def test_pass_two_nonzero_exit_with_pdf_and_bad_sidecar_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar=None, returncode=1))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_FELL_BACK, 2))

    def test_pass_two_without_pdf_ships_pass_one(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=None, sidecar=TWO_PAGES, returncode=1))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_FELL_BACK, 1))
        self.assertEqual(r.pdf_path, self.pdf(1))

    # --- pass one never gains a failure mode ---------------------------------

    def assert_plain_single_pass(self, fake, r, out):
        self.assertEqual(len(fake.calls), 1)
        cmd, kwargs, _ = fake.calls[0]
        self.assertEqual(cmd, ['lilypond', '-o', str(self.out / 'song-aaaaaaaa'), str(self.wrapper)])
        self.assertEqual(kwargs['timeout'], 60)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass),
                         (1, app.PAGE_START_WITHOUT_INCLUDE, 1))
        self.assertEqual(r.pdf_path, self.pdf(1))
        self.assertIn('page-start song:', out)
        self.assertIn('compiling once without the page-start include', out)

    def test_missing_include_compiles_once_as_today(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake, include_path=self.out / 'nope' / 'page-start-clef-key.ily')
        self.assert_plain_single_pass(fake, r, buf.getvalue())
        self.assertIn('include missing', r.detail)

    def test_settings_write_failure_compiles_once_as_today(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES))
        real_write_text = Path.write_text

        def failing_write_text(path, *a, **k):
            if path.name.endswith('.pagestart-settings.ly'):
                raise PermissionError(13, 'Permission denied', str(path))
            return real_write_text(path, *a, **k)

        buf = io.StringIO()
        with patch.object(Path, 'write_text', failing_write_text), patch('sys.stdout', buf):
            r = self.compile(fake)
        self.assert_plain_single_pass(fake, r, buf.getvalue())
        self.assertIn('could not write pass 1 settings', r.detail)

    def test_plain_fallback_without_pdf_is_no_pdf(self):
        fake = FakeLilyPond(dict(pdf=None, returncode=1, stderr='x.ly:1: error: boom'))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake, include_path=self.out / 'missing.ily')
        self.assertIsNone(r.pdf_path)
        self.assertEqual((r.outcome, r.stderr), (app.PAGE_START_NO_PDF, 'x.ly:1: error: boom'))

    def test_pass_three_failure_ships_pass_two(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar=TWO_PAGES_MOVED),
                            dict(pdf=b'partial', raise_timeout=True))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass), (3, app.PAGE_START_FELL_BACK, 2))
        self.assertEqual(r.pdf_path, self.pdf(2))

    def test_later_pass_skipped_under_five_seconds_left(self):
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake, total_budget=4.9)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual((r.passes, r.outcome, r.shipped_pass), (1, app.PAGE_START_FELL_BACK, 1))
        self.assertIn('budget left for pass 2; shipping pass 1', r.detail)
        # The warning says what happened once.
        warning = next(l for l in buf.getvalue().splitlines() if 'page-start song:' in l)
        self.assertEqual(warning.count('shipping'), 1)
        self.assertEqual(warning.count('pass 2'), 1)

    def test_budget_counts_pass_one_elapsed(self):
        """Pass two's timeout is the 90s total minus what pass one used."""
        # Start, then 50s used by pass one; any further reads repeat the last value.
        clock = itertools.chain([1000.0, 1050.0], itertools.repeat(1060.0))
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                            dict(pdf=b'p2', sidecar=TWO_PAGES))
        with patch.object(app.time, 'monotonic', lambda: next(clock)), \
             patch('sys.stdout', io.StringIO()):
            self.compile(fake)
        self.assertEqual(fake.calls[1][1]['timeout'], 40.0)

    def test_pass_one_timeout_propagates(self):
        fake = FakeLilyPond(dict(pdf=None, raise_timeout=True))
        with self.assertRaises(subprocess.TimeoutExpired):
            self.compile(fake)

    def test_pass_one_without_pdf_retries_plain_then_returns_none(self):
        fake = FakeLilyPond(dict(pdf=None, sidecar=None, returncode=1, stderr='with include: boom'),
                            dict(pdf=None, returncode=1, stderr='x.ly:1: error: boom'))
        buf = io.StringIO()
        with patch('sys.stdout', buf):
            r = self.compile(fake)
        self.assertEqual(len(fake.calls), 2)
        self.assertNotIn('-dinclude-settings', ' '.join(fake.calls[1][0]))
        self.assertIsNone(r.pdf_path)
        self.assertEqual(r.stderr, 'x.ly:1: error: boom')  # the retry's, as the 500 shows
        self.assertEqual(r.outcome, app.PAGE_START_NO_PDF)
        self.assertIn('page-start song: pass 1 with the page-start include wrote no PDF', buf.getvalue())

    def test_pass_one_without_pdf_retry_succeeds_without_include(self):
        fake = FakeLilyPond(dict(pdf=None, sidecar=None, returncode=1),
                            dict(pdf=b'plain'))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        cmd, kwargs, _ = fake.calls[1]
        self.assertEqual(cmd, ['lilypond', '-o', str(self.out / 'song-aaaaaaaa'), str(self.wrapper)])
        self.assertEqual(kwargs['timeout'], 60)
        self.assertEqual((r.outcome, r.pdf_path, r.transient),
                         (app.PAGE_START_WITHOUT_INCLUDE, self.pdf(1), False))
        self.assertEqual(self.pdf(1).read_bytes(), b'plain')

    def test_transient_flag(self):
        """Only a later-pass timeout, budget skip or exception is transient;
        a bad sidecar or a later pass with no PDF is deterministic."""
        class Boom(FakeLilyPond):
            def run(self, cmd, **kwargs):
                if len(self.calls) == 1:
                    self.calls.append((cmd, kwargs, None))
                    raise RuntimeError('unexpected')
                return super().run(cmd, **kwargs)

        cases = [
            ('timeout', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                     dict(pdf=b'x', raise_timeout=True)), {}, True),
            ('budget', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES)),
             {'total_budget': 4.9}, True),
            ('exception', Boom(dict(pdf=b'p1', sidecar=TWO_PAGES)), {}, True),
            ('bad sidecar p1', FakeLilyPond(dict(pdf=b'p1', sidecar='junk')), {}, False),
            ('bad sidecar p2', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                            dict(pdf=b'p2', sidecar='junk')), {}, False),
            ('no pdf p2', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                       dict(pdf=None, sidecar=TWO_PAGES)), {}, False),
            ('converged', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                       dict(pdf=b'p2', sidecar=TWO_PAGES)), {}, False),
        ]
        for name, fake, kwargs, transient in cases:
            with self.subTest(name):
                with patch('sys.stdout', io.StringIO()):
                    r = self.compile(fake, **kwargs)
                self.assertEqual(r.transient, transient, r)
                if transient:
                    self.assertEqual((r.outcome, r.shipped_pass), (app.PAGE_START_FELL_BACK, 1))

    # --- #650 item 5: environment failures are transient -------------------

    def test_settings_write_failure_is_transient(self):
        """A settings file that cannot be written is the environment (disk,
        permissions), not the chart: the without-include PDF is transient."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES))
        real_write_text = Path.write_text

        def failing_write_text(path, *a, **k):
            if path.name.endswith('.pagestart-settings.ly'):
                raise OSError(28, 'No space left on device', str(path))
            return real_write_text(path, *a, **k)

        with patch.object(Path, 'write_text', failing_write_text), patch('sys.stdout', io.StringIO()):
            r = self.compile(fake)
        self.assertEqual((r.outcome, r.pdf_path, r.transient),
                         (app.PAGE_START_WITHOUT_INCLUDE, self.pdf(1), True))

    def test_missing_include_stays_deterministic(self):
        """A missing include file is packaging: it will be missing next time too."""
        fake = FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES))
        with patch('sys.stdout', io.StringIO()):
            r = self.compile(fake, include_path=self.out / 'nope' / 'page-start-clef-key.ily')
        self.assertEqual((r.outcome, r.transient), (app.PAGE_START_WITHOUT_INCLUDE, False))

    def test_missing_sidecar_after_a_pass_with_a_pdf_is_transient(self):
        cases = [
            ('pass 1', FakeLilyPond(dict(pdf=b'p1', sidecar=None)), 1),
            ('pass 2', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                    dict(pdf=b'p2', sidecar=None)), 2),
        ]
        for name, fake, shipped in cases:
            with self.subTest(name):
                with patch('sys.stdout', io.StringIO()):
                    r = self.compile(fake)
                self.assertEqual((r.outcome, r.shipped_pass, r.transient),
                                 (app.PAGE_START_FELL_BACK, shipped, True))

    def test_present_but_unparseable_sidecar_stays_deterministic(self):
        cases = [
            ('pass 1 junk', FakeLilyPond(dict(pdf=b'p1', sidecar='junk'))),
            ('pass 1 empty', FakeLilyPond(dict(pdf=b'p1', sidecar=''))),
            ('pass 2 junk', FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                         dict(pdf=b'p2', sidecar='junk'))),
        ]
        for name, fake in cases:
            with self.subTest(name):
                with patch('sys.stdout', io.StringIO()):
                    r = self.compile(fake)
                self.assertEqual((r.outcome, r.transient), (app.PAGE_START_FELL_BACK, False))


class TestCacheStaleReason(unittest.TestCase):
    TARGET = {'include_version': 'v1', 'core_modified': 'abc'}
    BASE = {'includeversion': 'v1', 'coremodified': 'abc'}

    def test_transient_fallback_is_stale(self):
        self.assertEqual(
            app._lilypond_cache_stale_reason(self.TARGET, {**self.BASE, 'pagestarts': 'v1:fell-back-transient'}),
            'page-starts-transient-fallback')

    def test_absent_page_starts_field_is_not_stale(self):
        """Every PDF cached before this feature lacks the field (ruling: no
        whole-cache invalidation through live traffic)."""
        self.assertIsNone(app._lilypond_cache_stale_reason(self.TARGET, dict(self.BASE)))

    def test_every_other_outcome_is_a_hit(self):
        for outcome in ('converged', 'converged-with-extras', 'capped', 'single-page',
                        'without-include', 'fell-back'):
            with self.subTest(outcome):
                self.assertIsNone(app._lilypond_cache_stale_reason(
                    self.TARGET, {**self.BASE, 'pagestarts': f'v1:{outcome}'}))

    # --- #650 item 2: versioned marker ---------------------------------------

    def test_versioned_transient_markers_are_stale(self):
        for value in ('v1:fell-back-transient', 'v1:without-include-transient'):
            with self.subTest(value):
                self.assertEqual(
                    app._lilypond_cache_stale_reason(self.TARGET, {**self.BASE, 'pagestarts': value}),
                    'page-starts-transient-fallback')

    def test_unversioned_marker_is_stale_once(self):
        """Ruling 2026-10-22: a marker with no version predates the version
        and recompiles once (the upload then writes a v1 marker). The bare
        pre-#651 `fell-back-transient` is covered here, not by the transient
        rule: the version check runs first."""
        for value in ('converged', 'single-page', 'fell-back', 'fell-back-transient'):
            with self.subTest(value):
                reason = app._lilypond_cache_stale_reason(
                    self.TARGET, {**self.BASE, 'pagestarts': value})
                self.assertEqual(reason, f"pageStarts marker {value!r} is not version v1")

    def test_other_marker_version_is_stale_once(self):
        for value in ('v0:converged', 'v2:converged', 'v9:fell-back-transient', 'V1:converged'):
            with self.subTest(value):
                reason = app._lilypond_cache_stale_reason(
                    self.TARGET, {**self.BASE, 'pagestarts': value})
                self.assertEqual(reason, f"pageStarts marker {value!r} is not version v1")

    def test_marker_version_constant_is_the_one_written(self):
        self.assertEqual(app.PAGE_STARTS_MARKER_VERSION, 'v1')
        self.assertTrue(app._page_starts_marker('converged', False).startswith('v1:'))

    # --- #650 item 1: bounded transient re-render ----------------------------

    def test_transient_entry_is_stale_only_while_attempts_remain(self):
        for attempts, stale in ((None, True), ('1', True), ('2', True),
                                ('3', False), ('7', False), ('junk', True)):
            with self.subTest(attempts=attempts):
                meta = {**self.BASE, 'pagestarts': 'v1:fell-back-transient'}
                if attempts is not None:
                    meta['pagestartsattempts'] = attempts
                reason = app._lilypond_cache_stale_reason(self.TARGET, meta)
                if stale:
                    self.assertEqual(reason, 'page-starts-transient-fallback')
                else:
                    self.assertIsNone(reason)

    # --- Ruling 2026-10-22 (#650 item 1): a transient entry also expires on time

    FIRST = '2026-10-21T10:00:00Z'
    FIRST_EPOCH = datetime(2026, 10, 21, 10, 0, tzinfo=timezone.utc).timestamp()

    def test_transient_entry_expires_24_hours_after_its_first_attempt(self):
        meta = {**self.BASE, 'pagestarts': 'v1:fell-back-transient',
                'pagestartsattempts': '1', 'pagestartsfirstattempt': self.FIRST}
        for elapsed, stale in ((0, True), (23 * 3600 + 59 * 60, True),
                               (24 * 3600, False), (3 * 86400, False)):
            with self.subTest(elapsed=elapsed):
                reason = app._lilypond_cache_stale_reason(self.TARGET, meta,
                                                          now=self.FIRST_EPOCH + elapsed)
                if stale:
                    self.assertEqual(reason, 'page-starts-transient-fallback')
                else:
                    self.assertIsNone(reason)

    def test_attempt_cap_and_time_window_whichever_first(self):
        meta = {**self.BASE, 'pagestarts': 'v1:fell-back-transient',
                'pagestartsattempts': '3', 'pagestartsfirstattempt': self.FIRST}
        # Three attempts inside the window: accepted on the count alone.
        self.assertIsNone(app._lilypond_cache_stale_reason(self.TARGET, meta,
                                                           now=self.FIRST_EPOCH + 60))

    def test_transient_entry_without_a_first_attempt_time_relies_on_the_count(self):
        # Entries written before the time stamp existed (#651 code) carry a
        # count only; they stay governed by the count until their next
        # transient upload stamps a first-attempt time.
        for first in (None, 'junk', '2026-10-21'):
            with self.subTest(first=first):
                meta = {**self.BASE, 'pagestarts': 'v1:fell-back-transient',
                        'pagestartsattempts': '1'}
                if first is not None:
                    meta['pagestartsfirstattempt'] = first
                self.assertEqual(
                    app._lilypond_cache_stale_reason(self.TARGET, meta, now=self.FIRST_EPOCH + 10 * 86400),
                    'page-starts-transient-fallback')

    def test_transient_window_is_24_hours(self):
        self.assertEqual(app.PAGE_STARTS_TRANSIENT_WINDOW_S, 24 * 3600)

    # --- #647: the coreModified stamp ---------------------------------------

    def test_core_modified_equal_is_a_hit_and_different_is_stale(self):
        self.assertIsNone(app._lilypond_cache_stale_reason(self.TARGET, dict(self.BASE)))
        self.assertEqual(
            app._lilypond_cache_stale_reason(self.TARGET, {**self.BASE, 'coremodified': 'old'}),
            'core_modified old != abc')

    def test_cached_object_without_core_stamp_is_stale(self):
        """It predates the stamp, so it recompiles once; the upload then writes it."""
        meta = {k: v for k, v in self.BASE.items() if k != 'coremodified'}
        self.assertEqual(app._lilypond_cache_stale_reason(self.TARGET, meta),
                         'core_modified missing on cached object (catalog abc)')

    def test_catalog_without_core_modified_serves_the_cache_and_logs_once(self):
        """A catalog entry with no core_modified is a catalog defect, not a cache
        one: serve the cached PDF and say so once per process per song."""
        target = {'include_version': 'v1', 'core_modified': None, 'song_title': 'Unstamped Tune',
                  'song_id': 'song-123'}
        for meta in (dict(self.BASE), {'includeversion': 'v1'}):
            with self.subTest(meta=meta), \
                    patch.object(app, '_CORE_MODIFIED_MISSING_LOGGED', set()), \
                    patch.object(app, 'log_event') as log_event:
                self.assertIsNone(app._lilypond_cache_stale_reason(target, meta))
                self.assertIsNone(app._lilypond_cache_stale_reason(target, meta))
                log_event.assert_called_once_with(
                    'catalog_core_modified_missing', level='warning',
                    song_id='song-123', title='Unstamped Tune')

    def test_cache_target_carries_the_song_id_for_that_log(self):
        song_meta = {'fmt': 'standard', 'core_files': ['tune.ly'], 'available_params': set(),
                     'available_options': None, 'core_modified': None, 'source': 'standard',
                     'song_doc': {'songID': 'song-123'}}
        args = {'song_title': 'Unstamped Tune', 'concert_key': 'c', 'transposition': 'C',
                'clef': 'treble', 'instrument_label': None, 'octave_offset': 0,
                'octave_offset_provided': True, 'wrapper_params': {}}
        target = app._compute_lilypond_cache_target(args, song_meta)
        self.assertEqual(target['song_id'], 'song-123')


class TestGenerateEndpointPasses(_CompilePathHarness):
    """The generate route ships the chosen pass's PDF and cleans every pass's
    scratch file (per-pass PDFs, settings files, sidecars)."""

    def test_pass_two_pdf_is_uploaded_and_scratch_cleaned(self):
        fake = FakeLilyPond(dict(pdf=b'%PDF pass1', sidecar=TWO_PAGES),
                            dict(pdf=b'%PDF pass2', sidecar=TWO_PAGES))
        uploaded = {}

        def capture_upload(path, bucket, key, ExtraArgs=None):
            uploaded['bytes'] = Path(path).read_bytes()
            uploaded['key'] = key

        def mock_factory(*a, **k):
            # The harness builds its S3 mock with test_generate_endpoint's
            # MagicMock; record the uploaded bytes before cleanup deletes them.
            m = MagicMock(*a, **k)
            m.upload_file.side_effect = capture_upload
            return m

        with patch('test_generate_endpoint.MagicMock', side_effect=mock_factory):
            resp, _, out = self._post(fake, nonces=('aaaaaaaa',), capture_stdout=True)

        self.assertEqual(resp.status_code, 200, json.loads(resp.data))
        self.assertEqual(uploaded['bytes'], b'%PDF pass2')
        self.assertEqual(uploaded['key'], f'generated/{self.FILE_BASE}.pdf')
        self.assertEqual(self._names(), [])
        self.assertIn(f'PAGE_START file_base={self.FILE_BASE} passes=2 outcome=converged', out)

    def test_include_temp_sidecar_is_cleaned(self):
        """#650 item 4: a report cut short leaves <sidecar>.tmp, not the
        sidecar (missing -> transient fallback); cleanup removes the temp."""
        fake = FakeLilyPond(dict(pdf=b'%PDF pass1', sidecar=TWO_PAGES),
                            dict(pdf=b'%PDF pass2', partial_tmp='pages 2\n'))
        resp, _, _ = self._post(fake, nonces=('aaaaaaaa',))
        self.assertEqual(resp.status_code, 200, json.loads(resp.data))
        self.assertEqual(self._names(), [])

    def test_local_fallback_serves_the_chosen_pass(self):
        fake = FakeLilyPond(dict(pdf=b'%PDF pass1', sidecar=TWO_PAGES),
                            dict(pdf=b'%PDF pass2', sidecar=TWO_PAGES))
        resp, _, _ = self._post(fake, nonces=('aaaaaaaa',), s3=False)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(self._names(), [f'{self.FILE_BASE}-aaaaaaaa.pdf'])
        self.assertEqual((self.generated / f'{self.FILE_BASE}-aaaaaaaa.pdf').read_bytes(),
                         b'%PDF pass2')

    def _uploaded_page_starts(self, fake, head_metadata=None):
        """Upload metadata of one generate. head_metadata=None: HEAD misses
        (404); otherwise HEAD returns that (S3-lowercased) metadata."""
        class _Head:
            side_effect = None  # _post assigns its 404 here; ignored

            def __call__(self, **kwargs):
                return {'Metadata': dict(head_metadata)}

        def mock_factory(*a, **k):
            m = MagicMock(*a, **k)
            if head_metadata is not None:
                m.head_object = _Head()
            return m

        with patch('test_generate_endpoint.MagicMock', side_effect=mock_factory):
            resp, s3, _ = self._post(fake, nonces=('aaaaaaaa',))
        self.assertEqual(resp.status_code, 200, json.loads(resp.data))
        s3.upload_file.assert_called_once()
        return s3.upload_file.call_args.kwargs['ExtraArgs']['Metadata']

    def test_upload_metadata_records_the_outcome(self):
        cases = [
            ('v1:converged', (dict(pdf=b'p1', sidecar=TWO_PAGES), dict(pdf=b'p2', sidecar=TWO_PAGES))),
            ('v1:single-page', (dict(pdf=b'p1', sidecar=ONE_PAGE),)),
            ('v1:capped', (dict(pdf=b'p1', sidecar='pages 3\n33 0 1\n73 0 1\nend\n'),
                           dict(pdf=b'p2', sidecar='pages 3\n33 0 1\n69 0 1\nend\n'),
                           dict(pdf=b'p3', sidecar='pages 3\n33 0 1\n71 0 1\nend\n'))),
            # Deterministic fallbacks cache normally.
            ('v1:fell-back', (dict(pdf=b'p1', sidecar='junk'),)),
            ('v1:fell-back', (dict(pdf=b'p1', sidecar=TWO_PAGES), dict(pdf=None, sidecar=TWO_PAGES))),
            # Transient ones are marked so the next request re-renders.
            ('v1:fell-back-transient', (dict(pdf=b'p1', sidecar=TWO_PAGES),
                                        dict(pdf=b'x', raise_timeout=True))),
        ]
        for expected, passes in cases:
            with self.subTest(expected=expected, passes=len(passes)):
                with patch('sys.stdout', io.StringIO()):
                    meta = self._uploaded_page_starts(FakeLilyPond(*passes))
                self.assertEqual(meta['pageStarts'], expected)
                # The existing cache fields are still written alongside it.
                self.assertEqual(meta['includeVersion'], 'v1')
                self.assertEqual(meta['coreModified'], 'abc123')
                # Only a transient outcome carries the attempt counter.
                if expected.endswith('-transient'):
                    self.assertEqual(meta['pageStartsAttempts'], '1')
                else:
                    self.assertNotIn('pageStartsAttempts', meta)

    def test_upload_metadata_without_include(self):
        with patch.object(app, 'PAGE_START_INCLUDE', self.generated / 'missing.ily'), \
             patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(dict(pdf=b'plain')))
        self.assertEqual(meta['pageStarts'], 'v1:without-include')
        self.assertNotIn('pageStartsAttempts', meta)

    def test_upload_metadata_settings_write_failure_is_transient(self):
        real_write_text = Path.write_text

        def failing_write_text(path, *a, **k):
            if path.name.endswith('.pagestart-settings.ly'):
                raise OSError(28, 'No space left on device', str(path))
            return real_write_text(path, *a, **k)

        with patch.object(Path, 'write_text', failing_write_text), \
             patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(dict(pdf=b'plain')))
        self.assertEqual(meta['pageStarts'], 'v1:without-include-transient')
        self.assertEqual(meta['pageStartsAttempts'], '1')

    def test_transient_attempts_count_up_from_the_stale_entry(self):
        """#650 item 1: each transient re-render records previous attempts + 1;
        once the count reaches the cap the entry is a hit, so a chart whose
        later passes always time out stops re-rendering on every request."""
        timeout = (dict(pdf=b'p1', sidecar=TWO_PAGES), dict(pdf=b'x', raise_timeout=True))
        target = {'include_version': 'v1', 'core_modified': 'abc123'}
        cases = [
            # pre-#651 entry: unversioned, so stale for its version, not for
            # being transient (ruling 2026-10-22, item 2): the count starts over.
            ({'includeversion': 'v1', 'coremodified': 'abc123',
              'pagestarts': 'fell-back-transient'}, '1', True),
            ({'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-10-22',
              'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '1'}, '2', True),
            ({'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-10-22',
              'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '2'}, '3', False),
            # Stale for another reason (includeVersion moved): the count starts over.
            ({'includeversion': 'v0', 'coremodified': 'abc123',
              'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '2'}, '1', True),
        ]
        for head, expected, still_stale in cases:
            with self.subTest(head=head):
                with patch('sys.stdout', io.StringIO()):
                    meta = self._uploaded_page_starts(FakeLilyPond(*timeout), head_metadata=head)
                self.assertEqual(meta['pageStarts'], 'v1:fell-back-transient')
                self.assertEqual(meta['pageStartsAttempts'], expected)
                reason = app._lilypond_cache_stale_reason(
                    target, {k.lower(): v for k, v in meta.items()})
                self.assertEqual(reason is not None, still_stale, reason)

    # --- Ruling 2026-10-22 (#650 item 1): first-attempt time in the metadata

    NOW_ISO = '2026-10-22T18:00:00Z'
    NOW = datetime(2026, 10, 22, 18, 0, tzinfo=timezone.utc).timestamp()
    TIMEOUT_PASSES = (dict(pdf=b'p1', sidecar=TWO_PAGES), dict(pdf=b'x', raise_timeout=True))

    def _generate_with_head(self, fake, head_metadata):
        """One generate whose HEAD returns `head_metadata` (S3-lowercased);
        returns (response, s3 mock)."""
        class _Head:
            side_effect = None

            def __call__(self, **kwargs):
                return {'Metadata': dict(head_metadata)}

        def mock_factory(*a, **k):
            m = MagicMock(*a, **k)
            m.head_object = _Head()
            return m

        with patch('test_generate_endpoint.MagicMock', side_effect=mock_factory), \
             patch('sys.stdout', io.StringIO()):
            resp, s3, _ = self._post(fake, nonces=('aaaaaaaa',))
        return resp, s3

    def test_transient_upload_stamps_the_first_attempt_time(self):
        with patch.object(app, '_page_starts_now', return_value=self.NOW), \
             patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(*self.TIMEOUT_PASSES))
        self.assertEqual(meta['pageStarts'], 'v1:fell-back-transient')
        self.assertEqual(meta['pageStartsAttempts'], '1')
        self.assertEqual(meta['pageStartsFirstAttempt'], self.NOW_ISO)

    def test_deterministic_upload_carries_no_first_attempt_time(self):
        with patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES),
                                                           dict(pdf=b'p2', sidecar=TWO_PAGES)))
        self.assertEqual(meta['pageStarts'], 'v1:converged')
        self.assertNotIn('pageStartsFirstAttempt', meta)

    def test_transient_re_render_carries_the_first_attempt_time_forward(self):
        head = {'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-10-22',
                'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '1',
                'pagestartsfirstattempt': '2026-10-22T06:00:00Z'}  # 12 h before NOW
        with patch.object(app, '_page_starts_now', return_value=self.NOW), \
             patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(*self.TIMEOUT_PASSES), head_metadata=head)
        self.assertEqual(meta['pageStartsAttempts'], '2')
        self.assertEqual(meta['pageStartsFirstAttempt'], '2026-10-22T06:00:00Z')

    def test_transient_entry_without_a_time_gets_one_on_its_next_upload(self):
        head = {'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-10-22',
                'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '1'}
        with patch.object(app, '_page_starts_now', return_value=self.NOW), \
             patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(*self.TIMEOUT_PASSES), head_metadata=head)
        self.assertEqual(meta['pageStartsAttempts'], '2')
        self.assertEqual(meta['pageStartsFirstAttempt'], self.NOW_ISO)

    def test_stale_for_another_reason_restarts_the_clock(self):
        head = {'includeversion': 'v0', 'coremodified': 'abc123',
                'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '2',
                'pagestartsfirstattempt': '2026-10-01T00:00:00Z'}
        with patch.object(app, '_page_starts_now', return_value=self.NOW), \
             patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(FakeLilyPond(*self.TIMEOUT_PASSES), head_metadata=head)
        self.assertEqual(meta['pageStartsAttempts'], '1')
        self.assertEqual(meta['pageStartsFirstAttempt'], self.NOW_ISO)

    def test_transient_entry_past_24_hours_is_served_from_the_cache(self):
        head = {'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-10-22',
                'pagestarts': 'v1:fell-back-transient', 'pagestartsattempts': '1',
                'pagestartsfirstattempt': '2026-10-21T17:00:00Z'}  # 25 h before NOW
        with patch.object(app, '_page_starts_now', return_value=self.NOW):
            resp, s3 = self._generate_with_head(FakeLilyPond(*self.TIMEOUT_PASSES), head)
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(json.loads(resp.data)['cached'])
        s3.upload_file.assert_not_called()

    def test_unversioned_marker_recompiles_once_then_hits(self):
        """Ruling 2026-10-22 (#650 item 2): one recompile writes the v1
        marker, after which the entry is an ordinary hit."""
        head = {'includeversion': 'v1', 'coremodified': 'abc123', 'pagestarts': 'converged'}
        with patch('sys.stdout', io.StringIO()):
            meta = self._uploaded_page_starts(
                FakeLilyPond(dict(pdf=b'p1', sidecar=TWO_PAGES), dict(pdf=b'p2', sidecar=TWO_PAGES)),
                head_metadata=head)
        self.assertEqual(meta['pageStarts'], 'v1:converged')
        target = {'include_version': 'v1', 'core_modified': 'abc123'}
        self.assertIsNone(app._lilypond_cache_stale_reason(
            target, {k.lower(): v for k, v in meta.items()}))

    def test_pass_two_timeout_still_succeeds_with_pass_one(self):
        fake = FakeLilyPond(dict(pdf=b'%PDF pass1', sidecar=TWO_PAGES),
                            dict(pdf=b'partial', raise_timeout=True))
        resp, _, _ = self._post(fake, nonces=('aaaaaaaa',), s3=False)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual((self.generated / f'{self.FILE_BASE}-aaaaaaaa.pdf').read_bytes(),
                         b'%PDF pass1')
        self.assertEqual(self._names(), [f'{self.FILE_BASE}-aaaaaaaa.pdf'])


# ---------------------------------------------------------------------------
# Real LilyPond
# ---------------------------------------------------------------------------

SOURCES = Path(os.environ.get('MUSICFORGE_SOURCES_DIR') or REPO / 'lilypond-data')

real_lilypond = pytest.mark.skipif(
    shutil.which('lilypond') is None or not (SOURCES / 'Core').is_dir(),
    reason='needs lilypond on PATH and a sources root with Core/ '
           '($MUSICFORGE_SOURCES_DIR or lilypond-data)',
)

# Task 1's verified multi-page cores: (core, wrapper key, page, expected key accidentals)
MULTI_PAGE = [
    ('Last Thing I Needed - Ly Core - E.ly', 'e', 2, {'accidentals.sharp': 4}),
    ('Last Thing I Needed - Ly Core - E.ly', 'e', 4, {'accidentals.sharp': 4}),
    ('While My Guitar Gently Weeps - Ly Core - Am.ly', 'a', 2, {}),
    ("It's All Right With Me - Ly Core - Eb.ly", 'ef', 2, {'accidentals.flat': 3}),
]
SINGLE_PAGE = ('Blue Bossa - Ly Core - Cm.ly', 'c')


@pytest.fixture
def sources_tree(tmp_path):
    """A throwaway sources root shaped like the app's: Core/ and Include/
    link to the real sources (read-only), Generated/ is ours."""
    for name in ('Core', 'Include'):
        (tmp_path / name).symlink_to(SOURCES / name, target_is_directory=True)
    (tmp_path / 'Generated').mkdir()
    return tmp_path


def _write_wrapper(tree, core, key, name):
    path = tree / 'Generated' / f'{name}.ly'
    path.write_text(app.generate_wrapper_content(core, key, 'treble'))
    return path


def _compile(tree, core, key, name):
    wrapper = _write_wrapper(tree, core, key, name)
    return app.compile_lilypond_with_page_starts(
        wrapper, tree / 'Generated', name, tree, file_base=name)


def _emmentaler_glyphs(doc, page):
    """[(glyph name, x, y)] for every Emmentaler glyph drawn on the page.

    Text extraction gives 0x0 for music glyphs; the embedded CFF subset keeps
    LilyPond's glyph names, so gid -> name comes from its charset."""
    from fontTools.cffLib import CFFFontSet
    charsets = {}
    for f in page.get_fonts(full=True):
        xref, base = f[0], f[3]
        if 'Emmentaler' in base:
            buf = doc.extract_font(xref)[3]
            cff = CFFFontSet()
            cff.decompile(io.BytesIO(buf), None)
            charsets[base.split('+')[-1]] = cff[cff.fontNames[0]].charset
    out = []
    for span in page.get_texttrace():
        cs = charsets.get(span['font'])
        if cs:
            for (_u, gid, (x, y), _bb) in span['chars']:
                out.append((cs[gid], x, y))
    return out


def _first_staff(page):
    """(top y, bottom y, left x) of the page's first five-line staff."""
    lines = [d['rect'] for d in page.get_drawings()
             if d['rect'].width > 200 and d['rect'].height < 1.5]
    ys = sorted({round(r.y0, 1) for r in lines})
    staff = [ys[0]]
    for y in ys[1:]:
        if y - staff[-1] > 7 or len(staff) == 5:
            break
        staff.append(y)
    x0 = min(r.x0 for r in lines if staff[0] - 0.5 <= r.y0 <= staff[-1] + 0.5)
    return staff[0], staff[-1], x0


def top_of_page(pdf, pageno):
    """(clef glyph names, {accidental: count}) at the start of the page's first staff."""
    import fitz
    doc = fitz.open(str(pdf))
    page = doc[pageno - 1]
    top, bot, x0 = _first_staff(page)
    glyphs = [g for g in _emmentaler_glyphs(doc, page) if top - 12 <= g[2] <= bot + 12]
    clefs = [(n, x) for (n, x, _y) in glyphs if n.startswith('clefs.') and x < x0 + 30]
    start = max([x for (_n, x) in clefs], default=x0)
    first_music_x = min(x for (n, x, _y) in glyphs
                        if n.startswith(('noteheads.', 'rests.')) and x > start)
    acc = {}
    for (n, x, _y) in glyphs:
        if n in ('accidentals.sharp', 'accidentals.flat') and start < x < first_music_x:
            acc[n] = acc.get(n, 0) + 1
    return [n for (n, _x) in clefs], acc


def _raster(pdf):
    import fitz
    doc = fitz.open(str(pdf))
    return [p.get_pixmap(dpi=100).samples for p in doc]


@real_lilypond
@pytest.mark.parametrize('core,key,page,expected_acc', MULTI_PAGE,
                         ids=[f'{c.split(" - ")[0]}-p{p}' for c, _k, p, _a in MULTI_PAGE])
def test_multi_page_chart_gets_clef_and_key_at_page_top(sources_tree, core, key, page, expected_acc):
    pytest.importorskip('fontTools')
    r = _compile(sources_tree, core, key, 'chart-aaaaaaaa')
    assert r.outcome == app.PAGE_START_CONVERGED, r
    assert r.shipped_pass >= 2
    clefs, acc = top_of_page(r.pdf_path, page)
    assert clefs == ['clefs.G'], (clefs, acc)
    assert acc == expected_acc
    # Pass one (no location list) has no clef there: the pass made the difference.
    pass_one = sources_tree / 'Generated' / 'chart-aaaaaaaa.pdf'
    assert top_of_page(pass_one, page)[0] == []


@real_lilypond
def test_include_writes_a_complete_sidecar_by_rename(sources_tree):
    """#650 item 4: the report ends with `end` and is renamed into place, so
    no temp file is left beside it and a cut-short write is never visible
    under the final name."""
    core, key = MULTI_PAGE[0][:2]
    r = _compile(sources_tree, core, key, 'chart-aaaaaaaa')
    generated = sources_tree / 'Generated'
    for n in range(1, r.passes + 1):
        sidecar = generated / f'chart-aaaaaaaa.pass{n}.pagestarts'
        lines = sidecar.read_text().splitlines()
        assert lines[0] == 'pages 4' and lines[-1] == 'end', lines
        # Exactly pages-1 page lines (a `none` for a page without music), so
        # a short file can only be a report cut short (ruled 2026-10-22).
        assert len(lines) == 2 + 3, lines
    assert not list(generated.glob('*.tmp')), sorted(p.name for p in generated.iterdir())


@real_lilypond
def test_ordinary_multi_page_chart_still_stops_at_pass_two(sources_tree):
    """#650 item 3's pruning pass costs nothing when pass two is exact."""
    core, key = MULTI_PAGE[0][:2]
    r = _compile(sources_tree, core, key, 'chart-aaaaaaaa')
    assert (r.passes, r.outcome, r.shipped_pass) == (2, app.PAGE_START_CONVERGED, 2), r


GABY_GLIDE = ('Gaby Glide Bass Line - Ly Core - F.ly', 'f')


@real_lilypond
def test_oscillating_chart_ships_every_page_with_clef_and_key(sources_tree):
    """Gaby Glide oscillates: forcing {33, 73} moves page 3 to bar 69 and
    forcing {33, 69} moves it back to 73; only the union {33, 69, 73} is
    stable, and it reports {33, 69}. The union pass ships (bar 73 keeps a
    forced clef+key mid-page, labelled converged-with-extras) rather than a
    PDF whose page 3 starts without one."""
    pytest.importorskip('fontTools')
    import fitz
    r = _compile(sources_tree, *GABY_GLIDE, 'gaby-aaaaaaaa')
    assert (r.passes, r.outcome, r.shipped_pass, r.pages) == \
        (3, app.PAGE_START_CONVERGED_WITH_EXTRAS, 3, 3), r
    for page in range(2, len(fitz.open(str(r.pdf_path))) + 1):
        assert top_of_page(r.pdf_path, page) == (['clefs.G'], {'accidentals.flat': 1}), page


@real_lilypond
def test_single_page_chart_compiles_exactly_once(sources_tree):
    calls = []
    real_run = subprocess.run

    def counting_run(cmd, **kwargs):
        calls.append(cmd)
        return real_run(cmd, **kwargs)

    fake = SimpleNamespace(run=counting_run, TimeoutExpired=subprocess.TimeoutExpired)
    with patch.object(app, 'subprocess', fake):
        r = _compile(sources_tree, *SINGLE_PAGE, 'bossa-aaaaaaaa')
    assert len(calls) == 1
    assert (r.passes, r.outcome, r.pages) == (1, app.PAGE_START_SINGLE_PAGE, 1)
    assert r.pdf_path.exists()


@real_lilypond
def test_pass_one_is_pixel_identical_to_a_compile_without_the_include(sources_tree):
    """Today's command line (no -dinclude-settings) against the helper's pass one."""
    core, key = MULTI_PAGE[0][:2]
    wrapper = _write_wrapper(sources_tree, core, key, 'today-aaaaaaaa')
    subprocess.run(['lilypond', '-o', 'Generated/today-aaaaaaaa', 'Generated/today-aaaaaaaa.ly'],
                   cwd=str(sources_tree), capture_output=True, text=True, timeout=60, check=True)
    r = _compile(sources_tree, core, key, 'chart-aaaaaaaa')
    assert r.shipped_pass >= 2
    today = _raster(wrapper.with_suffix('.pdf'))
    pass_one = _raster(sources_tree / 'Generated' / 'chart-aaaaaaaa.pdf')
    assert len(today) == 4
    assert today == pass_one
    # Pass two leaves page one alone too.
    assert _raster(r.pdf_path)[0] == today[0]
