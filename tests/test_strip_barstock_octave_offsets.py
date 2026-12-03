#!/usr/bin/env python3
"""
Tests for tools/strip_barstock_octave_offsets.py (#73).

The tool writes prod Firestore, so its pure decision layer is pinned here in
tests/ and listed in ci.yml -- same convention as
test_strip_book_item_overrides.py and test_repair_preferred_keys.py. Only the
pure functions are exercised; nothing here touches Firestore or the network.
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))

from strip_barstock_octave_offsets import (  # noqa: E402
    apply_item,
    build_catalog_index,
    is_barstock,
    normalize_title,
    octave_shapes,
    plan_item,
    plan_setlist,
    resolve_entry,
)


def song(title, song_id=None, fmt="barstock", chart="Title: x\n"):
    entry = {"title": title, "format": fmt}
    if song_id:
        entry["song_id"] = song_id
    if chart is not None:
        entry["chart_content"] = chart
    return entry


def item(title, octave=None, legacy_octave=None, song_id=None, rendition=True):
    it = {"songTitle": title}
    if song_id:
        it["songID"] = song_id
    if rendition:
        rend = {"title": title, "concertKey": "g"}
        if octave is not None:
            rend["octaveOffset"] = octave
        it["rendition"] = rend
    if legacy_octave is not None:
        it["octaveOffset"] = legacy_octave
    return it


CATALOG = [
    song("Monday Comes too Early", song_id="sid-monday"),
    song("Autumn Leaves", song_id="sid-autumn", fmt="standard", chart=None),
    song("Drifted Chart", song_id="sid-drift", fmt="barstock", chart=""),
    song("Água de Beber", song_id="sid-agua", fmt="standard", chart=None),
]
INDEX = build_catalog_index(CATALOG)


class TestIsBarstock(unittest.TestCase):
    def test_barstock_with_chart_content(self):
        self.assertTrue(is_barstock(song("A")))

    def test_standard_is_not_barstock(self):
        self.assertFalse(is_barstock(song("A", fmt="standard", chart=None)))

    def test_barstock_format_with_empty_chart_is_not_barstock(self):
        """A drifted catalog row still renders as a PDF, where octave means
        something -- mirrors web isBarstockSong / iOS Song.isBarstock."""
        self.assertFalse(is_barstock(song("A", chart="")))
        self.assertFalse(is_barstock(song("A", chart=None)))

    def test_missing_format_is_not_barstock(self):
        self.assertFalse(is_barstock({"title": "A"}))

    def test_none_is_not_barstock(self):
        self.assertFalse(is_barstock(None))


class TestNormalizeTitle(unittest.TestCase):
    def test_case_and_diacritics_folded(self):
        self.assertEqual(normalize_title("Água de Beber"), "agua de beber")

    def test_quote_lookalikes_folded(self):
        self.assertEqual(normalize_title("Ain’t Misbehavin’"),
                         normalize_title("Ain't Misbehavin'"))

    def test_empty(self):
        self.assertEqual(normalize_title(""), "")
        self.assertEqual(normalize_title(None), "")


class TestResolveEntry(unittest.TestCase):
    def test_song_id_wins_over_title(self):
        entry, how = resolve_entry(
            {"songTitle": "Renamed Since", "songID": "sid-monday"}, INDEX)
        self.assertEqual(how, "songID")
        self.assertEqual(entry["title"], "Monday Comes too Early")

    def test_exact_title_fallback(self):
        entry, how = resolve_entry({"songTitle": "Autumn Leaves"}, INDEX)
        self.assertEqual(how, "title")
        self.assertEqual(entry["title"], "Autumn Leaves")

    def test_normalized_title_fallback(self):
        entry, how = resolve_entry({"songTitle": "agua de beber"}, INDEX)
        self.assertEqual(how, "normalized")
        self.assertEqual(entry["title"], "Água de Beber")

    def test_unknown_title_unresolved(self):
        entry, how = resolve_entry({"songTitle": "Not A Song"}, INDEX)
        self.assertIsNone(entry)
        self.assertEqual(how, "unresolved")

    def test_ambiguous_normalized_match_refuses(self):
        idx = build_catalog_index([song("Sunny", song_id="a"),
                                   song("SUNNY", song_id="b")])
        entry, how = resolve_entry({"songTitle": "sunny"}, idx)
        self.assertIsNone(entry)
        self.assertEqual(how, "ambiguous")

    def test_unknown_song_id_falls_back_to_title(self):
        entry, how = resolve_entry(
            {"songTitle": "Autumn Leaves", "songID": "sid-nope"}, INDEX)
        self.assertEqual(how, "title")
        self.assertEqual(entry["title"], "Autumn Leaves")


class TestOctaveShapes(unittest.TestCase):
    def test_rendition_only(self):
        self.assertEqual(octave_shapes(item("A", octave=1)),
                         {"rendition": 1, "legacy": None})

    def test_legacy_only(self):
        self.assertEqual(octave_shapes(item("A", legacy_octave=-1, rendition=False)),
                         {"rendition": None, "legacy": -1})

    def test_both_shapes(self):
        self.assertEqual(octave_shapes(item("A", octave=1, legacy_octave=1)),
                         {"rendition": 1, "legacy": 1})

    def test_zero_is_not_an_override(self):
        self.assertEqual(octave_shapes(item("A", octave=0, legacy_octave=0)),
                         {"rendition": None, "legacy": None})

    def test_missing_keys(self):
        self.assertEqual(octave_shapes(item("A")),
                         {"rendition": None, "legacy": None})

    def test_float_counts_as_an_override(self):
        """A client that wrote the offset as a double stores 1.0 -- the same
        override, and it must not slip through an int-only check."""
        it = item("A")
        it["rendition"]["octaveOffset"] = 1.0
        self.assertEqual(octave_shapes(it)["rendition"], 1.0)
        it["rendition"]["octaveOffset"] = 0.0
        self.assertIsNone(octave_shapes(it)["rendition"])

    def test_bool_is_rejected(self):
        it = item("A")
        it["rendition"]["octaveOffset"] = True
        self.assertIsNone(octave_shapes(it)["rendition"])


class TestPlanItem(unittest.TestCase):
    def test_barstock_with_offset_is_cleared(self):
        """#73's repro: Monday Comes too Early, +1, barstock."""
        plan = plan_item(item("Monday Comes too Early", octave=1,
                              song_id="sid-monday"), INDEX)
        self.assertTrue(plan["clear"])
        self.assertTrue(plan["barstock"])
        self.assertEqual(plan["rendition_octave"], 1)

    def test_non_barstock_with_offset_is_reported_not_cleared(self):
        plan = plan_item(item("Autumn Leaves", octave=-1, song_id="sid-autumn"), INDEX)
        self.assertFalse(plan["clear"])
        self.assertFalse(plan["barstock"])

    def test_unresolved_song_fails_open(self):
        plan = plan_item(item("Ghost Song", octave=1), INDEX)
        self.assertFalse(plan["clear"])
        self.assertEqual(plan["resolved_by"], "unresolved")

    def test_drifted_barstock_row_is_left_alone(self):
        plan = plan_item(item("Drifted Chart", octave=1, song_id="sid-drift"), INDEX)
        self.assertFalse(plan["clear"])

    def test_no_octave_produces_no_plan(self):
        self.assertIsNone(plan_item(item("Monday Comes too Early",
                                         song_id="sid-monday"), INDEX))
        self.assertIsNone(plan_item(item("Monday Comes too Early", octave=0,
                                         song_id="sid-monday"), INDEX))

    def test_set_break_is_skipped(self):
        self.assertIsNone(plan_item({"isSetBreak": True, "octaveOffset": 1}, INDEX))


class TestApplyItem(unittest.TestCase):
    def test_clears_rendition_shape(self):
        it = item("Monday Comes too Early", octave=1, song_id="sid-monday")
        plan = plan_item(it, INDEX)
        new = apply_item(it, plan)
        self.assertEqual(new["rendition"]["octaveOffset"], 0)

    def test_clears_both_shapes_so_the_legacy_mirror_cannot_resurrect(self):
        """iOS synthesizes `rendition.octaveOffset ?? legacyOctave` -- clearing
        only one shape leaves the other live."""
        it = item("Monday Comes too Early", octave=1, legacy_octave=1,
                  song_id="sid-monday")
        new = apply_item(it, plan_item(it, INDEX))
        self.assertEqual(new["rendition"]["octaveOffset"], 0)
        self.assertEqual(new["octaveOffset"], 0)

    def test_clears_legacy_only_item_without_inventing_a_rendition_key(self):
        it = item("Monday Comes too Early", legacy_octave=1,
                  song_id="sid-monday", rendition=False)
        new = apply_item(it, plan_item(it, INDEX))
        self.assertEqual(new["octaveOffset"], 0)
        self.assertNotIn("rendition", new)

    def test_does_not_mutate_the_input(self):
        it = item("Monday Comes too Early", octave=1, legacy_octave=1,
                  song_id="sid-monday")
        apply_item(it, plan_item(it, INDEX))
        self.assertEqual(it["rendition"]["octaveOffset"], 1)
        self.assertEqual(it["octaveOffset"], 1)

    def test_carries_every_other_field_through(self):
        it = item("Monday Comes too Early", octave=1, song_id="sid-monday")
        it["notes"] = "We play the head twice"
        it["rendition"]["concertKey"] = "bf"
        new = apply_item(it, plan_item(it, INDEX))
        self.assertEqual(new["notes"], "We play the head twice")
        self.assertEqual(new["rendition"]["concertKey"], "bf")
        self.assertEqual(new["songID"], "sid-monday")


class TestPlanSetlist(unittest.TestCase):
    def test_mixed_setlist(self):
        items = [
            item("Monday Comes too Early", octave=1, song_id="sid-monday"),
            item("Autumn Leaves", octave=-1, song_id="sid-autumn"),
            item("Monday Comes too Early", song_id="sid-monday"),
            {"isSetBreak": True},
        ]
        new_items, plans = plan_setlist(items, INDEX)
        self.assertEqual(len(plans), 2)
        self.assertEqual([p["clear"] for _, p in plans], [True, False])
        self.assertEqual(new_items[0]["rendition"]["octaveOffset"], 0)
        self.assertEqual(new_items[1]["rendition"]["octaveOffset"], -1)
        self.assertIs(new_items[2], items[2])
        self.assertIs(new_items[3], items[3])

    def test_no_flags_leaves_items_identical(self):
        items = [item("Autumn Leaves", song_id="sid-autumn")]
        new_items, plans = plan_setlist(items, INDEX)
        self.assertEqual(plans, [])
        self.assertIs(new_items[0], items[0])

    def test_idempotent(self):
        items = [item("Monday Comes too Early", octave=1, legacy_octave=1,
                      song_id="sid-monday")]
        once, _ = plan_setlist(items, INDEX)
        twice, plans = plan_setlist(once, INDEX)
        self.assertEqual(plans, [])
        self.assertEqual(twice, once)


if __name__ == "__main__":
    unittest.main()
