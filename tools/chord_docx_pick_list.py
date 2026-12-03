#!/usr/bin/env python3
"""Pick the definitive .docx per song where chord-docx holds several.

Eric on #252 (2026-08-07): the ~24 titles that exist in two or three keys are
ONE SONG, not separate charts, and "the definitive file is the one with the most
recent file-write-date. Once automatic transposition exists there should be only
one file per song."

The write date cannot come from the filesystem. A git clone writes every file at
checkout time, so `stat` reports the clone date for all 339 files and would pick
a winner at random. The date has to come from git history.

Two dates are recorded per file and they are not the same thing:

  last_commit          the newest commit touching the path at all
  last_content_commit  the newest commit that CHANGED THE CONTENT

They diverge because of Eric's own 2026-08-07 rename pass (`6ac8d08`), which
regularized the capo filenames without editing a single chart. Every renamed
file's `last_commit` is that one commit, so picking on it would call the rename
the most recent write and hand the crown to whichever alternate key happened to
be renamed. The pick uses `last_content_commit`.

Ties are not broken. Two files whose newest content commit is the same instant
are almost always one commit that added both, which says nothing about which
Eric plays; the group is emitted with winner=null and needs_review=true.

Non-chord kinds (Bass, Lyrics) are not alternate keys of the chord chart -- they
are different documents about the same song. They are listed as `companions` and
never compete.

Usage:
    python3 tools/chord_docx_pick_list.py ../chord-docx
    python3 tools/chord_docx_pick_list.py ../chord-docx --out tests/fixtures/chord-docx-pick-list.json
    python3 tools/chord_docx_pick_list.py ../chord-docx --table
"""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from docx_to_barstock import _loose, parse_filename  # noqa: E402

SCHEMA_VERSION = 1


# ---------------------------------------------------------------------------
# git dates
# ---------------------------------------------------------------------------

def _git(repo, *args):
    out = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True, text=True, check=False,
    )
    if out.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {out.stderr.strip()}")
    return out.stdout


def git_dates(repo, relpath):
    """(last_commit, last_content_commit) as ISO-8601 committer dates.

    `--follow` walks through renames so a file that Eric renamed keeps the
    history it had under its old name. A commit is treated as content-changing
    unless its only recorded status for this path is a similarity-100 rename --
    that is precisely the shape of a pure rename, and precisely what the
    2026-08-07 regularization pass produced.

    Either value may be None: a file that git does not track has no history.
    """
    raw = _git(repo, "log", "--follow", "--find-renames",
               "--format=%x00%cI", "--name-status", "--", relpath)
    last_commit = last_content = None
    for chunk in raw.split("\x00"):
        chunk = chunk.strip("\n")
        if not chunk.strip():
            continue
        lines = chunk.split("\n")
        date = lines[0].strip()
        statuses = [ln.split("\t")[0] for ln in lines[1:] if ln.strip()]
        if last_commit is None:
            last_commit = date
        # R100 is a rename with no content change; R097, M, A all changed bytes.
        if last_content is None and any(s != "R100" for s in statuses):
            last_content = date
    return last_commit, last_content


# ---------------------------------------------------------------------------
# grouping and picking
# ---------------------------------------------------------------------------

def group_by_title(filenames):
    """Fold filenames into {canonical title: [rows]} using the chord-docx grammar.

    Titles are folded with the converter's own `_loose` (case, smart quotes,
    punctuation, accents) so `Boppin' The Blues` and `Boppin’ the Blues` are one
    song -- the #251 class of problem, which this corpus has 940 instances of.
    """
    groups = {}
    for name in sorted(filenames):
        base = os.path.splitext(os.path.basename(name))[0]
        meta = parse_filename(base)
        row = {
            "file": os.path.basename(name),
            "title": meta.title,
            "kind": meta.kind,
            "key": meta.sounding_key,
            "shape_key": meta.shape_key,
            "fret": meta.capo,
        }
        groups.setdefault(_loose(meta.title), []).append(row)
    return groups


def pick(rows):
    """Choose the definitive row. Returns (winner|None, needs_review, reason).

    Only `chords` rows compete. The winner is the one whose newest
    content-changing commit is latest; a tie leaves the choice to a human.
    """
    contenders = [r for r in rows if r["kind"] == "chords"]
    if not contenders:
        return None, True, "no chord chart among these files"
    if len(contenders) == 1:
        return contenders[0], False, "only one chord chart"
    dated = [r for r in contenders if r.get("last_content_commit")]
    if not dated:
        return None, True, "no git history for any candidate"
    if len(dated) < len(contenders):
        undated = ", ".join(r["file"] for r in contenders if r not in dated)
        return None, True, f"missing git history for {undated}"
    newest = max(r["last_content_commit"] for r in dated)
    tied = [r for r in dated if r["last_content_commit"] == newest]
    if len(tied) > 1:
        names = ", ".join(sorted(r["file"] for r in tied))
        return None, True, f"tie on {newest}: {names}"
    return tied[0], False, f"newest content commit {newest}"


def build_pick_list(repo, filenames=None):
    """Full pick list for a chord-docx clone."""
    repo = Path(repo)
    if filenames is None:
        filenames = sorted(p.name for p in repo.glob("*.docx"))
    groups = group_by_title(filenames)

    titles = []
    for rows in groups.values():
        for row in rows:
            last, content = git_dates(repo, row["file"])
            row["last_commit"] = last
            row["last_content_commit"] = content
            row["renamed_only_since"] = bool(last and content and last != content)
        winner, needs_review, reason = pick(rows)
        for row in rows:
            row["winner"] = row is winner
        titles.append({
            "title": rows[0]["title"],
            "winner": winner["file"] if winner else None,
            "needs_review": needs_review,
            "reason": reason,
            # Alternate keys of the same song -- Eric's answer is that these are
            # one song, so the losers are recorded, not deleted.
            "files": sorted([r for r in rows if r["kind"] == "chords"],
                            key=lambda r: r["file"]),
            "companions": sorted([r for r in rows if r["kind"] != "chords"],
                                 key=lambda r: r["file"]),
        })
    titles.sort(key=lambda t: _loose(t["title"]))

    multi = [t for t in titles if len(t["files"]) > 1]
    return {
        "schema_version": SCHEMA_VERSION,
        "generated_by": "tools/chord_docx_pick_list.py",
        "corpus_head": _corpus_head(repo),
        "counts": {
            "files": len(filenames),
            "titles": len(titles),
            "multi_key_titles": len(multi),
            "multi_key_files": sum(len(t["files"]) for t in multi),
            "needs_review": sum(1 for t in titles if t["needs_review"]),
            "renamed_only_since": sum(
                1 for t in titles for r in t["files"] if r["renamed_only_since"]),
        },
        "titles": titles,
    }


def _corpus_head(repo):
    try:
        return _git(repo, "rev-parse", "HEAD").strip()
    except (RuntimeError, FileNotFoundError):
        return None


def format_table(data):
    lines = []
    for t in data["titles"]:
        if len(t["files"]) < 2:
            continue
        mark = "??" if t["needs_review"] else "  "
        lines.append(f"{mark} {t['title']}  -- {t['reason']}")
        for r in t["files"]:
            flag = "*" if r["winner"] else " "
            rename = "  (renamed since last edit)" if r["renamed_only_since"] else ""
            lines.append(
                f"   {flag} {r['file']}  {r['last_content_commit'] or '-'}{rename}")
    c = data["counts"]
    lines.append("")
    lines.append(
        f"{c['multi_key_titles']} multi-key titles over {c['multi_key_files']} "
        f"files; {c['needs_review']} need review; {c['files']} files, "
        f"{c['titles']} titles")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("repo", help="path to a chord-docx clone (with .git)")
    ap.add_argument("--out", help="write the pick list JSON here")
    ap.add_argument("--table", action="store_true", help="human-readable summary")
    args = ap.parse_args(argv)

    data = build_pick_list(args.repo)
    if args.table:
        print(format_table(data))
    if args.out:
        with open(args.out, "w") as f:
            json.dump(data, f, indent=2, sort_keys=False)
            f.write("\n")
        print(f"wrote {args.out}", file=sys.stderr)
    elif not args.table:
        print(json.dumps(data, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
