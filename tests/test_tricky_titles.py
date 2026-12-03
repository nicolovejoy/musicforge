"""Regression tests for song titles with hazardous punctuation.

Song identity is the title string (CLAUDE.md), so a title has to survive
slugification into an S3 object key and a round trip through the generate
request validator. Accented letters, leading apostrophes, curly quotes, slashes
and question marks are the classes that have historically caused trouble.

The troublemaker list lives in tests/fixtures/tricky-titles.json and is shared
with the two web suites. Add new offenders there, not here.

Hermetic: no network, no S3, no catalog.db.
"""
import json
import os
import unittest
import urllib.parse
from pathlib import Path

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

FIXTURE = Path(__file__).parent / 'fixtures' / 'tricky-titles.json'


def load_titles():
    with open(FIXTURE, encoding='utf-8') as f:
        return [row['title'] for row in json.load(f)['titles']]


class TestTrickyTitleSlugs(unittest.TestCase):
    """app.slugify must produce a usable, unique S3 filename for every title."""

    def setUp(self):
        import app
        self.slugify = app.slugify
        self.titles = load_titles()

    def test_fixture_is_not_empty(self):
        self.assertGreater(len(self.titles), 0)

    def test_slug_is_never_empty(self):
        # A title slugified to '' would collapse every such song onto the same
        # S3 key ('generated/-c-C-treble-0.pdf').
        for title in self.titles:
            with self.subTest(title=title):
                self.assertNotEqual(self.slugify(title).strip(), '')

    def test_slug_is_idempotent(self):
        # Re-slugifying a slug must be a no-op, or a cache key could differ
        # depending on how many times it passed through the function.
        for title in self.titles:
            with self.subTest(title=title):
                slug = self.slugify(title)
                self.assertEqual(self.slugify(slug), slug)

    def test_slug_has_no_path_or_query_characters(self):
        # '/' would split the S3 key into a prefix; '?', '#' and '&' would be
        # parsed as query/fragment delimiters in the presigned URL.
        for title in self.titles:
            with self.subTest(title=title):
                slug = self.slugify(title)
                for ch in '/?#&\\':
                    self.assertNotIn(ch, slug)
                self.assertNotIn(' ', slug)

    def test_slugs_do_not_collide(self):
        # Near-duplicate pairs are in the fixture on purpose: 'Always (3/4)' vs
        # 'Always (4/4)', and the two 'Round Midnight key-signature variants.
        # A collision means one song silently serves the other's PDF.
        seen = {}
        for title in self.titles:
            slug = self.slugify(title)
            self.assertNotIn(
                slug, seen,
                f'slug collision: {title!r} and {seen.get(slug)!r} both slugify to {slug!r}',
            )
            seen[slug] = title

    def test_s3_key_survives_url_encoding_round_trip(self):
        # Non-ASCII slugs reach the client percent-encoded inside a presigned
        # URL ('generated/%C3%A1gua-...'). Decoding must return the exact key
        # the signature was computed over.
        for title in self.titles:
            with self.subTest(title=title):
                key = f'generated/{self.slugify(title)}-c-C-treble-0.pdf'
                self.assertEqual(urllib.parse.unquote(urllib.parse.quote(key)), key)


class TestTrickyTitleGenerateValidation(unittest.TestCase):
    """POST /api/v2/generate must accept these titles, not reject them at the door."""

    def setUp(self):
        import app
        self.validate = app._validate_generate_request
        self.titles = load_titles()

    def test_validator_accepts_every_tricky_title(self):
        for title in self.titles:
            with self.subTest(title=title):
                args, err = self.validate({
                    'song': title,
                    'concert_key': 'c',
                    'transposition': 'C',
                    'clef': 'treble',
                })
                self.assertIsNone(err, f'validator rejected {title!r}')
                self.assertEqual(args['song_title'], title)

    def test_title_is_passed_through_unmodified(self):
        # The title is the lookup key against the catalog, so the validator must
        # not strip, trim or normalize it into something that no longer matches.
        for title in self.titles:
            with self.subTest(title=title):
                args, err = self.validate({
                    'song': title, 'concert_key': 'c',
                    'transposition': 'C', 'clef': 'treble',
                })
                self.assertIsNone(err)
                self.assertIs(type(args['song_title']), str)
                self.assertEqual(args['song_title'], title)


# Deliberately NOT tested here: that every fixture title exists in the catalog.
# Firestore `publishedSongs` is the runtime source of truth and catalog.db is a
# partial build artifact (816 rows vs the 824 /api/v2/catalog serves), so
# db.get_song_by_title is the wrong oracle — "'Dat Dere" is a live song that is
# absent from catalog.db by design. Existence is covered where it can be checked
# against the real catalog: frontend/e2e/tricky-titles.spec.ts.


if __name__ == '__main__':
    unittest.main()
