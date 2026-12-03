"""Tests for the chord-docx ingestion dry-run planner (tools/ingest_chord_docx.py).

These exercise the pure planning logic (partitioning, exclusion rules,
collision bucketing, doc-shape assembly) against small hand-built fixtures --
not the real Country Book corpus, which docs/country-book-ingestion.md
documents separately. This file is deliberately NOT in ci.yml's backend test
list: the tool writes nothing and nothing in production imports it, same
status as tools/test_docx_to_barstock.py.
"""
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tools import book_def as bb  # noqa: E402
from tools.chord_ref_resolver import index_corpus  # noqa: E402
from docx_to_barstock import parse_filename  # noqa: E402
from ingest_chord_docx import (  # noqa: E402
    build_planned_doc,
    bucket_collisions,
    categorize_exclusion,
    partition_rows,
    plan_book,
)


# ---------------------------------------------------------------------------
# partition_rows
# ---------------------------------------------------------------------------

class TestPartitionRows:
    def test_splits_wrapper_from_chords(self):
        rows = [
            {"source": "wrapper", "title": "A"},
            {"source": "chords", "title": "B"},
            {"source": "chords", "title": "C"},
        ]
        wrapper, chords = partition_rows(rows)
        assert [r["title"] for r in wrapper] == ["A"]
        assert [r["title"] for r in chords] == ["B", "C"]

    def test_empty_input(self):
        assert partition_rows([]) == ([], [])


# ---------------------------------------------------------------------------
# categorize_exclusion
# ---------------------------------------------------------------------------

class TestCategorizeExclusion:
    def test_plain_chart_is_included(self):
        row = {"resolution": "exact", "ref": "Act Naturally - Chords - E"}
        meta = parse_filename("Act Naturally - Chords - E")
        assert categorize_exclusion(row, meta) is None

    def test_stated_capo_is_held(self):
        # Country Book's actual case (docs/country-book-ingestion.md §3c).
        row = {"resolution": "exact", "ref": "Cold Cold World - Chords - C to E Capo 4"}
        meta = parse_filename("Cold Cold World - Chords - C to E Capo 4")
        assert categorize_exclusion(row, meta) == "capo_hold"

    def test_old_style_derived_capo_is_also_held(self):
        row = {"resolution": "exact", "ref": "Photograph - Capo 2 Chords - A"}
        meta = parse_filename("Photograph - Capo 2 Chords - A")
        assert categorize_exclusion(row, meta) == "capo_hold"

    def test_capo_mismatch_is_its_own_category(self):
        # The exact Country Book case (docs/country-book-ingestion.md §3d).
        row = {"resolution": "exact", "ref": "Me and Bobby McGee - Chords - C to D"}
        meta = parse_filename("Me and Bobby McGee - Chords - C to D")
        assert categorize_exclusion(row, meta) == "capo_mismatch"

    def test_pick_list_with_different_key_is_wrong_key_pending_eric(self):
        # The Sally Sue Brown shape: book asks Dm, resolver hands back Gm.
        row = {"resolution": "pick-list", "ref": "Sally Sue Brown - Chords - Dm"}
        meta = parse_filename("Sally Sue Brown - Chords - Gm")
        assert categorize_exclusion(row, meta) == "wrong_key_pending_eric"

    def test_pick_list_with_same_key_is_included(self):
        # A pick-list rescue that happens to land on the SAME key the book
        # asked for (e.g. a punctuation-only filename drift) is not a data
        # problem and should convert normally.
        row = {"resolution": "pick-list", "ref": "Some Song - Chords - E"}
        meta = parse_filename("Some Song - Chords - E")
        assert categorize_exclusion(row, meta) is None

    def test_exact_resolution_never_triggers_wrong_key_check(self):
        # wrong_key_pending_eric only applies to pick-list resolutions -- an
        # exact match by definition resolved to the file the book asked for.
        row = {"resolution": "exact", "ref": "Route 66 - Chords - G"}
        meta = parse_filename("Route 66 - Chords - G")
        assert categorize_exclusion(row, meta) is None

    def test_wrong_key_check_takes_priority_over_capo(self):
        # A pick-list rescue that ALSO happens to be a capo file: the wrong-key
        # data problem is reported, not silently folded into the capo hold.
        row = {"resolution": "pick-list", "ref": "Weird Song - Chords - Dm"}
        meta = parse_filename("Weird Song - Chords - C to Gm Capo 5")
        assert categorize_exclusion(row, meta) == "wrong_key_pending_eric"


# ---------------------------------------------------------------------------
# plan_book — small synthetic corpus, real book_def.Entry + resolver +
# converter machinery (reused, not reimplemented), one on-disk .docx per
# planned song (excluded rows never reach convert_docx_to_barstock, so they
# don't need a real file — only a corpus_index entry).
# ---------------------------------------------------------------------------

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _make_docx(path, lines):
    body = "".join(
        f'<w:p><w:r><w:t xml:space="preserve">{line}</w:t></w:r></w:p>' for line in lines
    )
    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>'
    )
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("word/document.xml", xml)


def _entry(title, wrapper_base, source="chords"):
    return bb.Entry(kind="song", macro="song", title=title,
                     wrapper_base=wrapper_base, source=source)


class TestPlanBook:
    def _corpus(self, tmp_path):
        # Only the file that will actually be converted (Song One) needs real
        # content; the capo/mismatch/pick-list files are excluded before any
        # conversion happens and only need to exist in the filename index.
        _make_docx(tmp_path / "Song One - Chords - E.docx", [
            "Song One", "Traditional",
            "| E | E | B7 | B7 |",
            "^Some words ^here",
        ])
        # Song Four's exact-key file exists for the pick-list rescue to find.
        _make_docx(tmp_path / "Song Four - Chords - Gm.docx", [
            "Song Four", "| Gm | Gm |", "^More ^words",
        ])
        filenames = [
            "Song One - Chords - E.docx",
            "Song Two - Chords - C to E Capo 4.docx",       # capo_hold
            "Me and Bobby McGee - Chords - C to D.docx",     # capo_mismatch
            "Song Four - Chords - Gm.docx",                  # pick-list target
        ]
        return filenames

    def test_full_plan_partitions_correctly(self, tmp_path):
        filenames = self._corpus(tmp_path)
        corpus_index = index_corpus(filenames)
        winners = {}  # "Song Four" rescued via the single-other-key fallback, not a winner
        entries = [
            _entry("Song Five", "Song Five - Ly - C", source="wrapper"),
            _entry("Song One", "Song One - Chords - E"),
            _entry("Song Two", "Song Two - Chords - C to E Capo 4"),
            _entry("Me and Bobby McGee", "Me and Bobby McGee - Chords - C to D"),
            _entry("Song Four", "Song Four - Chords - Dm"),  # not on disk -> pick-list rescue
        ]

        plan = plan_book(entries, corpus_index, winners, str(tmp_path))

        assert len(plan["wrapper_rows"]) == 1
        assert plan["missing_rows"] == []
        assert len(plan["excluded"]["capo_hold"]) == 1
        assert plan["excluded"]["capo_hold"][0]["title"] == "Song Two"
        assert len(plan["excluded"]["capo_mismatch"]) == 1
        assert plan["excluded"]["capo_mismatch"][0]["title"] == "Me and Bobby McGee"
        # Song Four's ref asked for Dm; the only file on disk is Gm -> wrong-key hold.
        assert len(plan["excluded"]["wrong_key_pending_eric"]) == 1
        assert plan["excluded"]["wrong_key_pending_eric"][0]["title"] == "Song Four"

        assert len(plan["planned"]) == 1
        planned_titles = [p["parsed"]["title"] for p in plan["planned"]]
        assert planned_titles == ["Song One"]
        # The converter + parse_chart round trip actually ran.
        assert plan["planned"][0]["parsed"]["key"] == "E"

    def test_missing_ref_is_reported_not_silently_dropped(self, tmp_path):
        corpus_index = index_corpus([])
        entries = [_entry("Ghost Song", "Ghost Song - Chords - C")]
        plan = plan_book(entries, corpus_index, {}, str(tmp_path))
        assert len(plan["missing_rows"]) == 1
        assert plan["planned"] == []
        assert all(v == [] for v in plan["excluded"].values())


# ---------------------------------------------------------------------------
# build_planned_doc
# ---------------------------------------------------------------------------

class _FakeConv:
    def __init__(self, chart, warnings):
        self.chart = chart
        self.warnings = warnings


class TestBuildPlannedDoc:
    def _item(self):
        row = {"resolved_file": "Act Naturally - Chords - E.docx"}
        meta = parse_filename("Act Naturally - Chords - E")
        conv = _FakeConv("Title: Act Naturally\nKey: E\n\n[1]\n| E | E |\n", ["one warning"])
        parsed = {"title": "Act Naturally", "author": "Vonie Morrison",
                   "key": "E", "tempo": None, "timeSignature": "4/4"}
        return {"row": row, "meta": meta, "conversion": conv, "parsed": parsed}

    def test_mirrors_the_real_publish_field_set(self):
        doc = build_planned_doc(self._item(), "Country Book", "abc123", "def456")
        # Field-for-field parity with app.py's songwriter_save() barstock
        # write (app.py:2523-2554), plus ingest-only provenance appended.
        expected_publish_fields = {
            "title", "format", "ownerId", "defaultKey", "composer", "tempoBpm",
            "tempoStyle", "tempoSource", "tempoNoteValue", "timeSignature",
            "lowNoteMidi", "highNoteMidi", "availableParams", "coreFiles",
            "coreModified", "scoreId", "partName", "s3SourceKey", "chartContent",
            "draftId", "audiences", "ingestSource", "updatedAt", "firstPublishedAt",
        }
        assert expected_publish_fields <= set(doc.keys())
        assert doc["title"] == "Act Naturally"
        assert doc["format"] == "barstock"
        assert doc["defaultKey"] == "E"
        assert doc["composer"] == "Vonie Morrison"
        assert doc["chartContent"] == self._item()["conversion"].chart
        assert doc["audiences"] == ["public"]

    def test_owner_id_is_deliberately_unset(self):
        # Ownership/audience for ingested rows is an open decision
        # (docs/country-book-ingestion.md §6 step 3) -- this tool must not
        # quietly pick one.
        doc = build_planned_doc(self._item(), "Country Book", None, None)
        assert doc["ownerId"] is None

    def test_provenance_fields_present(self):
        doc = build_planned_doc(self._item(), "Country Book", "abc123", "def456")
        assert doc["sourceRepo"] == "neonscribe/chord-docx"
        assert doc["sourceCommit"] == "abc123"
        assert doc["sourceFilename"] == "Act Naturally - Chords - E.docx"
        assert doc["bookName"] == "Country Book"
        assert doc["bookCommit"] == "def456"
        assert doc["ingestWarningCount"] == 1

    def test_title_falls_back_to_filename_meta_when_parse_chart_found_none(self):
        item = self._item()
        item["parsed"] = {**item["parsed"], "title": ""}
        doc = build_planned_doc(item, "Country Book", None, None)
        assert doc["title"] == "Act Naturally"  # from meta.title, not parsed

    def test_planned_doc_is_first_published_when_it_is_written(self):
        # #902: a doc this tool creates carries firstPublishedAt like a hand
        # publish does: the write time, in the stored form.
        from datetime import datetime, timezone
        now = datetime(2026, 11, 6, 17, 0, 0, 250000, tzinfo=timezone.utc)
        doc = build_planned_doc(self._item(), "Country Book", None, None, now=now)
        assert doc["firstPublishedAt"] == "2026-11-06T17:00:00.250Z"
        assert doc["updatedAt"] == now

    def test_a_plan_without_a_write_time_carries_no_stamp(self):
        # The planner passes no `now` (it writes nothing), so updatedAt is None
        # and the stamp is too; a writer that passes `now` gets both.
        doc = build_planned_doc(self._item(), "Country Book", None, None)
        assert "firstPublishedAt" in doc
        assert doc["firstPublishedAt"] is None

    def test_planned_doc_has_ingest_source_not_synced_from(self):
        doc = build_planned_doc(self._item(), "Country Book", "abc123", "def456")
        # app.py locks ANY truthy syncedFrom (edit app.py:2686, unpublish :2599,
        # overwrite :2472) -- ingested rows must be Eric-editable per #304.
        assert "syncedFrom" not in doc
        assert doc["ingestSource"] == "chord-docx"


# ---------------------------------------------------------------------------
# bucket_collisions
# ---------------------------------------------------------------------------

class TestBucketCollisions:
    def test_buckets_by_existing_format(self):
        docs = [
            {"title": "Brand New Song"},
            {"title": "Route 66"},
            {"title": "Be Nice"},
        ]
        catalog = {"Route 66": "standard", "Be Nice": "barstock"}
        clean, lily, barstock = bucket_collisions(docs, catalog)
        assert [d["title"] for d in clean] == ["Brand New Song"]
        assert [d["title"] for d, _fmt in lily] == ["Route 66"]
        assert [d["title"] for d, _fmt in barstock] == ["Be Nice"]

    def test_custom_format_counts_as_lilypond_collision(self):
        docs = [{"title": "My Custom Chart"}]
        catalog = {"My Custom Chart": "custom"}
        clean, lily, barstock = bucket_collisions(docs, catalog)
        assert clean == []
        assert [d["title"] for d, fmt in lily] == ["My Custom Chart"]
        assert fmt_of(lily) == "custom"
        assert barstock == []

    def test_title_match_is_exact_not_folded(self):
        # "Song identity = title string" (CLAUDE.md) -- no case-folding, no
        # punctuation-loosening at this layer. A near-miss must NOT be
        # silently treated as the same song.
        docs = [{"title": "Boppin' The Blues"}]
        catalog = {"Boppin’ the Blues": "standard"}  # curly apostrophe, different case
        clean, lily, barstock = bucket_collisions(docs, catalog)
        assert [d["title"] for d in clean] == ["Boppin' The Blues"]
        assert lily == []

    def test_empty_catalog_means_everything_is_clean(self):
        docs = [{"title": "A"}, {"title": "B"}]
        clean, lily, barstock = bucket_collisions(docs, {})
        assert len(clean) == 2
        assert lily == barstock == []


def fmt_of(pairs):
    return pairs[0][1]
