"""Tests for app._sort_key_title — catalog title sorting.

Strips diacritics and leading articles ("the", "an", "a") so accented and
article-prefixed titles sort under their semantic letter. Cross-platform
contract: must match iOS SortKeyUtils.sortKey and web stripLeadingArticle.
"""
import os
import unittest

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

from app import _sort_key_title


class TestSortKeyTitle(unittest.TestCase):
    def test_strips_diacritics(self):
        self.assertEqual(_sort_key_title({'title': 'Água de Beber'}), 'agua de beber')
        self.assertEqual(_sort_key_title({'title': 'Étoile'}), 'etoile')

    def test_strips_leading_the(self):
        self.assertEqual(_sort_key_title({'title': 'The Sun Rises Every Day'}), 'sun rises every day')
        self.assertEqual(_sort_key_title({'title': 'THE GIRL FROM IPANEMA'}), 'girl from ipanema')

    def test_strips_leading_a(self):
        self.assertEqual(_sort_key_title({'title': 'A Day in the Life'}), 'day in the life')

    def test_strips_leading_an(self):
        self.assertEqual(_sort_key_title({'title': 'An American in Paris'}), 'american in paris')

    def test_does_not_strip_when_article_is_not_a_full_word(self):
        self.assertEqual(_sort_key_title({'title': 'Anna'}), 'anna')
        self.assertEqual(_sort_key_title({'title': 'Theme from Shaft'}), 'theme from shaft')
        self.assertEqual(_sort_key_title({'title': 'Apple'}), 'apple')

    def test_strips_leading_parenthesized_prefix(self):
        self.assertEqual(_sort_key_title({'title': '(Je Suis) Seul ce Soir'}), 'seul ce soir')
        self.assertEqual(_sort_key_title({'title': '(I Love You) For Sentimental Reasons'}),
                         'for sentimental reasons')

    def test_leaves_embedded_parens_alone(self):
        self.assertEqual(_sort_key_title({'title': 'Autumn Leaves (live)'}),
                         'autumn leaves (live)')

    def test_sort_order(self):
        songs = [
            {'title': 'The Sun Rises Every Day'},
            {'title': 'Stella by Starlight'},
            {'title': 'A Day in the Life'},
            {'title': 'Daylight'},
        ]
        sorted_titles = [s['title'] for s in sorted(songs, key=_sort_key_title)]
        self.assertEqual(sorted_titles, [
            'A Day in the Life',
            'Daylight',
            'Stella by Starlight',
            'The Sun Rises Every Day',
        ])

    def test_empty_title(self):
        self.assertEqual(_sort_key_title({'title': ''}), '')
        self.assertEqual(_sort_key_title({}), '')

    def test_folds_quote_lookalikes_to_straight_apostrophe(self):
        # #251: curly quotes (iPad smart-quote substitution), backtick, and
        # prime must all sort key identically to the straight apostrophe.
        straight = _sort_key_title({'title': "'Deed I Do"})
        self.assertEqual(straight, "'deed i do")
        self.assertEqual(_sort_key_title({'title': '‘Deed I Do'}), straight)  # ‘
        self.assertEqual(_sort_key_title({'title': '’Deed I Do'}), straight)  # ’
        self.assertEqual(_sort_key_title({'title': '`Deed I Do'}), straight)
        self.assertEqual(_sort_key_title({'title': '′Deed I Do'}), straight)  # ′

    def test_folds_mid_title_apostrophe(self):
        straight = _sort_key_title({'title': "Ain't Misbehavin'"})
        curly = _sort_key_title({'title': 'Ain’t Misbehavin’'})
        self.assertEqual(straight, curly)


if __name__ == '__main__':
    unittest.main()
