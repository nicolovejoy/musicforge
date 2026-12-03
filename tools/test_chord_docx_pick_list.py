"""Tests for tools/chord_docx_pick_list.py.

The interesting behaviour here is a git one -- picking on the last commit that
changed a file's CONTENT rather than the last commit that touched its path --
so these build real git repositories with controlled commit dates rather than
mocking the date lookup. Eric's 2026-08-07 rename pass is the case that makes
the distinction load-bearing, and it is reproduced literally below.

Not in ci.yml's backend list: this tool is part of the chord-docx spike.
"""
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from chord_docx_pick_list import (  # noqa: E402
    build_pick_list,
    git_dates,
    group_by_title,
    pick,
)


def _run(repo, *args, when=None):
    env = None
    if when:
        env = {"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
    subprocess.run(
        ["git", "-C", str(repo), "-c", "commit.gpgsign=false",
         "-c", "user.name=T", "-c", "user.email=t@example.com", *args],
        check=True, capture_output=True, text=True,
        env={**_base_env(), **(env or {})},
    )


def _base_env():
    import os
    return {k: v for k, v in os.environ.items()}


@pytest.fixture
def repo(tmp_path):
    """A miniature chord-docx: a git repo of .docx-named files."""
    r = tmp_path / "chord-docx"
    r.mkdir()
    _run(r, "init", "-q", "-b", "main")
    return r


def _add(repo, name, body, when):
    (repo / name).write_text(body)
    _run(repo, "add", name)
    _run(repo, "commit", "-q", "-m", f"add {name}", when=when)


class TestGitDates:
    def test_last_commit_and_last_content_commit_diverge_after_a_rename(self, repo):
        _add(repo, "Cold Cold World - Capo 4 Chords - E.docx", "chart",
             "2026-01-05T12:00:00+00:00")
        _run(repo, "mv", "Cold Cold World - Capo 4 Chords - E.docx",
             "Cold Cold World - Chords - C to E Capo 4.docx")
        _run(repo, "commit", "-q", "-m", "regularize capo filenames",
             when="2026-08-07T09:00:00+00:00")

        last, content = git_dates(repo, "Cold Cold World - Chords - C to E Capo 4.docx")
        assert last.startswith("2026-08-07")
        assert content.startswith("2026-01-05")

    def test_an_edit_after_a_rename_is_a_content_commit(self, repo):
        _add(repo, "Song - Chords - A.docx", "v1", "2026-01-05T12:00:00+00:00")
        _run(repo, "mv", "Song - Chords - A.docx", "Song - Chords - B.docx")
        _run(repo, "commit", "-q", "-m", "rename", when="2026-02-01T12:00:00+00:00")
        (repo / "Song - Chords - B.docx").write_text("v2")
        _run(repo, "add", ".")
        _run(repo, "commit", "-q", "-m", "edit", when="2026-03-01T12:00:00+00:00")

        last, content = git_dates(repo, "Song - Chords - B.docx")
        assert last.startswith("2026-03-01") and content.startswith("2026-03-01")

    def test_an_untracked_file_has_no_history(self, repo):
        _add(repo, "Song - Chords - A.docx", "v1", "2026-01-05T12:00:00+00:00")
        (repo / "Untracked - Chords - C.docx").write_text("x")
        assert git_dates(repo, "Untracked - Chords - C.docx") == (None, None)


class TestGrouping:
    def test_alternate_keys_of_one_title_group_together(self):
        groups = group_by_title([
            "Fraulein - Chords - A.docx",
            "Fraulein - Chords - E.docx",
            "Fraulein - Chords - F.docx",
        ])
        assert len(groups) == 1
        assert sorted(r["key"] for r in next(iter(groups.values()))) == ["A", "E", "F"]

    def test_smart_quotes_and_case_fold_into_one_title(self):
        # 940 smart quotes in this corpus -- the #251 class of problem.
        groups = group_by_title([
            "Boppin' The Blues - Chords - A.docx",
            "Boppin’ the Blues - Chords - C.docx",
        ])
        assert len(groups) == 1

    def test_different_songs_stay_apart(self):
        assert len(group_by_title([
            "Fraulein - Chords - A.docx",
            "Act Naturally - Chords - E.docx",
        ])) == 2


class TestPick:
    def _rows(self, *specs):
        return [{"file": f, "kind": k, "last_content_commit": d}
                for f, k, d in specs]

    def test_newest_content_commit_wins(self):
        winner, review, _ = self._pick(
            ("a.docx", "chords", "2026-01-01T00:00:00+00:00"),
            ("b.docx", "chords", "2026-05-01T00:00:00+00:00"),
        )
        assert winner["file"] == "b.docx" and review is False

    def test_a_tie_is_referred_to_a_human_not_broken(self):
        winner, review, reason = self._pick(
            ("a.docx", "chords", "2026-05-01T00:00:00+00:00"),
            ("b.docx", "chords", "2026-05-01T00:00:00+00:00"),
        )
        assert winner is None and review is True and "tie" in reason

    def test_a_missing_history_blocks_the_pick(self):
        winner, review, reason = self._pick(
            ("a.docx", "chords", "2026-05-01T00:00:00+00:00"),
            ("b.docx", "chords", None),
        )
        assert winner is None and review is True and "b.docx" in reason

    def test_bass_and_lyrics_never_compete(self):
        winner, review, _ = self._pick(
            ("song - Chords - C.docx", "chords", "2026-01-01T00:00:00+00:00"),
            ("song - Bass - C.docx", "bass", "2026-09-09T00:00:00+00:00"),
        )
        assert winner["file"] == "song - Chords - C.docx" and review is False

    def test_a_title_with_no_chord_chart_needs_review(self):
        winner, review, reason = self._pick(
            ("song - Lyrics.docx", "lyrics", "2026-01-01T00:00:00+00:00"),
        )
        assert winner is None and review is True and "no chord chart" in reason

    def _pick(self, *specs):
        return pick(self._rows(*specs))


class TestBuildPickList:
    def test_end_to_end_pick_survives_a_rename_pass(self, repo):
        # Three keys of one song. The A file was edited most recently, then
        # every capo-style name was regularized in one later commit.
        _add(repo, "Fraulein - Chords - F.docx", "F chart", "2026-01-01T12:00:00+00:00")
        _add(repo, "Fraulein - Capo 2 Chords - A.docx", "A chart",
             "2026-03-01T12:00:00+00:00")
        _add(repo, "Fraulein - Chords - E.docx", "E chart", "2026-02-01T12:00:00+00:00")
        _run(repo, "mv", "Fraulein - Capo 2 Chords - A.docx",
             "Fraulein - Chords - G to A Capo 2.docx")
        _run(repo, "commit", "-q", "-m", "regularize capo filenames",
             when="2026-08-07T09:00:00+00:00")

        data = build_pick_list(repo)
        assert data["counts"]["multi_key_titles"] == 1
        entry = data["titles"][0]
        assert entry["winner"] == "Fraulein - Chords - G to A Capo 2.docx"
        assert entry["needs_review"] is False
        # The losers are recorded with their dates, so the pick is auditable.
        losers = {r["file"]: r["last_content_commit"] for r in entry["files"]
                  if not r["winner"]}
        assert set(losers) == {"Fraulein - Chords - F.docx", "Fraulein - Chords - E.docx"}
        assert losers["Fraulein - Chords - E.docx"].startswith("2026-02-01")
        assert data["counts"]["renamed_only_since"] == 1

    def test_picking_on_last_commit_would_have_chosen_differently(self, repo):
        # The guard rail, stated as a test: the rename is the newest touch on
        # the E file, but the A file holds the newest actual edit.
        _add(repo, "Song - Chords - A.docx", "A", "2026-03-01T12:00:00+00:00")
        _add(repo, "Song - Capo 2 Chords - E.docx", "E", "2026-01-01T12:00:00+00:00")
        _run(repo, "mv", "Song - Capo 2 Chords - E.docx",
             "Song - Chords - D to E Capo 2.docx")
        _run(repo, "commit", "-q", "-m", "regularize", when="2026-08-07T09:00:00+00:00")

        entry = build_pick_list(repo)["titles"][0]
        assert entry["winner"] == "Song - Chords - A.docx"
        renamed = next(r for r in entry["files"] if r["file"].endswith("Capo 2.docx"))
        assert renamed["last_commit"].startswith("2026-08-07")     # newest touch
        assert renamed["last_content_commit"].startswith("2026-01-01")

    def test_single_key_titles_are_recorded_but_not_contested(self, repo):
        _add(repo, "Act Naturally - Chords - E.docx", "x", "2026-01-01T12:00:00+00:00")
        data = build_pick_list(repo)
        assert data["counts"]["multi_key_titles"] == 0
        assert data["titles"][0]["winner"] == "Act Naturally - Chords - E.docx"

    def test_companions_are_listed_beside_the_winner(self, repo):
        _add(repo, "Arm's Length Away - Chords - C.docx", "c",
             "2026-01-01T12:00:00+00:00")
        _add(repo, "Arm's Length Away - Bass - C.docx", "b",
             "2026-06-01T12:00:00+00:00")
        entry = build_pick_list(repo)["titles"][0]
        assert entry["winner"] == "Arm's Length Away - Chords - C.docx"
        assert [r["file"] for r in entry["companions"]] == [
            "Arm's Length Away - Bass - C.docx"]

    def test_the_corpus_head_is_recorded_so_the_list_can_be_re_derived(self, repo):
        _add(repo, "Song - Chords - C.docx", "x", "2026-01-01T12:00:00+00:00")
        assert len(build_pick_list(repo)["corpus_head"]) == 40
