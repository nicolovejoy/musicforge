"""Tests for tools/book_projection.py — project a book into a Firestore setlist in place (#207).

The projection rewrites membership/order/keys to match the book; per-item user
overlays survive via the Edition+Overlay staleness rule (key change clears the
whole overlay, another aspect's change clears only that aspect, untouched
survive). Items carry an `edition` basis snapshot so later projections can
tell user overrides from stale edition values.
"""
import itertools

from tools.book_projection import BookEdition, ascii_key_to_api, project_items


def make_ids():
    counter = itertools.count()
    return lambda: f"new-{next(counter)}"


def project(existing, editions):
    return project_items(existing, editions, make_id=make_ids())


class TestAsciiKeyToApi:
    def test_major(self):
        assert ascii_key_to_api("C") == "c"

    def test_flat(self):
        assert ascii_key_to_api("Bb") == "bf"

    def test_sharp_minor(self):
        assert ascii_key_to_api("F#m") == "fsm"

    def test_minor(self):
        assert ascii_key_to_api("Am") == "am"

    def test_unknown_returns_lowercase(self):
        assert ascii_key_to_api("H") == "h"


class TestFreshProjection:
    def test_empty_setlist_gets_book_items_in_order(self):
        items, report = project([], [
            BookEdition(title="502 Blues", key="am"),
            BookEdition(title="Angel Eyes", key="am"),
        ])
        assert [i["songTitle"] for i in items] == ["502 Blues", "Angel Eyes"]
        assert [i["position"] for i in items] == [0, 1]
        assert report["added"] == ["502 Blues", "Angel Eyes"]
        assert report["removed"] == []

    def test_new_item_shape(self):
        items, _ = project([], [
            BookEdition(title="502 Blues", key="am",
                        options={"useAlternateChords": True}, song_id="sid-1"),
        ])
        item = items[0]
        assert item["id"] == "new-0"
        assert item["songTitle"] == "502 Blues"
        assert item["songID"] == "sid-1"
        assert item["notes"] is None
        assert item["rendition"] == {
            "title": "502 Blues",
            "concertKey": "am",
            "octaveOffset": 0,
            "options": {"useAlternateChords": True},
        }
        assert item["edition"] == {
            "concertKey": "am",
            "options": {"useAlternateChords": True},
        }

    def test_no_song_id_and_no_options_fields_omitted(self):
        items, _ = project([], [BookEdition(title="X", key="c")])
        assert "songID" not in items[0]
        assert "options" not in items[0]["rendition"]
        assert items[0]["edition"] == {"concertKey": "c"}


class TestMembershipAndOrder:
    def test_removed_song_with_note_reports_orphaned_note(self):
        # #329: a dropped item's band note must never vanish silently.
        existing = [
            {"id": "a", "songTitle": "Drop Me", "position": 0,
             "notes": "head twice, watch the tag",
             "rendition": {"title": "Drop Me", "concertKey": "c"}},
        ]
        items, report = project_items(existing, [], make_id=make_ids())
        assert items == []
        assert report["removed"] == ["Drop Me"]
        assert report["orphanedNotes"] == [
            {"title": "Drop Me", "note": "head twice, watch the tag"}]

    def test_removed_songs_dropped_and_reported(self):
        existing = [
            {"id": "a", "songTitle": "Keep Me", "position": 0, "notes": None,
             "rendition": {"title": "Keep Me", "concertKey": "c", "octaveOffset": 0}},
            {"id": "b", "songTitle": "Drop Me", "position": 1, "notes": None,
             "rendition": {"title": "Drop Me", "concertKey": "d", "octaveOffset": 0}},
        ]
        items, report = project(existing, [BookEdition(title="Keep Me", key="c")])
        assert [i["songTitle"] for i in items] == ["Keep Me"]
        assert report["removed"] == ["Drop Me"]

    def test_set_breaks_dropped(self):
        existing = [
            {"id": "a", "songTitle": "", "position": 0, "notes": None, "isSetBreak": True},
            {"id": "b", "songTitle": "Song", "position": 1, "notes": None,
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 0}},
        ]
        items, _ = project(existing, [BookEdition(title="Song", key="c")])
        assert len(items) == 1
        assert items[0]["songTitle"] == "Song"

    def test_order_follows_book_not_setlist(self):
        existing = [
            {"id": "b", "songTitle": "B", "position": 0, "notes": None,
             "rendition": {"title": "B", "concertKey": "c", "octaveOffset": 0}},
            {"id": "a", "songTitle": "A", "position": 1, "notes": None,
             "rendition": {"title": "A", "concertKey": "c", "octaveOffset": 0}},
        ]
        items, _ = project(existing, [
            BookEdition(title="A", key="c"),
            BookEdition(title="B", key="c"),
        ])
        assert [i["songTitle"] for i in items] == ["A", "B"]
        assert [i["position"] for i in items] == [0, 1]
        assert [i["id"] for i in items] == ["a", "b"]  # matched items keep their ids


class TestMatching:
    def test_match_by_song_id_survives_title_rename(self):
        existing = [
            {"id": "a", "songTitle": "Agua de Beber", "songID": "sid-1", "position": 0,
             "notes": "band note",
             "rendition": {"title": "Agua de Beber", "concertKey": "am", "octaveOffset": 1}},
        ]
        items, report = project(existing, [
            BookEdition(title="Água de Beber (Water to Drink)", key="am", song_id="sid-1"),
        ])
        item = items[0]
        assert item["id"] == "a"
        assert item["songTitle"] == "Água de Beber (Water to Drink)"
        assert item["rendition"]["title"] == "Água de Beber (Water to Drink)"
        assert item["notes"] == "band note"
        assert report["added"] == []

    def test_match_by_title_when_song_id_missing(self):
        existing = [
            {"id": "a", "songTitle": "All of Me", "position": 0, "notes": "n",
             "rendition": {"title": "All of Me", "concertKey": "c", "octaveOffset": 0}},
        ]
        items, _ = project(existing, [BookEdition(title="All of Me", key="c", song_id="sid-9")])
        assert items[0]["id"] == "a"
        assert items[0]["songID"] == "sid-9"  # projection backfills songID

    def test_duplicate_titles_consume_items_in_order(self):
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": "first",
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 0}},
        ]
        items, report = project(existing, [
            BookEdition(title="Song", key="c"),
            BookEdition(title="Song", key="ef"),  # alternate-key entry
        ])
        assert items[0]["id"] == "a"
        assert items[1]["id"] == "new-0"
        assert report["added"] == ["Song"]


class TestBootstrapReconcile:
    """First projection: items have no `edition` basis yet."""

    def test_null_key_item_gets_book_key_and_keeps_other_aspects(self):
        # The live Manine shape: rendition exists but concertKey is empty and the
        # band curated tempo/octave. Filling a MISSING key is not a key change —
        # only the key aspect is written; everything else survives.
        existing = [
            {"id": "a", "songTitle": "All of Me", "position": 0, "notes": None,
             "rendition": {"title": "All of Me", "concertKey": "",
                           "octaveOffset": 1, "tempoBpm": 110}},
        ]
        items, report = project(existing, [BookEdition(title="All of Me", key="bf")])
        r = items[0]["rendition"]
        assert r["concertKey"] == "bf"
        assert r["octaveOffset"] == 1
        assert r["tempoBpm"] == 110
        assert items[0]["edition"] == {"concertKey": "bf"}
        assert report["keyfilled"] == [{"title": "All of Me", "to": "bf"}]
        assert report["rekeyed"] == []

    def test_missing_rendition_gets_fresh_edition(self):
        existing = [{"id": "a", "songTitle": "All of Me", "position": 0, "notes": None}]
        items, report = project(existing, [BookEdition(title="All of Me", key="bf")])
        assert items[0]["rendition"] == {"title": "All of Me", "concertKey": "bf", "octaveOffset": 0}
        assert report["keyfilled"] == [{"title": "All of Me", "to": "bf"}]

    def test_null_key_item_without_options_adopts_edition_options(self):
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "rendition": {"title": "Song", "concertKey": "", "octaveOffset": 0}},
        ]
        items, _ = project(existing, [
            BookEdition(title="Song", key="c", options={"noIntro": True}),
        ])
        assert items[0]["rendition"]["options"] == {"noIntro": True}

    def test_matching_key_keeps_user_overlay(self):
        existing = [
            {"id": "a", "songTitle": "Lazy Afternoon", "position": 0, "notes": None,
             "rendition": {"title": "Lazy Afternoon", "concertKey": "fm",
                           "octaveOffset": 1, "tempoBpm": 80}},
        ]
        items, report = project(existing, [BookEdition(title="Lazy Afternoon", key="fm")])
        r = items[0]["rendition"]
        assert r["octaveOffset"] == 1
        assert r["tempoBpm"] == 80
        assert report["rekeyed"] == []
        assert report["keyfilled"] == []

    def test_same_tonic_respelling_keeps_overlay(self):
        # 'f' vs 'fm' renders identically (the m suffix is display-only, see
        # keyConvert.ts apiKeyToLilypond) — a bootstrap respelling is not a key
        # change, so the singer's octave survives; only the spelling updates.
        existing = [
            {"id": "a", "songTitle": "Lazy Afternoon", "position": 0, "notes": None,
             "rendition": {"title": "Lazy Afternoon", "concertKey": "f",
                           "octaveOffset": 1}},
        ]
        items, report = project(existing, [BookEdition(title="Lazy Afternoon", key="fm")])
        r = items[0]["rendition"]
        assert r["concertKey"] == "fm"
        assert r["octaveOffset"] == 1
        assert report["respelled"] == [{"title": "Lazy Afternoon", "from": "f", "to": "fm"}]
        assert report["rekeyed"] == []

    def test_different_key_clears_overlay(self):
        # No basis: can't tell a user key override from a stale edition key.
        # A real key change clears the whole overlay; the book wins.
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 2}},
        ]
        items, report = project(existing, [BookEdition(title="Song", key="d")])
        assert items[0]["rendition"] == {"title": "Song", "concertKey": "d", "octaveOffset": 0}
        assert report["rekeyed"] == [{"title": "Song", "from": "c", "to": "d"}]


class TestBasisReconcile:
    """Later projections: items carry the `edition` basis from the previous run."""

    def test_book_rekey_clears_whole_overlay(self):
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "edition": {"concertKey": "c"},
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 2,
                           "tempoBpm": 120}},
        ]
        items, report = project(existing, [BookEdition(title="Song", key="d")])
        assert items[0]["rendition"] == {"title": "Song", "concertKey": "d", "octaveOffset": 0}
        assert items[0]["edition"] == {"concertKey": "d"}
        assert report["rekeyed"] == [{"title": "Song", "from": "c", "to": "d"}]

    def test_same_key_user_overrides_survive(self):
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "edition": {"concertKey": "c"},
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 1,
                           "tempoBpm": 90, "lyricsLanguage": "pt"}},
        ]
        items, _ = project(existing, [BookEdition(title="Song", key="c")])
        r = items[0]["rendition"]
        assert r["octaveOffset"] == 1
        assert r["tempoBpm"] == 90
        assert r["lyricsLanguage"] == "pt"

    def test_options_change_resets_options_only(self):
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "edition": {"concertKey": "c", "options": {"noIntro": True}},
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 1,
                           "options": {"noIntro": True, "userToggle": True}}},
        ]
        items, _ = project(existing, [
            BookEdition(title="Song", key="c", options={"useAlternateChords": True}),
        ])
        r = items[0]["rendition"]
        assert r["options"] == {"useAlternateChords": True}  # options aspect reset
        assert r["octaveOffset"] == 1                        # other aspects survive
        assert items[0]["edition"]["options"] == {"useAlternateChords": True}

    def test_options_unchanged_keeps_user_options_override(self):
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "edition": {"concertKey": "c", "options": {"noIntro": True}},
             "rendition": {"title": "Song", "concertKey": "c", "octaveOffset": 0,
                           "options": {"noIntro": True, "userToggle": True}}},
        ]
        items, _ = project(existing, [
            BookEdition(title="Song", key="c", options={"noIntro": True}),
        ])
        assert items[0]["rendition"]["options"] == {"noIntro": True, "userToggle": True}

    def test_user_key_override_with_unchanged_edition_key_survives(self):
        # Basis says the edition key is still c; the user re-keyed to ef.
        # Edition unchanged -> override untouched.
        existing = [
            {"id": "a", "songTitle": "Song", "position": 0, "notes": None,
             "edition": {"concertKey": "c"},
             "rendition": {"title": "Song", "concertKey": "ef", "octaveOffset": 0}},
        ]
        items, report = project(existing, [BookEdition(title="Song", key="c")])
        assert items[0]["rendition"]["concertKey"] == "ef"
        assert report["rekeyed"] == []
