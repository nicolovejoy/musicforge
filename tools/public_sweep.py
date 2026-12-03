#!/usr/bin/env python3
"""Dry run of what the public tree drops or rewrites.

Works on an export of a git ref (default: main), never on the checkout.
With no flags it only prints a report. With --apply --out DIR it writes the
swept tree to DIR (which must not exist): the dropped paths are left out and
personal addresses become @example.com. Names of people are only reported:
turning a name into a role is done by hand. The current-state block that
CLAUDE.md used to hold lives in the private ops repo since 2026-12-01.

The name patterns are not kept in this repo. They are read from a file, one
regular expression per line (# starts a comment):

    python3 tools/public_sweep.py --names ~/src/musicforge-ops/sweep-names.txt

Plan: docs/superpowers/plans/2026-12-01-public-repo-move.md
"""
from __future__ import annotations

import argparse
import io
import re
import subprocess
import sys
import tarfile
from collections import Counter
from pathlib import Path

# Paths that belong in the private ops repo. Moved there 2026-12-01; the list
# stays as a guard in case one comes back.
DROP_PATHS = (
    "docs/comms-log.md",
    "docs/comms.md",
    "docs/data/2026-09-24-user-activity-14d.md",
    "tools/smoke/README.md",
)

# Only addresses at consumer mail providers are personal. Everything else that
# looks like an address (wasm stack frames, npm authors, .invalid fixtures,
# Apple relay examples) is left alone.
MAIL_DOMAINS = {
    "gmail.com", "me.com", "mac.com", "icloud.com", "comcast.net",
    "hotmail.com", "outlook.com", "yahoo.com", "att.net", "seanet.com",
}

# Lock files name package authors; they are public already.
ADDRESS_SKIP = ("package-lock.json",)

ADDRESS = re.compile(r"[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})")

# String escapes as they appear in source text: \n, \t, \r.
ESCAPE = re.compile(r"\\[nrt]")

# Docs whose notes on known gaps need a person's read before publishing.
GAP_WORDS = re.compile(
    r"fails open|not gated|no rule|rules disagree|unauthenticated|bypass|"
    r"anyone can (?:read|write)|without auth",
    re.IGNORECASE,
)


def export(ref: str) -> dict[str, bytes]:
    """The files of `ref`, path -> bytes. Submodules come out as empty dirs."""
    raw = subprocess.run(
        ["git", "archive", "--format=tar", ref], check=True, capture_output=True
    ).stdout
    files: dict[str, bytes] = {}
    with tarfile.open(fileobj=io.BytesIO(raw)) as tar:
        for member in tar:
            if member.isfile():
                handle = tar.extractfile(member)
                files[member.name] = handle.read() if handle else b""
    return files


def as_text(data: bytes) -> str | None:
    if b"\0" in data[:8000]:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return None


def personal(match: re.Match[str]) -> bool:
    return match.group(1).lower() in MAIL_DOMAINS


def is_test(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    return ".test." in name or name.startswith("test_") or "/e2e/" in path


def rewrite_addresses(text: str, table: dict[str, str]) -> str:
    def swap(match: re.Match[str]) -> str:
        if not personal(match):
            return match.group(0)
        address = match.group(0)
        if address not in table:
            table[address] = f"person{len(table) + 1}@example.com"
        return table[address]

    return ADDRESS.sub(swap, text)


def load_names(path: Path | None) -> list[re.Pattern[str]]:
    if path is None or not path.exists():
        return []
    patterns = []
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            patterns.append(re.compile(line))
    return patterns


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--ref", default="main")
    parser.add_argument("--names", type=Path, help="file of name patterns")
    parser.add_argument("--apply", action="store_true", help="write the swept tree")
    parser.add_argument("--out", type=Path, help="target directory for --apply")
    args = parser.parse_args()

    if args.apply and (args.out is None or args.out.exists()):
        parser.error("--apply needs --out DIR, and DIR must not exist")

    files = export(args.ref)
    names = load_names(args.names)

    dropped = [p for p in DROP_PATHS if p in files]
    missing = [p for p in DROP_PATHS if p not in files]

    address_hits: Counter[str] = Counter()
    address_files: Counter[str] = Counter()
    name_files: dict[str, Counter[str]] = {}
    gap_files: Counter[str] = Counter()
    table: dict[str, str] = {}
    swept: dict[str, bytes] = {}

    for path, data in sorted(files.items()):
        if path in DROP_PATHS:
            continue
        text = as_text(data)
        if text is None:
            swept[path] = data
            continue

        skip_addresses = path.endswith(ADDRESS_SKIP)
        for match in ADDRESS.finditer(text):
            if personal(match) and not skip_addresses:
                address_hits[match.group(0)] += 1
                address_files[path] += 1

        # A name glued to a string escape (a newline escape, then the name) has no word boundary in
        # front of it: the escape's letter is a word character. Blank the
        # escapes for the name scan only.
        scan = ESCAPE.sub("  ", text)
        for pattern in names:
            count = len(pattern.findall(scan))
            if count:
                name_files.setdefault(path, Counter())[pattern.pattern] += count

        if path.startswith("docs/") or path == "CLAUDE.md":
            count = len(GAP_WORDS.findall(text))
            if count:
                gap_files[path] = count

        if not skip_addresses:
            text = rewrite_addresses(text, table)
        swept[path] = text.encode("utf-8")

    print(f"Public sweep of {args.ref}: {len(files)} files")
    print(f"\n1. Dropped whole (move to ops): {len(dropped)}")
    for path in dropped:
        print(f"   {path}  ({len(files[path]):,} bytes)")
    for path in missing:
        print(f"   already gone from the tree: {path}")

    total = sum(address_hits.values())
    print(f"\n2. Personal addresses rewritten to @example.com: "
          f"{total} in {len(address_files)} files, {len(address_hits)} distinct")
    for path, count in address_files.most_common():
        note = "" if is_test(path) else "   <- not a test: edit by hand first"
        print(f"   {count:3d}  {path}{note}")

    if names:
        total = sum(sum(c.values()) for c in name_files.values())
        print(f"\n3. Names to turn into roles by hand: "
              f"{total} in {len(name_files)} files")
        for path, counts in sorted(
            name_files.items(), key=lambda kv: -sum(kv[1].values())
        ):
            print(f"   {sum(counts.values()):3d}  {path}")
    else:
        print("\n3. Names: not checked (pass --names FILE)")

    print(f"\n4. Docs to read for notes on known gaps: {len(gap_files)}")
    for path, count in gap_files.most_common():
        print(f"   {count:3d}  {path}")

    if not args.apply:
        print("\nDry run: nothing written.")
        return 0

    for path, data in swept.items():
        target = args.out / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    print(f"\nWrote {len(swept)} files to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
