"""Tests for tools/chord_ref_resolver.py and the chord-ref half of book_def.

Eric's books interleave `../Wrappers/*.ly` refs (catalog songs) with
`../Chords/*.pdf` refs (Word sources in the separate chord-docx repo, not
ingested). Reading the second as if it were the first produced garbage titles
and blocked projection of four books. These pin the split, the resolution
ladder, and the guard that keeps a chord ref out of a projected setlist.

Fixtures are miniature book files in both of Eric's formats -- the TeX macro
format and the newer plain two-line format -- because the chord refs appear in
both.
"""
import json

import pytest

from tools.book_def import Entry, parse_book_def, source_of_ref
from tools.book_to_setlist import book_to_setlist, projectable_entries
from tools.chord_ref_resolver import (
    build_report,
    chord_title,
    coverage,
    index_corpus,
    resolve_book,
    resolve_ref,
)

PLAIN_BOOK = """Country Book

Act Naturally - E
../Wrappers/Act Naturally - Ly - E Standard.ly

Wagon Wheel - Chords - A
../Chords/Wagon Wheel - Chords - A.pdf

Fraulein - Chords - F
../Chords/Fraulein - Chords - F.pdf
"""

# Eric's macro format is \song{Title}{"path"} -- title first, quoted path
# second (lilypond-data/TeX/Entry.texsample).
TEX_BOOK = r"""
\song{Act Naturally}{"../Wrappers/Act Naturally - Ly - E Standard"}
\song{Wagon Wheel}{"../Chords/Wagon Wheel - Chords - A.pdf"}
%%% \song{Dropped Song}{"../Chords/Dropped Song - Chords - C.pdf"}
"""


class TestSourceOfRef:
    @pytest.mark.parametrize("path,want", [
        ("../Wrappers/Act Naturally - Ly - E Standard.ly", "wrapper"),
        ("../Chords/Wagon Wheel - Chords - A.pdf", "chords"),
        ("../chords/wagon wheel.pdf", "chords"),      # case-folded
        # Only ../Chords/ is a separate corpus. Books point at ../Wrappers/
        # today and ../Standard/ historically, and Eric's "Chords and Bass"
        # references turned out to be wrappers -- so everything else reads as
        # a wrapper, exactly as this parser always assumed.
        ("../Standard/502 Blues - Ly - Am Standard", "wrapper"),
        ("../Bass/Something.ly", "wrapper"),
        ("Act Naturally.ly", "wrapper"),              # bare name, no directory
    ])
    def test_classification(self, path, want):
        assert source_of_ref(path) == want


class TestBookDefRecordsTheSource:
    def test_plain_format(self):
        entries = parse_book_def(PLAIN_BOOK)
        assert [e.source for e in entries] == ["wrapper", "chords", "chords"]

    def test_tex_format(self):
        entries = [e for e in parse_book_def(TEX_BOOK) if e.kind == "song"]
        assert [e.source for e in entries] == ["wrapper", "chords"]

    def test_a_commented_out_chord_ref_is_still_ignored(self):
        refs = [e.wrapper_base for e in parse_book_def(TEX_BOOK)]
        assert not any("Dropped Song" in r for r in refs)

    def test_wrapper_entries_default_to_wrapper_source(self):
        # Entry is constructed positionally elsewhere; the default must hold.
        assert Entry("song", "song", "t", "base").source == "wrapper"


class TestChordTitle:
    @pytest.mark.parametrize("base,want", [
        ("Wagon Wheel - Chords - A", "Wagon Wheel"),
        ("Cold Cold World - Chords - C to E Capo 4", "Cold Cold World"),
        ("Forbidden Wine - Chords", "Forbidden Wine"),
        ("A Song for You", "A Song for You"),
    ])
    def test_strips_the_record_fields(self, base, want):
        assert chord_title(base) == want


class TestResolveRef:
    CORPUS = [
        "Wagon Wheel - Chords - A.docx",
        "Boppin’ the Blues - Chords - C.docx",
        "Fraulein - Chords - A.docx",
        "Fraulein - Chords - E.docx",
        "Sleepwalk Companion - Bass - C.docx",
    ]

    def _resolve(self, ref, winners=None):
        return resolve_ref(ref, index_corpus(self.CORPUS), winners or {})

    def test_exact_basename_match(self):
        res, path, _ = self._resolve("Wagon Wheel - Chords - A")
        assert res == "exact" and path == "Wagon Wheel - Chords - A.docx"

    def test_smart_quote_difference_resolves_loosely(self):
        # The book spells it with a straight quote, the repo with U+2019.
        res, path, _ = self._resolve("Boppin' The Blues - Chords - C")
        assert res == "loose" and path == "Boppin’ the Blues - Chords - C.docx"

    def test_a_missing_key_falls_through_to_the_pick_list(self):
        # Book wants Fraulein in D; the repo has A and E. Eric: one song.
        res, path, note = self._resolve(
            "Fraulein - Chords - D", winners={"fraulein": "Fraulein - Chords - E.docx"})
        assert res == "pick-list" and path == "Fraulein - Chords - E.docx"
        assert "absent" in note

    def test_ambiguity_without_a_pick_list_is_reported_not_guessed(self):
        res, path, note = self._resolve("Fraulein - Chords - D")
        assert res == "missing" and path is None
        assert "title present in other keys" in note

    def test_a_single_alternate_key_is_rescued_without_a_pick_list(self):
        res, path, _ = self._resolve("Wagon Wheel - Chords - G")
        assert res == "pick-list" and path == "Wagon Wheel - Chords - A.docx"

    def test_a_title_with_no_source_is_missing(self):
        res, path, note = self._resolve("The Weight - Chords - A")
        assert res == "missing" and path is None and "no source file" in note


class TestResolveBookAndCoverage:
    def test_wrappers_and_chords_are_counted_separately(self):
        entries = parse_book_def(PLAIN_BOOK)
        rows = resolve_book(entries, index_corpus([
            "Wagon Wheel - Chords - A.docx",
        ]), {})
        c = coverage(rows)
        assert c == {
            "refs": 3,
            "via_wrappers": 1,
            "via_chord_docx": 1,
            "missing": 1,
            "by_resolution": {"wrapper": 1, "exact": 1, "loose": 0,
                              "pick-list": 0, "missing": 1},
            "projectable_today": 1,
        }

    def test_projectable_today_never_counts_an_uningested_chord_chart(self):
        # The number that matters for a projection run: a resolved chord ref is
        # a found SOURCE, not a catalog song.
        entries = parse_book_def(PLAIN_BOOK)
        rows = resolve_book(entries, index_corpus([
            "Wagon Wheel - Chords - A.docx", "Fraulein - Chords - F.docx",
        ]), {})
        c = coverage(rows)
        assert c["via_chord_docx"] == 2 and c["projectable_today"] == 1

    def test_the_resolved_title_is_the_song_name_not_the_filename(self):
        entries = parse_book_def(PLAIN_BOOK)
        rows = resolve_book(entries, index_corpus(["Wagon Wheel - Chords - A.docx"]), {})
        chord_rows = [r for r in rows if r["source"] == "chords"]
        assert chord_rows[0]["title"] == "Wagon Wheel"


class TestBuildReport:
    def _write(self, tmp_path, pick_list=None):
        tex = tmp_path / "TeX"
        tex.mkdir()
        (tex / "Country Book.book").write_text(PLAIN_BOOK)
        corpus = tmp_path / "chord-docx"
        corpus.mkdir()
        for name in ("Wagon Wheel - Chords - A.docx", "Fraulein - Chords - E.docx"):
            (corpus / name).write_text("x")
        return tex, corpus

    def test_report_shape(self, tmp_path):
        tex, corpus = self._write(tmp_path)
        report = build_report(tex, corpus)
        assert report["corpus_files"] == 2
        assert [b["book"] for b in report["books"]] == ["Country Book"]
        c = report["books"][0]["coverage"]
        assert (c["refs"], c["via_wrappers"], c["via_chord_docx"]) == (3, 1, 2)

    def test_a_pick_list_rescues_a_key_the_repo_does_not_have(self, tmp_path):
        tex, corpus = self._write(tmp_path)
        # The book wants Fraulein in F; only E exists, and the pick list says E.
        pick_list = {"titles": [
            {"title": "Fraulein", "winner": "Fraulein - Chords - E.docx"}]}
        report = build_report(tex, corpus, pick_list)
        row = next(r for r in report["books"][0]["entries"]
                   if r["title"] == "Fraulein")
        assert row["resolution"] == "pick-list"
        assert row["resolved_file"] == "Fraulein - Chords - E.docx"
        assert report["pick_list_winners"] == 1

    def test_a_pick_list_with_no_winner_is_not_used(self, tmp_path):
        tex, corpus = self._write(tmp_path)
        pick_list = {"titles": [{"title": "Fraulein", "winner": None}]}
        report = build_report(tex, corpus, pick_list)
        assert report["pick_list_winners"] == 0

    def test_report_is_json_serializable(self, tmp_path):
        tex, corpus = self._write(tmp_path)
        json.dumps(build_report(tex, corpus))


class TestProjectionGuard:
    def test_chord_refs_are_kept_out_of_a_projected_setlist(self, tmp_path):
        # Without this, the setlist gains items titled "Wagon Wheel - Chords"
        # that resolve to nothing in the catalog.
        out = book_to_setlist(PLAIN_BOOK, "Country Book", None, tmp_path, "now")
        assert [s["title"] for s in out["songs"]] == ["Act Naturally"]

    def test_the_split_is_reported_not_silent(self):
        kept, skipped = projectable_entries(parse_book_def(PLAIN_BOOK))
        assert len(kept) == 1 and len(skipped) == 2
        assert all(e.source == "chords" for e in skipped)

    def test_a_wrapper_only_book_is_unaffected(self, tmp_path):
        book = ("Manine\n\nAct Naturally - E\n"
                "../Wrappers/Act Naturally - Ly - E Standard.ly\n")
        out = book_to_setlist(book, "Manine", None, tmp_path, "now")
        assert len(out["songs"]) == 1
