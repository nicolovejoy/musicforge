"""Tests for tools/book_to_setlist.py — TeX book def -> interchange setlist."""
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import pytest
from firebase_admin import auth

from tools.book_def import Entry, parse_book_def
from tools.book_projection import BookEdition
from tools.book_to_setlist import (
    title_from_wrapper_base,
    key_from_wrapper_base,
    params_from_wrapper,
    book_to_setlist,
    editions_from_songs,
    main_songs_from_book,
    all_key_songs_from_book,
    new_setlist_doc,
    project_to_firestore,
    resolve_sharing,
    shares_from_groups,
    merge_shares,
    format_shares,
)


class TestTitleFromWrapperBase:
    def test_plain_standard(self):
        assert title_from_wrapper_base("502 Blues - Ly - Am Standard") == "502 Blues"

    def test_edition_suffix(self):
        assert title_from_wrapper_base(
            "A Beautiful Friendship - Ly - Ab to Bb for Bb High for Alto Voice"
        ) == "A Beautiful Friendship"

    def test_title_with_comma(self):
        assert title_from_wrapper_base("Hit That Jive, Jack - Ly - G Standard") == "Hit That Jive, Jack"


class TestKeyFromWrapperBase:
    def test_minor(self):
        assert key_from_wrapper_base("502 Blues - Ly - Am Standard") == "Am"

    def test_flat(self):
        assert key_from_wrapper_base("A Beautiful Friendship - Ly - Ab Alto Voice") == "Ab"

    def test_sharp_minor_via_s(self):
        assert key_from_wrapper_base("Song - Ly - Fsm Standard") == "F#m"

    def test_transposing_edition_keeps_concert_key(self):
        # 'Am to Bm for Bb' renders Bm for Bb instruments; concert key is Am.
        assert key_from_wrapper_base("502 Blues - Ly - Am to Bm for Bb for Standard") == "Am"

    def test_no_marker(self):
        assert key_from_wrapper_base("Some Random File") is None

    def test_non_key_token(self):
        assert key_from_wrapper_base("Song - Ly - Refrain Standard") is None


class TestParamsFromWrapper:
    def test_bool_params_kept_internal_vars_skipped(self):
        text = (
            'subtitle = "Bass for Standard Key"\n'
            "whatKey = a,\n"
            'whatClef = "bass"\n'
            "useAlternateChords = ##t\n"
            "noIntro = ##t\n"
        )
        assert params_from_wrapper(text) == {"useAlternateChords": True, "noIntro": True}

    def test_instrument_string(self):
        text = 'instrument = "Peggy Lee Key"\nwhatKey = ef\n'
        assert params_from_wrapper(text) == {"instrument": "Peggy Lee Key"}

    def test_false_bools_ignored(self):
        assert params_from_wrapper("showLyrics = ##f\n") == {}

    def test_empty_wrapper(self):
        assert params_from_wrapper("") == {}


class TestBookToSetlist:
    TEX = r"""
\song{502 Blues - Am}{"../Standard/502 Blues - Ly - Am Standard"}
%%% \song{Dropped Song - C}{"../Standard/Dropped Song - Ly - C Standard"}
\oddstart
\dsong{Angel Eyes - Am}{"../Standard/Angel Eyes - Ly - Am Standard"}
"""

    def test_basic_conversion(self, tmp_path):
        result = book_to_setlist(self.TEX, "Test Book", "Manine",
                                 tmp_path, "2026-06-11T00:00:00Z")
        assert result["format"] == "musicforge-setlist"
        assert result["version"] == 1
        assert result["name"] == "Test Book"
        assert result["group"] == "Manine"
        titles = [s["title"] for s in result["songs"]]
        assert titles == ["502 Blues", "Angel Eyes"]  # commented song dropped, oddstart skipped
        assert result["songs"][0]["key"] == "Am"

    def test_wrapper_params_attached(self, tmp_path):
        (tmp_path / "502 Blues - Ly - Am Standard.ly").write_text(
            "whatKey = a,\nuseNOJamChords = ##t\n")
        result = book_to_setlist(self.TEX, "Test Book", None,
                                 tmp_path, "2026-06-11T00:00:00Z")
        assert result["songs"][0]["params"] == {"useNOJamChords": True}
        assert "params" not in result["songs"][1]  # no wrapper file -> no params

    def test_no_group_key_when_absent(self, tmp_path):
        result = book_to_setlist(self.TEX, "Test Book", None,
                                 tmp_path, "2026-06-11T00:00:00Z")
        assert "group" not in result


class TestMainSongsFromBook:
    TEX = r"""
\dmsong{Act Naturally - A}{"../Alto Voice/Act Naturally - Ly - A Alto Voice"}
\dxsong{Act Naturally - C}{"../Alto Voice/Act Naturally - Ly - C Alto Voice"}
\song{502 Blues - Am}{"../Standard/502 Blues - Ly - Am Standard"}
\xsong{502 Blues - Cm}{"../Standard/502 Blues - Ly - Cm Standard"}
"""

    def test_alternate_key_entries_skipped(self, tmp_path):
        songs = main_songs_from_book(self.TEX, tmp_path)
        assert [(s["title"], s["key"]) for s in songs] == [
            ("Act Naturally", "A"),
            ("502 Blues", "Am"),
        ]

    def test_all_keys_keeps_every_wrapper_in_book_order(self, tmp_path):
        songs = all_key_songs_from_book(self.TEX, tmp_path)
        assert [(s["title"], s["key"]) for s in songs] == [
            ("Act Naturally", "A"),
            ("Act Naturally", "C"),
            ("502 Blues", "Am"),
            ("502 Blues", "Cm"),
        ]


class TestNewSetlistDoc:
    def test_owned_and_shared_with_each_group(self):
        doc = new_setlist_doc("Standards Book", ["grp1"], "uid1", "NOW")
        assert doc == {
            "name": "Standards Book", "sourceBook": "Standards Book",
            "ownerId": "uid1", "shares": [{"kind": "group", "id": "grp1"}],
            "groupId": "grp1", "items": [],
            "createdAt": "NOW", "updatedAt": "NOW",
        }

    def test_group_id_mirrors_the_first_share_group(self):
        doc = new_setlist_doc("Standards Book", ["grp1", "grp2"], "uid1", "NOW")
        assert doc["shares"] == [{"kind": "group", "id": "grp1"},
                                 {"kind": "group", "id": "grp2"}]
        assert doc["groupId"] == "grp1"

    def test_owner_only_setlist_has_empty_shares_and_no_group_id(self):
        doc = new_setlist_doc("Standards Book", [], "uid1", "NOW")
        assert doc["shares"] == []
        assert "groupId" not in doc

    def test_refuses_without_owner(self):
        with pytest.raises(SystemExit):
            new_setlist_doc("Standards Book", ["grp1"], None, "NOW")


class TestSharesFromGroups:
    def test_group_kind_not_band(self):
        assert shares_from_groups(["b1"]) == [{"kind": "group", "id": "b1"}]

    def test_order_preserved_duplicates_dropped(self):
        assert shares_from_groups(["b2", "b1", "b2"]) == [
            {"kind": "group", "id": "b2"}, {"kind": "group", "id": "b1"}]

    def test_none_is_empty(self):
        assert shares_from_groups(None) == []


class TestResolveSharing:
    def test_no_share_group_leaves_sharing_alone(self):
        assert resolve_sharing({"groupId": "b1"}, []) == {}
        assert resolve_sharing({}, None) == {}

    def test_share_group_writes_shares_and_mirrors_group_id(self):
        assert resolve_sharing({}, ["b1"]) == {
            "shares": [{"kind": "group", "id": "b1"}], "groupId": "b1"}

    def test_already_correct_is_a_no_op(self):
        existing = {"shares": [{"kind": "group", "id": "b1"}], "groupId": "b1"}
        assert resolve_sharing(existing, ["b1"]) == {}

    def test_legacy_group_id_only_doc_gets_shares_backfilled(self):
        assert resolve_sharing({"groupId": "b1"}, ["b1"]) == {
            "shares": [{"kind": "group", "id": "b1"}], "groupId": "b1"}


class TestMergeShares:
    """Pure merge (#566 review 6): --share-group's groups go first (position
    0 mirrors groupId) and replace the existing group shares; user/link
    shares survive after them; a forced re-own gives the previous owner a
    user share."""

    def test_group_shares_come_first_in_share_group_order(self):
        assert merge_shares([], ["b1", "b2"]) == [
            {"kind": "group", "id": "b1"}, {"kind": "group", "id": "b2"}]

    def test_none_existing_shares_treated_as_empty(self):
        assert merge_shares(None, ["b1"]) == [{"kind": "group", "id": "b1"}]

    def test_existing_user_and_link_shares_preserved_after_groups(self):
        existing = [{"kind": "user", "id": "u1"}, {"kind": "link", "id": "lnk1"}]
        assert merge_shares(existing, ["b1"]) == [
            {"kind": "group", "id": "b1"},
            {"kind": "user", "id": "u1"}, {"kind": "link", "id": "lnk1"}]

    def test_existing_group_share_not_in_share_group_is_dropped(self):
        existing = [{"kind": "group", "id": "old"}, {"kind": "user", "id": "u1"}]
        assert merge_shares(existing, ["b1"]) == [
            {"kind": "group", "id": "b1"}, {"kind": "user", "id": "u1"}]

    def test_without_share_group_existing_group_shares_are_kept(self):
        existing = [{"kind": "group", "id": "b1"}]
        assert merge_shares(existing, None, previous_owner="u2") == [
            {"kind": "group", "id": "b1"}, {"kind": "user", "id": "u2"}]

    def test_previous_owner_gets_a_user_share_once(self):
        assert merge_shares([{"kind": "group", "id": "b1"}], None, previous_owner="uid1") == [
            {"kind": "group", "id": "b1"}, {"kind": "user", "id": "uid1"}]
        already = [{"kind": "user", "id": "uid1"}]
        assert merge_shares(already, None, previous_owner="uid1") == already

    def test_existing_group_share_already_named_is_not_duplicated(self):
        existing = [{"kind": "group", "id": "b1"}, {"kind": "user", "id": "u1"}]
        assert merge_shares(existing, ["b1"]) == [
            {"kind": "group", "id": "b1"}, {"kind": "user", "id": "u1"}]


class TestFormatShares:
    def test_renders_compactly(self):
        assert format_shares([{"kind": "group", "id": "b1"}]) == "[group:b1]"
        assert format_shares([]) == "[]"
        assert format_shares(None) == "[]"


class TestEditionsFromSongs:
    def test_key_converted_to_api_notation(self):
        songs = [{"title": "502 Blues", "key": "F#m"}]
        assert editions_from_songs(songs) == [
            BookEdition(title="502 Blues", key="fsm", options={}, song_id=None)
        ]

    def test_params_become_options_and_identity_resolved(self):
        songs = [{"title": "All of Me", "key": "Bb", "params": {"noIntro": True}}]
        editions = editions_from_songs(
            songs, resolve_identity=lambda t: (t, f"sid-{t}"))
        assert editions == [
            BookEdition(title="All of Me", key="bf",
                        options={"noIntro": True}, song_id="sid-All of Me")
        ]

    def test_canonical_title_replaces_wrapper_spelling(self):
        # Wrapper filenames drift from catalog titles ("East of the Sun" vs
        # "East of the Sun (and West of the Moon)") — the edition carries the
        # catalog's canonical spelling so projected items don't get renamed.
        songs = [{"title": "East of the Sun", "key": "C"}]
        editions = editions_from_songs(
            songs,
            resolve_identity=lambda t: ("East of the Sun (and West of the Moon)", "sid-1"))
        assert editions[0].title == "East of the Sun (and West of the Moon)"
        assert editions[0].song_id == "sid-1"

    def test_unresolved_title_kept_as_is(self):
        editions = editions_from_songs(
            [{"title": "X", "key": "C"}], resolve_identity=lambda t: (None, None))
        assert editions == [BookEdition(title="X", key="c", options={}, song_id=None)]

    def test_missing_key_stays_none(self):
        assert editions_from_songs([{"title": "X"}]) == [
            BookEdition(title="X", key=None, options={}, song_id=None)
        ]


def _catalog_db(path: Path, rows) -> Path:
    """A minimal catalog.db: (title, filename_title, core_files, song_id) rows."""
    import json
    import sqlite3
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE songs (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT UNIQUE NOT NULL,"
        " filename_title TEXT, default_key TEXT, composer TEXT, low_note_midi INTEGER,"
        " high_note_midi INTEGER, score_id TEXT, part_name TEXT, tempo_style TEXT,"
        " tempo_source TEXT, tempo_bpm INTEGER, tempo_note_value INTEGER, time_signature TEXT,"
        " available_params TEXT, core_modified TEXT, source TEXT, core_files TEXT, song_id TEXT)")
    for title, filename_title, cores, song_id in rows:
        conn.execute("INSERT INTO songs (title, filename_title, default_key, source, core_files, song_id)"
                     " VALUES (?, ?, 'c', 'standard', ?, ?)",
                     (title, filename_title, json.dumps(cores), song_id))
    conn.commit()
    conn.close()
    return path


def _project_book(tex: str, wrappers_dir: Path, db_file: Path):
    # catalog_identity_resolver calls db.init_db, which repoints the db module's
    # process-wide path at this fixture. Put the module back afterwards, or every
    # later test in the same run that reads catalog.db through `db` (the catalog
    # route's metadata read, for one) opens this tmp file and fails.
    import db
    from tools.book_to_setlist import catalog_identity_resolver
    saved = {k: v for k, v in vars(db).items()
             if k == '_db_path' or k.startswith('_has_')}
    try:
        return editions_from_songs(main_songs_from_book(tex, wrappers_dir),
                                   catalog_identity_resolver(db_file))
    finally:
        for k, v in saved.items():
            setattr(db, k, v)


_SPRING_BE_TEX = (r'\song{Spring Is Here Bill Evans - Ab}'
                  r'{"../Standard/Spring Is Here Bill Evans - Ly - Ab Standard"}')
_SPRING_BE_WRAPPER = ('\\include "../Core/Spring Is Here.ly"\n'
                      'whatKey = af\nhideLyrics = ##t\n')


class TestWrapperResolvesByCore:
    """One row per Core: a wrapper whose own name no longer has a catalog row
    lands on the row of the Core it includes, keeping the wrapper's options."""

    def test_wrapper_of_a_collapsed_core_resolves_to_the_cores_row(self, tmp_path):
        wrappers = tmp_path / "Wrappers"
        wrappers.mkdir()
        (wrappers / "Spring Is Here Bill Evans - Ly - Ab Standard.ly").write_text(_SPRING_BE_WRAPPER)
        db = _catalog_db(tmp_path / "catalog.db", [
            ("Spring Is Here", "Spring Is Here", ["Spring Is Here.ly"], "sid-spring"),
            ("Other Song", "Other Song", ["Other Song.ly"], "sid-other"),
        ])
        assert _project_book(_SPRING_BE_TEX, wrappers, db) == [
            BookEdition(title="Spring Is Here", key="af",
                        options={"hideLyrics": True}, song_id="sid-spring")]

    def test_title_that_finds_a_row_wins_over_the_wrappers_core(self, tmp_path):
        # A wrapper can include another song's Core ("Lover Swing ... for Bb"
        # includes the Lover Waltz Core). The title already names row A, so the
        # Core's row B must not take over.
        wrappers = tmp_path / "Wrappers"
        wrappers.mkdir()
        (wrappers / "Lover Swing - Ly - C Standard.ly").write_text(
            '\\include "../Core/Lover Waltz.ly"\nwhatKey = c\n')
        db = _catalog_db(tmp_path / "catalog.db", [
            ("Lover Swing", "Lover Swing", ["Lover Swing.ly"], "sid-swing"),
            ("Lover Waltz", "Lover Waltz", ["Lover Waltz.ly"], "sid-waltz"),
        ])
        tex = r'\song{Lover Swing - C}{"../Standard/Lover Swing - Ly - C Standard"}'
        assert _project_book(tex, wrappers, db) == [
            BookEdition(title="Lover Swing", key="c", options={}, song_id="sid-swing")]

    def test_core_lookup_uses_the_first_core_only(self, tmp_path):
        wrappers = tmp_path / "Wrappers"
        wrappers.mkdir()
        db = _catalog_db(tmp_path / "catalog.db", [
            ("Row X", "Row X", ["A.ly"], "sid-x"),
            ("Row Y", "Row Y", ["Z.ly", "B.ly"], "sid-y"),  # B is its SECOND core
        ])
        # First Core A has a row: the title finds nothing, the Core lookup lands on X.
        (wrappers / "Gone One - Ly - C Standard.ly").write_text(
            '\\include "../Core/A.ly"\n\\include "../Core/B.ly"\n')
        # First Core Q has no row; B is a second Core of Row Y and must not match.
        (wrappers / "Gone Two - Ly - C Standard.ly").write_text(
            '\\include "../Core/Q.ly"\n\\include "../Core/B.ly"\n')
        tex = (r'\song{Gone One - C}{"../Standard/Gone One - Ly - C Standard"}' "\n"
               r'\song{Gone Two - C}{"../Standard/Gone Two - Ly - C Standard"}')
        assert _project_book(tex, wrappers, db) == [
            BookEdition(title="Row X", key="c", options={}, song_id="sid-x"),
            BookEdition(title="Gone Two", key="c", options={}, song_id=None)]

    def test_core_lookup_falls_back_to_title_when_two_rows_share_a_core(self, tmp_path):
        # An old catalog: both wrappers still have their own row on the one
        # Core, so the title (filename_title) names the row; the Core is not
        # asked and could not pick one of two anyway.
        wrappers = tmp_path / "Wrappers"
        wrappers.mkdir()
        (wrappers / "Spring Is Here Bill Evans - Ly - Ab Standard.ly").write_text(_SPRING_BE_WRAPPER)
        db = _catalog_db(tmp_path / "catalog.db", [
            ("Spring Is Here", "Spring Is Here", ["Spring Is Here.ly"], "sid-spring"),
            ("Spring Is Here (Bill Evans)", "Spring Is Here Bill Evans",
             ["Spring Is Here.ly"], "sid-be"),
        ])
        assert _project_book(_SPRING_BE_TEX, wrappers, db) == [
            BookEdition(title="Spring Is Here (Bill Evans)", key="af",
                        options={"hideLyrics": True}, song_id="sid-be")]

    def test_missing_wrapper_keeps_the_title_path(self, tmp_path):
        wrappers = tmp_path / "Wrappers"
        wrappers.mkdir()  # no wrapper file, so no Core to look up
        db = _catalog_db(tmp_path / "catalog.db", [
            ("Spring Is Here", "Spring Is Here", ["Spring Is Here.ly"], "sid-spring"),
        ])
        assert _project_book(_SPRING_BE_TEX, wrappers, db) == [
            BookEdition(title="Spring Is Here Bill Evans", key="af", options={}, song_id=None)]

    def test_ordinary_entry_resolves_as_by_title(self, tmp_path):
        wrappers = tmp_path / "Wrappers"
        wrappers.mkdir()
        (wrappers / "502 Blues - Ly - Am Standard.ly").write_text(
            '\\include "../Core/502 Blues.ly"\nwhatKey = a,\nnoIntro = ##t\n')
        db = _catalog_db(tmp_path / "catalog.db", [
            ("502 Blues", "502 Blues", ["502 Blues.ly"], "sid-502"),
        ])
        tex = r'\song{502 Blues - Am}{"../Standard/502 Blues - Ly - Am Standard"}'
        assert _project_book(tex, wrappers, db) == [
            BookEdition(title="502 Blues", key="am",
                        options={"noIntro": True}, song_id="sid-502")]

    def test_core_file_stays_out_of_the_interchange_json(self, tmp_path):
        (tmp_path / "Spring Is Here Bill Evans - Ly - Ab Standard.ly").write_text(_SPRING_BE_WRAPPER)
        result = book_to_setlist(_SPRING_BE_TEX, "B", None, tmp_path, "2026-11-11T00:00:00Z")
        assert result["songs"] == [{"title": "Spring Is Here Bill Evans", "key": "Ab",
                                    "params": {"hideLyrics": True}}]


class TestParsePlainBookDef:
    """Eric's newer plain two-line format: book title, then blank-line
    separated <Display Title> - <Key annotation> / ../Wrappers/<base>.ly
    pairs. No \\song macros, no \\oddstart, no comment syntax."""

    PLAIN = (
        "Happy Campers Book\n"
        "\n"
        "502 Blues - Am\n"
        "../Wrappers/502 Blues - Ly - Am Standard.ly\n"
        "\n"
        "At Sundown - C Alto\n"
        "../Wrappers/At Sundown - Ly - C Alto Voice.ly\n"
        "\n"
        "502 Blues - Cm\n"
        "../Wrappers/502 Blues - Ly - Cm Standard.ly\n"
    )

    def test_entries_parsed_in_order(self):
        entries = parse_book_def(self.PLAIN)
        assert entries == [
            Entry("song", "song", "502 Blues", "502 Blues - Ly - Am Standard"),
            Entry("song", "song", "At Sundown", "At Sundown - Ly - C Alto Voice"),
            Entry("song", "xsong", "502 Blues", "502 Blues - Ly - Cm Standard"),
        ]

    def test_trailing_key_annotation_stripped_from_title(self):
        # "At Sundown - C Alto" -> title "At Sundown", not "At Sundown - C".
        entries = parse_book_def(self.PLAIN)
        assert entries[1].title == "At Sundown"

    def test_alternate_key_gets_xsong_macro(self):
        entries = parse_book_def(self.PLAIN)
        assert entries[0].macro == "song"
        assert entries[2].macro == "xsong"
        assert entries[0].title == entries[2].title == "502 Blues"

    def test_book_title_line_not_emitted_as_entry(self):
        entries = parse_book_def(self.PLAIN)
        assert all(e.title != "Happy Campers Book" for e in entries)

    def test_dedup_keyed_on_wrapper_derived_title_not_display_line(self):
        # Display line drifts from the wrapper's own title (parenthetical
        # alternate name); alternate-key detection must still key off the
        # wrapper, matching what entry_to_song/title_from_wrapper_base uses.
        text = (
            "Test Book\n"
            "\n"
            "Black Orpheus (Manha de Carnival) - Am\n"
            "../Wrappers/Black Orpheus - Ly - Am Standard.ly\n"
            "\n"
            "Black Orpheus - Cm\n"
            "../Wrappers/Black Orpheus - Ly - Cm Standard.ly\n"
        )
        entries = parse_book_def(text)
        assert [e.macro for e in entries] == ["song", "xsong"]

    def test_integrates_with_main_songs_from_book(self, tmp_path):
        songs = main_songs_from_book(self.PLAIN, tmp_path)
        assert [(s["title"], s["key"]) for s in songs] == [
            ("502 Blues", "Am"),
            ("At Sundown", "C"),
        ]

    def test_integrates_with_book_to_setlist(self, tmp_path):
        result = book_to_setlist(self.PLAIN, "Happy Campers Book", None,
                                 tmp_path, "2026-08-06T00:00:00Z")
        titles = [s["title"] for s in result["songs"]]
        assert titles == ["502 Blues", "At Sundown", "502 Blues"]


class TestParseBookDefTexRegression:
    """The TeX macro path must parse identically after the plain-format
    fallback was added — plain parsing only runs when zero macros match."""

    TEX = r"""
\song{502 Blues - Am}{"../Standard/502 Blues - Ly - Am Standard"}
%%% \song{Dropped Song - C}{"../Standard/Dropped Song - Ly - C Standard"}
\oddstart
\dsong{Angel Eyes - Am}{"../Standard/Angel Eyes - Ly - Am Standard"}
\xsong{Angel Eyes - Cm}{"../Standard/Angel Eyes - Ly - Cm Standard"}
"""

    def test_tex_macros_still_parsed_not_plain_fallback(self):
        entries = parse_book_def(self.TEX)
        assert entries == [
            Entry("song", "song", "502 Blues - Am", "502 Blues - Ly - Am Standard"),
            Entry("oddstart", None, None, None),
            Entry("song", "dsong", "Angel Eyes - Am", "Angel Eyes - Ly - Am Standard"),
            Entry("song", "xsong", "Angel Eyes - Cm", "Angel Eyes - Ly - Cm Standard"),
        ]

    def test_empty_text_yields_no_entries(self):
        # No macros and no parseable plain blocks -> empty, not an error.
        assert parse_book_def("") == []
        assert parse_book_def("Just a title, no entries\n") == []


# --- Fake Firestore for project_to_firestore, no network involved ----------
#
# Mirrors just enough of the google-cloud-firestore surface that
# project_to_firestore touches: collection().document().get()/.update(),
# collection().where(...).get(). Backed by a plain dict so tests can both
# seed state and assert on what got written.

class _FakeDocRef:
    def __init__(self, doc_id, store):
        self.id = doc_id
        self._store = store

    def get(self):
        return _FakeDocSnap(self.id, self._store.get(self.id), self)

    def update(self, patch_data):
        assert self.id in self._store and self._store[self.id] is not None, \
            "update() called on a doc that doesn't exist"
        self._store[self.id].update(patch_data)

    def set(self, data):
        self._store[self.id] = dict(data)


class _FakeDocSnap:
    def __init__(self, doc_id, data, ref):
        self.id = doc_id
        self._data = data
        self.exists = data is not None
        self.reference = ref

    def to_dict(self):
        return dict(self._data) if self._data else {}


class _FakeQuery:
    def __init__(self, snaps):
        self._snaps = snaps

    def get(self):
        return list(self._snaps)


class _FakeCollection:
    def __init__(self, store):
        self._store = store

    def document(self, doc_id=None):
        if doc_id is None:
            doc_id = f'new-{len(self._store)}'
        return _FakeDocRef(doc_id, self._store)

    def where(self, field, _op, value):
        return _FakeQuery([
            _FakeDocSnap(doc_id, data, _FakeDocRef(doc_id, self._store))
            for doc_id, data in self._store.items()
            if data is not None and data.get(field) == value
        ])


class _FakeFirestoreClient:
    def __init__(self, setlists=None, groups=None):
        self.setlists = setlists if setlists is not None else {}
        self.groups = groups if groups is not None else {}
        self._collections = {
            "setlists": _FakeCollection(self.setlists),
            "groups": _FakeCollection(self.groups),
        }

    def collection(self, name):
        return self._collections[name]


@contextmanager
def _mock_firestore(client):
    # firebase_admin._apps non-empty skips initialize_app() (no real creds
    # needed); firestore.client() returns the fake instead of dialing out.
    with patch("firebase_admin._apps", {"[DEFAULT]": object()}), \
         patch("firebase_admin.firestore.client", return_value=client), \
         patch("firebase_admin.auth.get_user", side_effect=lambda uid: auth.UserRecord({'localId': uid})):
        yield


_EDITIONS = [BookEdition(title="502 Blues", key="a", options={}, song_id=None)]


class TestProjectToFirestoreSharing:
    """Sharing on the --project write, under the bands/setlists rethink
    (#560): `shares` carries one {'kind':'group','id':…} per --share-group and
    `groupId` mirrors the first (kept this wave, never removed). An owner-only
    setlist — no share at all — is now a legal shape, so the old "refuse to
    write a groupId-less doc" behaviour is gone; what stays is that a named
    share group must exist and that sharing is never silently clobbered."""

    def _client(self, setlist_data, groups=None):
        return _FakeFirestoreClient(setlists={"sl1": dict(setlist_data)},
                                    groups=groups or {})

    def _base_doc(self, **extra):
        return {"name": "Happy Campers", "sourceBook": "Happy Campers Book",
                "items": [], **extra}

    def test_no_share_group_projects_without_touching_sharing(self):
        client = self._client(self._base_doc())
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=False, owner_id="uid1")
        doc = client.setlists["sl1"]
        assert "groupId" not in doc and "shares" not in doc
        assert len(doc["items"]) == 1
        assert doc["ownerId"] == "uid1"

    def test_bind_by_sourcebook_query_also_projects(self):
        client = self._client(self._base_doc())
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, None,
                                 share_groups=None, dry_run=False, owner_id="uid1")
        assert len(client.setlists["sl1"]["items"]) == 1

    def test_share_group_writes_shares_and_mirrors_group_id(self):
        client = self._client(self._base_doc(), groups={"band1": {"name": "Band"}})
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band1"], dry_run=False, owner_id="uid1")
        doc = client.setlists["sl1"]
        assert doc["shares"] == [{"kind": "group", "id": "band1"}]
        assert doc["groupId"] == "band1"
        assert doc["sourceBook"] == "Happy Campers Book"

    def test_two_share_groups_both_land_first_mirrors(self):
        client = self._client(self._base_doc(),
                              groups={"band1": {"name": "A"}, "band2": {"name": "B"}})
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band1", "band2"], dry_run=False,
                                 owner_id="uid1")
        doc = client.setlists["sl1"]
        assert doc["shares"] == [{"kind": "group", "id": "band1"},
                                 {"kind": "group", "id": "band2"}]
        assert doc["groupId"] == "band1"

    def test_share_group_must_exist_in_firestore(self):
        client = self._client(self._base_doc())  # no groups seeded
        with _mock_firestore(client), pytest.raises(SystemExit) as exc:
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["ghost"], dry_run=False, owner_id="uid1")
        assert "ghost" in str(exc.value)
        assert "shares" not in client.setlists["sl1"]

    def test_existing_group_id_kept_when_flag_omitted(self):
        client = self._client(self._base_doc(groupId="band1"))
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=False, owner_id="uid1")
        assert client.setlists["sl1"]["groupId"] == "band1"

    def test_legacy_group_id_doc_gets_shares_backfilled(self):
        client = self._client(self._base_doc(groupId="band1"),
                              groups={"band1": {"name": "Band"}})
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band1"], dry_run=False, owner_id="uid1")
        assert client.setlists["sl1"]["shares"] == [{"kind": "group", "id": "band1"}]

    def test_sharing_moved_to_another_group(self):
        client = self._client(self._base_doc(groupId="band1",
                                             shares=[{"kind": "group", "id": "band1"}]),
                              groups={"band2": {"name": "New Band"}})
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band2"], dry_run=False, owner_id="uid1")
        doc = client.setlists["sl1"]
        assert doc["shares"] == [{"kind": "group", "id": "band2"}]
        assert doc["groupId"] == "band2"

    def test_missing_target_group_errors_and_keeps_old_sharing(self):
        client = self._client(self._base_doc(groupId="band1"))  # band2 not seeded
        with _mock_firestore(client), pytest.raises(SystemExit):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band2"], dry_run=False, owner_id="uid1")
        assert client.setlists["sl1"]["groupId"] == "band1"

    def test_dry_run_echoes_the_share_and_writes_nothing(self, capsys):
        client = self._client(self._base_doc())  # groups store empty on purpose
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band1"], dry_run=True, owner_id="uid1")
        # dry-run skips the existence-check read entirely (no exit even
        # though "band1" isn't in the fake groups collection) and writes
        # nothing.
        assert client.setlists["sl1"] == self._base_doc()
        out = capsys.readouterr().out
        assert "band1" in out
        assert "dry run" in out

    def test_existing_user_share_survives_a_group_change(self):
        # review item 6: merge, don't replace — a hand-added user share must
        # not be clobbered when --share-group moves the group sharing.
        client = self._client(self._base_doc(
            groupId="band1",
            shares=[{"kind": "group", "id": "band1"}, {"kind": "user", "id": "u9"}]),
            groups={"band2": {"name": "New Band"}})
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band2"], dry_run=False, owner_id="uid1")
        doc = client.setlists["sl1"]
        assert doc["shares"] == [{"kind": "group", "id": "band2"}, {"kind": "user", "id": "u9"}]
        assert doc["groupId"] == "band2"


class TestProjectToFirestoreOwnerTransition:
    """Review item 6: the owner transition and shares diff print before
    anything else, dry-run or not; a conflicting existing ownerId REFUSEs
    (exit non-zero, both uids in the message) unless --force-owner."""

    def _client(self, setlist_data, groups=None):
        return _FakeFirestoreClient(setlists={"sl1": dict(setlist_data)}, groups=groups or {})

    def _base_doc(self, **extra):
        return {"name": "Happy Campers", "sourceBook": "Happy Campers Book",
                "items": [], **extra}

    def test_dry_run_prints_owner_transition_and_shares_diff_before_returning(self, capsys):
        client = self._client(self._base_doc())  # no ownerId yet
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=True, owner_id="uid1")
        out = capsys.readouterr().out
        assert "ownerId (none) -> uid1" in out
        assert "shares unchanged" in out
        assert "dry run" in out
        assert client.setlists["sl1"] == self._base_doc()  # nothing written

    def test_matching_owner_prints_unchanged(self, capsys):
        client = self._client(self._base_doc(ownerId="uid1"))
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=True, owner_id="uid1")
        assert "ownerId unchanged (uid1)" in capsys.readouterr().out

    def test_conflicting_owner_refuses_and_exits_nonzero_without_writing(self, capsys):
        client = self._client(self._base_doc(ownerId="uid1"))
        with _mock_firestore(client), pytest.raises(SystemExit) as exc:
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=False, owner_id="uid2")
        assert exc.value.code != 0
        out = capsys.readouterr().out
        assert "REFUSE" in out and "uid1" in out and "uid2" in out
        assert client.setlists["sl1"] == self._base_doc(ownerId="uid1")  # untouched

    def test_conflicting_owner_refuses_even_on_dry_run(self, capsys):
        client = self._client(self._base_doc(ownerId="uid1"))
        with _mock_firestore(client), pytest.raises(SystemExit):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=True, owner_id="uid2")
        out = capsys.readouterr().out
        assert "ownerId uid1 -> uid2" in out  # printed BEFORE the refuse
        assert "REFUSE" in out

    def test_force_owner_overrides_the_conflict_and_writes(self, capsys):
        client = self._client(self._base_doc(ownerId="uid1"))
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=False, owner_id="uid2",
                                 force_owner=True)
        assert client.setlists["sl1"]["ownerId"] == "uid2"
        # ruled 2026-09-17: the previous owner keeps read, as with Transfer
        assert client.setlists["sl1"]["shares"] == [{"kind": "user", "id": "uid1"}]
        assert "REFUSE" not in capsys.readouterr().out

    def test_forced_dry_run_prints_the_previous_owner_share(self, capsys):
        client = self._client(self._base_doc(
            ownerId="uid1", groupId="band1", shares=[{"kind": "group", "id": "band1"}]))
        with _mock_firestore(client):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=None, dry_run=True, owner_id="uid2",
                                 force_owner=True)
        out = capsys.readouterr().out
        assert "ownerId uid1 -> uid2 (forced)" in out
        assert "shares [group:band1] -> [group:band1, user:uid1] (groupId band1)" in out
        assert client.setlists["sl1"]["ownerId"] == "uid1"  # dry run: nothing written

    def test_more_than_five_shares_refuses(self):
        existing = [{"kind": "user", "id": f"u{i}"} for i in range(5)]
        client = self._client(self._base_doc(ownerId="uid1", shares=existing),
                              groups={"band1": {"name": "B"}})
        with _mock_firestore(client), pytest.raises(SystemExit, match='at most 5 shares'):
            project_to_firestore("Happy Campers Book", _EDITIONS, "sl1",
                                 share_groups=["band1"], dry_run=False, owner_id="uid1")
        assert client.setlists["sl1"]["shares"] == existing


def test_forced_legacy_reown_preserves_first_group_share_and_content():
    client = _FakeFirestoreClient(setlists={'s': {
        'name': 'Book', 'sourceBook': 'Book', 'ownerId': 'alice', 'groupId': 'g', 'items': [],
    }})
    with _mock_firestore(client):
        project_to_firestore('Book', _EDITIONS, 's', None, False, owner_id='bob', force_owner=True)
    doc = client.setlists['s']
    assert doc['ownerId'] == 'bob'
    assert doc['groupId'] == 'g'
    assert doc['shares'] == [{'kind': 'group', 'id': 'g'}, {'kind': 'user', 'id': 'alice'}]
    assert len(doc['items']) == 1


@pytest.mark.parametrize('dry_run', [False, True])
def test_create_six_groups_refuses_before_any_set(dry_run):
    groups = {f'g{i}': {'name': str(i)} for i in range(6)}
    client = _FakeFirestoreClient(groups=groups)
    with _mock_firestore(client), pytest.raises(SystemExit):
        project_to_firestore('Book', [], None, list(groups), dry_run, create=True, owner_id='u')
    assert client.setlists == {}


@pytest.mark.parametrize('create', [False, True])
@pytest.mark.parametrize('disabled,deleted', [(True, False), (False, True)])
def test_admin_writer_refuses_dead_owner_on_create_and_unchanged_update(create, disabled, deleted):
    from copy import deepcopy
    from firebase_admin import auth
    client = _FakeFirestoreClient(setlists={} if create else {
        's': {'name': 'Book', 'sourceBook': 'Book', 'ownerId': 'u', 'shares': [], 'items': [{'id': 'keep', 'songTitle': 'Keep'}]},
    })
    before = deepcopy(client.setlists)
    def lookup(uid):
        if deleted:
            raise auth.UserNotFoundError('deleted')
        return auth.UserRecord({'localId': uid, 'disabled': disabled})
    with _mock_firestore(client), patch('firebase_admin.auth.get_user', side_effect=lookup), pytest.raises(SystemExit):
        project_to_firestore('Book', [], None if create else 's', None, False, create=create, owner_id='u')
    assert client.setlists == before


def test_unchanged_six_shares_refuses_before_projection():
    from copy import deepcopy
    row = {'name': 'Book', 'ownerId': 'u', 'items': [],
           'shares': [{'kind': 'user', 'id': f'u{i}'} for i in range(6)]}
    before = deepcopy(row)
    client = _FakeFirestoreClient(setlists={'s': row})
    with _mock_firestore(client), pytest.raises(SystemExit):
        project_to_firestore('Book', [], 's', None, False, owner_id='u')
    assert client.setlists['s'] == before


@pytest.mark.parametrize('dry_run', [False, True])
def test_create_five_groups_validates_and_preserves_exact_owner_mirror(dry_run):
    from firebase_admin import firestore
    groups = {f'g{i}': {} for i in range(5)}
    client = _FakeFirestoreClient(groups=groups)
    with _mock_firestore(client):
        project_to_firestore('Book', [], None, list(groups), dry_run, create=True, owner_id='u')
    if dry_run:
        assert client.setlists == {}
        return
    assert list(client.setlists.values()) == [{
        'name': 'Book', 'sourceBook': 'Book', 'ownerId': 'u', 'groupId': 'g0',
        'shares': [{'kind': 'group', 'id': f'g{i}'} for i in range(5)], 'items': [],
        'createdAt': firestore.SERVER_TIMESTAMP, 'updatedAt': firestore.SERVER_TIMESTAMP,
    }]


@pytest.mark.parametrize('create', [False, True])
def test_book_auth_outage_prevents_all_writes(create):
    from copy import deepcopy
    client = _FakeFirestoreClient(setlists={} if create else {'s': {'ownerId': 'u', 'shares': [], 'items': []}})
    before = deepcopy(client.setlists)
    with _mock_firestore(client), patch('firebase_admin.auth.get_user', side_effect=RuntimeError('Auth unavailable')):
        with pytest.raises(RuntimeError, match='Auth unavailable'):
            project_to_firestore('Book', [], None if create else 's', None, False, create=create, owner_id='u')
    assert client.setlists == before
