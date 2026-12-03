"""Tests for db.resolve_title — Stage 4 title aliases.

Eric's overhaul renames 3 songs where the new title is NOT a prefix of the
old (parenthetical lives inside the title body), so they can't be caught by
the existing `LIKE 'X (%'` variant fallback. This module verifies:

  - explicit TITLE_RENAME_MAP catches the 3 internal-paren renames
  - existing prefix-LIKE rule still catches Coquette/World-Is-Waiting splits
  - already-canonical titles are returned unchanged
  - missing titles return None
"""
import sqlite3
import unittest

import db


# Post-overhaul catalog. Mirrors what the catalog will look like after Phase 3
# bumps the submodule. Pinned titles ("Crazy He Calls Me", etc.) are NOT in
# this catalog; lookups for them must resolve through TITLE_RENAME_MAP.
POST_OVERHAUL_TITLES = [
    'Crazy He (She) Calls Me',
    "She's (He's) Funny That Way",
    'Hallelujah I Love Her (Him) So',
    'Coquette (1928 Sheet Music)',
    'Coquette (Django Fakebook)',
    'Coquette (Firehouse Jazz Band Fake Book)',
    'World Is Waiting for the Sunrise (1919)',
    'World Is Waiting for the Sunrise (Firehouse)',
    'World Is Waiting for the Sunrise (Les Paul)',
    'Autumn Leaves',  # control: already-canonical title
    'Água de Beber (Water to Drink)',  # diacritic + parenthetical variant
    'Étoile',  # diacritic, no variant
]


def _make_conn():
    conn = sqlite3.connect(':memory:')
    conn.row_factory = sqlite3.Row
    conn.execute("""
        CREATE TABLE songs (
            id INTEGER PRIMARY KEY,
            title TEXT UNIQUE NOT NULL,
            filename_title TEXT
        )
    """)
    for title in POST_OVERHAUL_TITLES:
        conn.execute(
            "INSERT INTO songs (title, filename_title) VALUES (?, ?)",
            (title, title),
        )
    conn.commit()
    return conn


class TestResolveTitleRenames(unittest.TestCase):
    """Internal-paren renames must resolve via the explicit map."""

    def setUp(self):
        self.conn = _make_conn()

    def tearDown(self):
        self.conn.close()

    def test_crazy_he_calls_me(self):
        self.assertEqual(
            db.resolve_title(self.conn, 'Crazy He Calls Me'),
            'Crazy He (She) Calls Me',
        )

    def test_shes_funny_that_way(self):
        self.assertEqual(
            db.resolve_title(self.conn, "She's Funny That Way"),
            "She's (He's) Funny That Way",
        )

    def test_hallelujah_gender_flip(self):
        self.assertEqual(
            db.resolve_title(self.conn, 'Hallelujah I Love Him (Her) So'),
            'Hallelujah I Love Her (Him) So',
        )

    def test_rename_map_is_complete(self):
        """Smoke check: every entry in TITLE_RENAME_MAP must point at an
        existing post-overhaul title in this fixture. If Eric adds a new
        rename, update both the map and this fixture together."""
        for old, new in db.TITLE_RENAME_MAP.items():
            self.assertIn(new, POST_OVERHAUL_TITLES,
                          f'rename target {new!r} (from {old!r}) missing from fixture')


class TestResolveTitleSplits(unittest.TestCase):
    """Splits like Coquette → 3 variants resolve via the existing LIKE rule.
    The first matching variant (alphabetical) is returned."""

    def setUp(self):
        self.conn = _make_conn()

    def tearDown(self):
        self.conn.close()

    def test_coquette_resolves_to_first_variant(self):
        result = db.resolve_title(self.conn, 'Coquette')
        self.assertEqual(result, 'Coquette (1928 Sheet Music)')

    def test_world_is_waiting_resolves_to_first_variant(self):
        result = db.resolve_title(self.conn, 'World Is Waiting for the Sunrise')
        self.assertEqual(result, 'World Is Waiting for the Sunrise (1919)')


class TestResolveTitleIdentityAndMissing(unittest.TestCase):
    def setUp(self):
        self.conn = _make_conn()

    def tearDown(self):
        self.conn.close()

    def test_canonical_title_returns_identity(self):
        self.assertEqual(
            db.resolve_title(self.conn, 'Autumn Leaves'),
            'Autumn Leaves',
        )

    def test_post_overhaul_title_returns_identity(self):
        # New clients sending the new title must get it back unchanged.
        self.assertEqual(
            db.resolve_title(self.conn, 'Crazy He (She) Calls Me'),
            'Crazy He (She) Calls Me',
        )

    def test_unknown_title_returns_none(self):
        self.assertIsNone(db.resolve_title(self.conn, 'Not A Real Song'))


class TestResolveTitleUnicodeFold(unittest.TestCase):
    """#223/#46: titles arriving from other platforms may differ from the
    catalog spelling only in Unicode normalization form (NFC vs NFD) or in
    dropped diacritics (older clients, keys minted pre-rename). Comparison
    folds both sides; stored titles are never mutated."""

    def setUp(self):
        self.conn = _make_conn()

    def tearDown(self):
        self.conn.close()

    def test_nfd_input_matches_nfc_catalog(self):
        # 'É' sent decomposed (E + combining acute), catalog stores composed.
        import unicodedata
        nfd = unicodedata.normalize('NFD', 'Étoile')
        self.assertNotEqual(nfd, 'Étoile')  # guard: forms really differ
        self.assertEqual(db.resolve_title(self.conn, nfd), 'Étoile')

    def test_accent_stripped_input_matches(self):
        self.assertEqual(db.resolve_title(self.conn, 'Etoile'), 'Étoile')

    def test_case_insensitive_fold(self):
        self.assertEqual(db.resolve_title(self.conn, 'étoile'), 'Étoile')

    def test_accent_stripped_base_resolves_parenthetical_variant(self):
        # The orphaned-metronome-key shape: old plain title vs the renamed
        # accented + parenthetical catalog title.
        self.assertEqual(
            db.resolve_title(self.conn, 'Agua de Beber'),
            'Água de Beber (Water to Drink)',
        )

    def test_exact_match_still_wins(self):
        self.assertEqual(
            db.resolve_title(self.conn, 'Água de Beber (Water to Drink)'),
            'Água de Beber (Water to Drink)',
        )


class TestResolveTitleQuoteFold(unittest.TestCase):
    """#251: catalog titles use a straight apostrophe (U+0027); the iPad
    keyboard smart-substitutes typed quotes into curly variants. The
    diacritic-fold fallback must also fold quote look-alikes so these still
    resolve."""

    def setUp(self):
        self.conn = sqlite3.connect(':memory:')
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("""
            CREATE TABLE songs (
                id INTEGER PRIMARY KEY,
                title TEXT UNIQUE NOT NULL,
                filename_title TEXT
            )
        """)
        for title in ["'Deed I Do", "Ain't Misbehavin'", "'Round Midnight", "'S Wonderful"]:
            self.conn.execute(
                "INSERT INTO songs (title, filename_title) VALUES (?, ?)",
                (title, title),
            )
        self.conn.commit()

    def tearDown(self):
        self.conn.close()

    def test_right_single_quote_matches_straight_apostrophe(self):
        self.assertEqual(db.resolve_title(self.conn, '’Deed I Do'), "'Deed I Do")

    def test_left_single_quote_at_word_start(self):
        self.assertEqual(db.resolve_title(self.conn, '‘Round Midnight'), "'Round Midnight")

    def test_backtick_matches(self):
        self.assertEqual(db.resolve_title(self.conn, "`S Wonderful"), "'S Wonderful")

    def test_mid_title_curly_quote_matches(self):
        self.assertEqual(db.resolve_title(self.conn, 'Ain’t Misbehavin’'), "Ain't Misbehavin'")

    def test_straight_quote_query_still_works(self):
        self.assertEqual(db.resolve_title(self.conn, "'Deed I Do"), "'Deed I Do")


if __name__ == '__main__':
    unittest.main()
