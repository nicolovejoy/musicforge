"""Tests for the chart-sources root resolver (lilypond_sources.py).

The resolver is the single decision point for where the S3 sync writes Eric's
Core/ + Include/ and where LilyPond compiles from. Production must keep
resolving to plain `lilypond-data`; a laptop, where that directory is the
submodule checkout, must resolve somewhere git-ignored instead.
"""

import os
import unittest
from unittest import mock
from pathlib import Path
from tempfile import TemporaryDirectory

import lilypond_sources
from lilypond_sources import (
    LOCAL_SOURCES_DIR,
    PINNED_SOURCES_DIR,
    SOURCES_DIR_ENV,
    etag_marker_path,
    is_git_checkout,
    resolve_sources_root,
    seed_sources_root,
)


def resolve(env=None, pinned='lilypond-data', scratch='.scratch', checkout=False):
    return resolve_sources_root(
        env if env is not None else {},
        pinned_dir=Path(pinned),
        scratch_dir=Path(scratch),
        pinned_is_git_checkout=checkout,
    )


class ResolveSourcesRootTests(unittest.TestCase):
    """One decision point: env override, then git-checkout, then today."""

    def test_production_shape_resolves_to_the_pinned_dir_unchanged(self):
        # No override, no .git inside /app/lilypond-data (the image COPYs two
        # Wrappers JSON files and mkdirs Generated — it never copies .git).
        self.assertEqual(resolve(), Path('lilypond-data'))
        self.assertEqual(str(resolve()), 'lilypond-data')

    def test_git_checkout_resolves_to_the_scratch_dir(self):
        self.assertEqual(resolve(checkout=True), Path('.scratch'))

    def test_env_override_wins_over_a_git_checkout(self):
        env = {SOURCES_DIR_ENV: '/elsewhere/sources'}
        self.assertEqual(resolve(env=env, checkout=True), Path('/elsewhere/sources'))

    def test_env_override_wins_over_the_pinned_default(self):
        env = {SOURCES_DIR_ENV: '/elsewhere/sources'}
        self.assertEqual(resolve(env=env, checkout=False), Path('/elsewhere/sources'))

    def test_blank_or_whitespace_override_is_ignored(self):
        for blank in ('', '   ', '\n'):
            with self.subTest(blank=repr(blank)):
                self.assertEqual(resolve(env={SOURCES_DIR_ENV: blank}), Path('lilypond-data'))
                self.assertEqual(
                    resolve(env={SOURCES_DIR_ENV: blank}, checkout=True), Path('.scratch')
                )

    def test_resolver_reads_nothing_but_its_arguments(self):
        # Pure: an os.environ that sets the override must not leak in.
        with mock.patch.dict(os.environ, {SOURCES_DIR_ENV: '/leaked'}):
            self.assertEqual(resolve(), Path('lilypond-data'))

    def test_defaults_are_the_repo_paths(self):
        self.assertEqual(PINNED_SOURCES_DIR, Path('lilypond-data'))
        self.assertEqual(LOCAL_SOURCES_DIR, Path('.lilypond-sources'))

    def test_scratch_dir_is_one_level_under_the_repo_root(self):
        # Wrappers for custom charts include '../../custom-charts/Core/<file>'
        # from <sources root>/Generated/, so the sources root has to sit
        # exactly one directory below the repo root, as lilypond-data does.
        self.assertEqual(len(LOCAL_SOURCES_DIR.parts), 1)
        self.assertEqual(len(PINNED_SOURCES_DIR.parts), 1)

    def test_scratch_dir_is_git_ignored(self):
        ignore = (Path(__file__).parent.parent / '.gitignore').read_text().splitlines()
        self.assertIn(str(LOCAL_SOURCES_DIR) + '/', [line.strip() for line in ignore])


class IsGitCheckoutTests(unittest.TestCase):
    def test_dot_git_file_counts(self):
        # What a submodule checkout has: a file holding `gitdir: ...`.
        with TemporaryDirectory() as tmp:
            (Path(tmp) / '.git').write_text('gitdir: ../.git/modules/lilypond-data\n')
            self.assertTrue(is_git_checkout(Path(tmp)))

    def test_dot_git_directory_counts(self):
        with TemporaryDirectory() as tmp:
            (Path(tmp) / '.git').mkdir()
            self.assertTrue(is_git_checkout(Path(tmp)))

    def test_plain_directory_does_not(self):
        # What the Docker image has at /app/lilypond-data.
        with TemporaryDirectory() as tmp:
            (Path(tmp) / 'Wrappers').mkdir()
            self.assertFalse(is_git_checkout(Path(tmp)))

    def test_missing_directory_does_not(self):
        self.assertFalse(is_git_checkout(Path('/nonexistent-dir-for-tests')))


class SeedSourcesRootTests(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.pinned = self.root / 'lilypond-data'
        self.scratch = self.root / '.lilypond-sources'
        (self.pinned / 'Core').mkdir(parents=True)
        (self.pinned / 'Include').mkdir(parents=True)
        (self.pinned / 'Core' / 'All of Me - Ly Core - C.ly').write_text('pinned core\n')
        (self.pinned / 'Include' / 'lead-sheets.ily').write_text('pinned include\n')
        self.addCleanup(self._tmp.cleanup)

    def test_seeds_core_and_include_side_by_side(self):
        seeded = seed_sources_root(self.scratch, pinned_dir=self.pinned)
        self.assertEqual(sorted(seeded), ['Core', 'Include'])
        self.assertEqual(
            (self.scratch / 'Core' / 'All of Me - Ly Core - C.ly').read_text(), 'pinned core\n'
        )
        self.assertEqual(
            (self.scratch / 'Include' / 'lead-sheets.ily').read_text(), 'pinned include\n'
        )

    def test_seeded_files_are_copies_not_links(self):
        # The S3 sync extracts over these paths in place; a hardlink or symlink
        # would write straight back into the submodule, which is the whole bug.
        seed_sources_root(self.scratch, pinned_dir=self.pinned)
        copy = self.scratch / 'Core' / 'All of Me - Ly Core - C.ly'
        original = self.pinned / 'Core' / 'All of Me - Ly Core - C.ly'
        self.assertFalse(copy.is_symlink())
        self.assertNotEqual(copy.stat().st_ino, original.stat().st_ino)
        copy.write_text('synced core\n')
        self.assertEqual(original.read_text(), 'pinned core\n')

    def test_existing_scratch_content_is_left_alone(self):
        (self.scratch / 'Core').mkdir(parents=True)
        (self.scratch / 'Core' / 'synced.ly').write_text('from s3\n')
        seeded = seed_sources_root(self.scratch, pinned_dir=self.pinned)
        self.assertEqual(seeded, ['Include'])
        self.assertFalse((self.scratch / 'Core' / 'All of Me - Ly Core - C.ly').exists())
        self.assertEqual((self.scratch / 'Core' / 'synced.ly').read_text(), 'from s3\n')

    def test_missing_pinned_subdir_is_tolerated(self):
        import shutil

        shutil.rmtree(self.pinned / 'Include')
        self.assertEqual(seed_sources_root(self.scratch, pinned_dir=self.pinned), ['Core'])

    def test_uninitialised_submodule_seeds_nothing_but_still_makes_the_root(self):
        import shutil

        shutil.rmtree(self.pinned)
        self.assertEqual(seed_sources_root(self.scratch, pinned_dir=self.pinned), [])
        self.assertTrue(self.scratch.is_dir())

    def test_seeding_into_the_pinned_dir_itself_is_a_no_op(self):
        # Production resolves to the pinned dir; seeding must never copy a
        # directory onto itself there.
        self.assertEqual(seed_sources_root(self.pinned, pinned_dir=self.pinned), [])
        self.assertEqual(
            (self.pinned / 'Core' / 'All of Me - Ly Core - C.ly').read_text(), 'pinned core\n'
        )


class EtagMarkerTests(unittest.TestCase):
    def test_marker_lives_in_whatever_root_was_resolved(self):
        self.assertEqual(
            etag_marker_path(Path('.lilypond-sources')), Path('.lilypond-sources/.sources-etag')
        )
        self.assertEqual(
            etag_marker_path(Path('lilypond-data')), Path('lilypond-data/.sources-etag')
        )

    def test_marker_name_is_unchanged_from_the_pre_split_backend(self):
        self.assertEqual(lilypond_sources.ETAG_MARKER_NAME, '.sources-etag')


if __name__ == '__main__':
    unittest.main()
