#!/usr/bin/env python3
"""Convert one of Eric's TeX book definitions into a .musicforge.json setlist.

Eric's books are the canonical source for band repertoire (Manine etc.);
this pulls the song list + per-song keys/params out of a book def so it can
be imported as a setlist instead of hand-maintained.

Usage:
  python3 tools/book_to_setlist.py "Bass Standards Book"
  python3 tools/book_to_setlist.py /tmp/Manine.tex --name "Manine" --group "Manine"

Book name resolves to lilypond-data/TeX/<name>.tex; a path with / or .tex is
used as-is (private books are staged transiently — never committed). Output
goes to setlists/<name>.musicforge.json unless --out is given. Titles are
validated against catalog.db when present; unresolved titles are kept in the
output and listed as warnings (import will skip songs missing from the
catalog, so fix or drop them).

--project rewrites the live Firestore setlist bound to this book (#207)
instead of writing a JSON file: membership/order/keys become the book's,
user overlays survive per the Edition+Overlay staleness rule. The setlist is
found by its `sourceBook` field (== the book name); the first run binds one
with --setlist-id. Needs GOOGLE_APPLICATION_CREDENTIALS.

Bands/setlists rethink (#560): a setlist is person-owned and shared outward,
so --owner-id is REQUIRED for --project and sharing is expressed with
--share-group <bandId> (repeatable). The write carries ownerId, `shares` =
one {'kind':'group','id':<bandId>} entry per --share-group, and `groupId`
mirrored from the FIRST --share-group (kept during the migration, absent when
there is no share). A setlist with no share is owner-only, which is now a
legal shape — it is no longer refused.
The explicitly selected owner must have an enabled Firebase Auth account.
Create and update validate the complete sharing shape, including unchanged
shares, before any write. Auth outages fail closed, including in dry runs.

  python3 tools/book_to_setlist.py Manine --project --setlist-id abc123 \\
      --owner-id uid1 --share-group band1 --dry-run
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import book_def as bb  # noqa: E402
from tools.inspect_setlists import require_live_owner, validate_admin_setlist  # noqa: E402

WRAPPER_MARKER = " - Ly - "

# Key token as it appears in wrapper filenames: s = sharp, b = flat, m = minor.
_KEY_RE = re.compile(r"^([A-G])([sb])?(m)?$")

# Wrapper-internal variables that are render plumbing, not chart options.
_INTERNAL_VARS = {"subtitle", "whatKey", "whatClef", "bassKey", "whatVerseKey",
                  "refrainKeyOverride", "Title", "TempoName", "TempoBPM"}

_BOOL_PARAM_RE = re.compile(r"^\s*([A-Za-z]\w*)\s*=\s*##t\s*$", re.MULTILINE)
_CORE_INCLUDE_RE = re.compile(r'\\include\s+"\.\.\/Core\/([^"]+)"')  # same pattern as build_catalog.extract_song_info
_INSTRUMENT_RE = re.compile(r'^\s*instrument\s*=\s*"([^"]*)"\s*$', re.MULTILINE)


def title_from_wrapper_base(base: str) -> str:
    """'502 Blues - Ly - Am Bass for Standard' -> '502 Blues'."""
    return base.split(WRAPPER_MARKER)[0].split(" - Ly")[0].strip()


def key_from_wrapper_base(base: str) -> str | None:
    """Concert key from the wrapper filename, in interchange ASCII notation.

    The first key token after ' - Ly - ' is the concert key even for
    transposing editions: 'Am to Bm for Bb for Standard' renders Bm for Bb
    instruments but the song is in concert Am. 'Fsm' -> 'F#m', 'Ab' -> 'Ab'.
    """
    parts = base.split(WRAPPER_MARKER)
    if len(parts) < 2:
        return None
    token = parts[1].split()[0] if parts[1].split() else ""
    m = _KEY_RE.match(token)
    if not m:
        return None
    letter, accidental, minor = m.groups()
    acc = {"s": "#", "b": "b", None: ""}[accidental]
    return f"{letter}{acc}{minor or ''}"


def params_from_wrapper(wrapper_text: str) -> dict:
    """Chart-option params a book wrapper pins: boolean `name = ##t` vars and
    the `instrument = "..."` preset string. Render plumbing vars are skipped."""
    params = {}
    for name in _BOOL_PARAM_RE.findall(wrapper_text):
        if name not in _INTERNAL_VARS:
            params[name] = True
    inst = _INSTRUMENT_RE.search(wrapper_text)
    if inst and inst.group(1):
        params["instrument"] = inst.group(1)
    return params


def first_core_from_wrapper(wrapper_text: str) -> str | None:
    """The wrapper's first `\\include "../Core/<file>"`, read exactly as
    build_catalog.extract_song_info reads it (the catalog's first core file)."""
    cores = _CORE_INCLUDE_RE.findall(wrapper_text)
    return cores[0] if cores else None


def entry_to_song(entry, wrappers_dir: Path) -> dict:
    """Interchange song object for one parsed book Entry. When the wrapper
    file exists the object also carries `core_file`, its first Core, so the
    projection can find the catalog row of that Core (one row per Core)."""
    base = entry.wrapper_base
    song: dict = {"title": title_from_wrapper_base(base)}
    key = key_from_wrapper_base(base)
    if key:
        song["key"] = key
    wrapper_path = wrappers_dir / f"{base}.ly"
    if wrapper_path.exists():
        text = wrapper_path.read_text()
        params = params_from_wrapper(text)
        if params:
            song["params"] = params
        core_file = first_core_from_wrapper(text)
        if core_file:
            song["core_file"] = core_file
    return song


def projectable_entries(entries) -> tuple[list, list]:
    """Split song entries into (wrapper-backed, skipped).

    Only `../Wrappers/*.ly` references have catalog songs behind them. A
    `../Chords/*.pdf` reference points into Eric's chord-docx corpus, which is
    not ingested -- projecting one produces a setlist item under a garbage title
    ("Wagon Wheel - Chords") that resolves to nothing. Four books are mostly
    chord refs; see tools/chord_ref_resolver.py for the per-book coverage.
    """
    songs = [e for e in entries if e.kind == "song"]
    return ([e for e in songs if e.source == "wrapper"],
            [e for e in songs if e.source != "wrapper"])


def book_to_setlist(tex_text: str, name: str, group: str | None,
                    wrappers_dir: Path, exported_at: str) -> dict:
    kept, skipped = projectable_entries(bb.parse_book_def(tex_text))
    if skipped:
        print(f"skipped {len(skipped)} non-wrapper reference(s) -- no catalog song "
              f"behind them; run tools/chord_ref_resolver.py for the breakdown",
              file=sys.stderr)
    # core_file is a catalog-lookup aid for the projection, not interchange data.
    songs = [{k: v for k, v in entry_to_song(e, wrappers_dir).items() if k != "core_file"}
             for e in kept]
    out = {
        "format": "musicforge-setlist",
        "version": 1,
        "name": name,
        "exportedAt": exported_at,
        "songs": songs,
    }
    if group:
        out["group"] = group
    return out


def main_songs_from_book(tex_text: str, wrappers_dir: Path) -> list[dict]:
    """Song dicts for the book's main sequence only — alternate-key entries
    (\\xsong/\\dxsong) are the same song again in another key; a book setlist
    wants one entry per song, in the book's main key."""
    kept, _ = projectable_entries(bb.parse_book_def(tex_text))
    return [entry_to_song(e, wrappers_dir) for e in kept if "x" not in e.macro]


def all_key_songs_from_book(tex_text: str, wrappers_dir: Path) -> list[dict]:
    """Song dicts for EVERY projectable entry, alternate keys included, in book
    order — one setlist item per wrapper. For whole-book offline/stress tests
    (Alto Voice Book = 532 songs but 975 wrappers); a performing book setlist
    wants main_songs_from_book."""
    kept, _ = projectable_entries(bb.parse_book_def(tex_text))
    return [entry_to_song(e, wrappers_dir) for e in kept]


def editions_from_songs(songs: list[dict], resolve_identity=lambda title: (None, None)):
    """Interchange song dicts -> BookEditions (API-notation keys) for projection.
    resolve_identity(title) -> (canonical_title | None, song_id | None): wrapper
    filenames drift from catalog spellings, so a resolved canonical title
    replaces the wrapper-derived one. A song dict that carries `core_file`
    (its wrapper exists) is resolved as resolve_identity(title, core_file=...),
    which may land on the Core's row instead of the wrapper-name's."""
    from tools.book_projection import BookEdition, ascii_key_to_api
    editions = []
    for s in songs:
        if s.get("core_file"):
            canonical, song_id = resolve_identity(s["title"], core_file=s["core_file"])
        else:
            canonical, song_id = resolve_identity(s["title"])
        editions.append(BookEdition(
            title=canonical or s["title"],
            key=ascii_key_to_api(s["key"]) if s.get("key") else None,
            options=s.get("params", {}),
            song_id=song_id,
        ))
    return editions


def catalog_identity_resolver(db_file: Path):
    """(title, core_file=None) -> (canonical_title, song_id) from catalog.db
    (rename-tolerant); a (None, None)-resolver if the catalog is missing.

    The title path runs first, exactly as before the one-row-per-Core change.
    Only when it finds no row, and `core_file` is given, is the Core asked: if
    exactly one catalog row has it as its FIRST core file, that row is used (the
    catalog builds one row per Core, so a collapsed wrapper name such as
    "Spring Is Here Bill Evans" has no row of its own). Zero or several rows on
    the Core leave the title result (None, None). Title first because a wrapper
    can include another song's Core, and that must not override its own title."""
    if not db_file.exists():
        return lambda title, core_file=None: (None, None)
    from db import init_db, canonical_title, get_all_songs
    init_db(db_file)
    songs = get_all_songs()
    ids = {s["title"]: s.get("song_id") for s in songs}
    rows_by_first_core: dict[str, list[dict]] = {}
    for s in songs:
        cores = s.get("core_files") or []
        if cores:
            rows_by_first_core.setdefault(cores[0], []).append(s)

    def resolve(title: str, core_file: str | None = None):
        canonical = canonical_title(title)
        if canonical:
            return canonical, ids.get(canonical)
        rows = rows_by_first_core.get(core_file) if core_file else None
        if rows and len(rows) == 1:
            return rows[0]["title"], rows[0].get("song_id")
        return None, None
    return resolve


def shares_from_groups(share_groups) -> list[dict]:
    """--share-group ids -> the rethink `shares` list (#560), order preserved,
    duplicates dropped: [{'kind': 'group', 'id': <bandId>}, ...]."""
    return [{"kind": "group", "id": g} for g in dict.fromkeys(share_groups or [])]


def merge_shares(existing_shares, share_groups, previous_owner=None) -> list[dict]:
    """Merge an existing `shares` list with the requested --share-group ids.

    Pure (#566 review 6: merge, never replace). The group shares named by
    --share-group come first, in the order given (position 0 is the
    `groupId` mirror). With --share-group, the group sharing becomes exactly
    those groups (a projection can move a book between groups; the dry run
    prints the diff). User and link shares always survive after them in
    their original order — a re-run never clobbers a hand-added share.
    Duplicates collapse to their first position. With
    `previous_owner` (a forced re-own), that uid gets a user share, the same
    thing Transfer does (ruled 2026-09-17: the previous owner keeps read).
    """
    out = []
    for s in (shares_from_groups(share_groups)
              + [s for s in (existing_shares or []) if isinstance(s, dict)
                 and not (share_groups and s.get("kind") == "group")]
              + ([{"kind": "user", "id": previous_owner}] if previous_owner else [])):
        if s not in out:
            out.append(s)
    return out


def format_shares(shares) -> str:
    """'[group:b1, user:u2]' / '[]' — compact rendering for the diff print."""
    if not shares:
        return "[]"
    return "[" + ", ".join(f"{s.get('kind')}:{s.get('id')}" for s in shares) + "]"


def resolve_sharing(existing: dict, share_groups, previous_owner=None) -> dict:
    """The sharing fields a --project write should carry, or {} for none.

    With no --share-group and no forced re-own the doc keeps whatever sharing
    it already has (an owner-only setlist is a legal shape under the rethink,
    so a missing groupId is no longer refused). Otherwise `merge_shares`
    merges onto the existing shares; with --share-group, `groupId` mirrors
    the first one. `groupId` is never removed in this wave.
    """
    if not share_groups and not previous_owner:
        return {}
    # A legacy group row has no shares array yet. Preserve its mirror before
    # appending the previous-owner user share during a forced re-own.
    prior = existing.get("shares", shares_from_groups([existing['groupId']])
                         if existing.get('groupId') else [])
    shares = merge_shares(prior, share_groups, previous_owner)
    fields = {"shares": shares}
    if share_groups:
        fields["groupId"] = shares[0]["id"]
    if existing.get("shares") == shares and existing.get("groupId") == fields.get("groupId", existing.get("groupId")):
        return {}
    return fields


def new_setlist_doc(book_name: str, share_groups, owner_id: str, now) -> dict:
    """The document a freshly CREATED book-bound setlist carries: name ==
    sourceBook, owned, shared with each --share-group (groupId mirrors the
    first), empty items (the projection fills them). Pure; `now` is the
    timestamp sentinel/value the caller wants stored."""
    if not owner_id:
        sys.exit("--create requires --owner-id (the rethink makes a setlist "
                 "person-owned; #560)")
    shares = shares_from_groups(share_groups)
    doc = {
        "name": book_name,
        "sourceBook": book_name,
        "ownerId": owner_id,
        "shares": shares,
        "items": [],
        "createdAt": now,
        "updatedAt": now,
    }
    if shares:
        doc["groupId"] = shares[0]["id"]
    validate_admin_setlist(doc)
    return doc


def project_to_firestore(book_name: str, editions, setlist_id: str | None,
                         share_groups, dry_run: bool,
                         create: bool = False, owner_id: str | None = None,
                         force_owner: bool = False) -> None:
    """Rewrite the book-bound setlist's items in place (thin I/O shell around
    book_projection.project_items). Also carries the rethink sharing fields —
    see resolve_sharing (#560). With `create`, a book that has NO bound setlist
    yet gets a fresh doc first (refused if one already claims the book).

    Review item 6: for an EXISTING setlist (not --create), the owner
    transition and shares diff are printed before anything else happens —
    dry-run or not. If the existing ownerId is set and differs from
    --owner-id, the run REFUSEs (prints both uids, exits non-zero) unless
    --force-owner is passed; nothing is projected or written in that case.
    A forced re-own adds a user share for the previous owner (as Transfer
    does). More than five resulting shares REFUSEs (the rules cap).
    """
    import firebase_admin
    from firebase_admin import firestore
    from tools.book_projection import project_items

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    require_live_owner(owner_id)
    db = firestore.client()

    if create:
        if setlist_id:
            sys.exit("--create and --setlist-id are mutually exclusive")
        claimed = list(db.collection("setlists")
                       .where("sourceBook", "==", book_name).get())
        if claimed:
            sys.exit(f"--create refused: setlist(s) already bound to '{book_name}': "
                     + ", ".join(m.id for m in claimed))
        doc = new_setlist_doc(book_name, share_groups, owner_id, firestore.SERVER_TIMESTAMP)
        for g in share_groups or []:
            if not db.collection("groups").document(g).get().exists:
                sys.exit(f"group not found: {g}")
        shared_with = ", ".join(share_groups or []) or "nobody (owner only)"
        if dry_run:
            print(f"would create setlist '{book_name}' shared with {shared_with}, "
                  f"owner {owner_id}, then project {len(editions)} editions")
            print("dry run — nothing written")
            return
        ref = db.collection("setlists").document()
        ref.set(doc)
        print(f"  created setlist {ref.id} ('{book_name}', owner {owner_id}, shared with {shared_with})")
        setlist_id = ref.id

    if setlist_id:
        snap = db.collection("setlists").document(setlist_id).get()
        if not snap.exists:
            sys.exit(f"setlist not found: {setlist_id}")
        data = snap.to_dict()
        bound = data.get("sourceBook")
        if bound and bound != book_name:
            sys.exit(f"setlist {setlist_id} is bound to '{bound}', not '{book_name}'")
    else:
        matches = list(db.collection("setlists")
                       .where("sourceBook", "==", book_name).get())
        if not matches:
            sys.exit(f"no setlist with sourceBook == '{book_name}'; "
                     f"bind one with --setlist-id")
        if len(matches) > 1:
            sys.exit(f"{len(matches)} setlists claim sourceBook == '{book_name}': "
                     + ", ".join(m.id for m in matches))
        snap = matches[0]
        data = snap.to_dict()

    existing_owner = data.get("ownerId") or None
    owner_conflict = bool(existing_owner) and existing_owner != owner_id
    if existing_owner == owner_id:
        print(f"  ownerId unchanged ({owner_id})")
    elif owner_conflict and force_owner:
        print(f"  ownerId {existing_owner} -> {owner_id} (forced)")
    else:
        print(f"  ownerId {existing_owner or '(none)'} -> {owner_id}")

    # Reject corrupt source shares before merge_shares could filter them out.
    validate_admin_setlist(data)
    sharing = resolve_sharing(data, share_groups,
                              previous_owner=existing_owner if owner_conflict else None)
    if sharing:
        print(f"  shares {format_shares(data.get('shares'))} -> "
              f"{format_shares(sharing['shares'])} "
              f"(groupId {sharing.get('groupId', data.get('groupId'))})")
    else:
        print(f"  shares unchanged {format_shares(data.get('shares'))}")

    if owner_conflict and not force_owner:
        print(f"REFUSE: setlist {snap.id} ownerId is {existing_owner}, "
              f"--owner-id is {owner_id} — pass --force-owner to override")
        sys.exit(1)
    validate_admin_setlist({**data, **sharing, 'ownerId': owner_id})

    if sharing and not dry_run:
        for g in share_groups or []:
            if not db.collection("groups").document(g).get().exists:
                sys.exit(f"group not found: {g}")

    existing = data.get("items") or []
    items, report = project_items(existing, editions)

    print(f"'{data.get('name')}' ({snap.id}): "
          f"{len(existing)} items -> {len(items)}")
    for title in report["added"]:
        print(f"  added: {title}")
    for title in report["removed"]:
        print(f"  removed: {title}")
    for o in report.get("orphanedNotes", []):
        print(f"  ORPHANED NOTE on removed '{o['title']}': {o['note']!r}")
    for r in report["rekeyed"]:
        print(f"  rekeyed: {r['title']}  {r['from']} -> {r['to']}  (overlay cleared)")
    for r in report["keyfilled"]:
        print(f"  keyfilled: {r['title']}  -> {r['to']}  (tempo/octave kept)")
    for r in report["respelled"]:
        print(f"  respelled: {r['title']}  {r['from']} -> {r['to']}  (overlay kept)")
    if dry_run:
        print("dry run — nothing written")
        return

    update = {
        "items": items,
        "sourceBook": book_name,
        "updatedAt": firestore.SERVER_TIMESTAMP,
        **sharing,
    }
    if owner_id:
        update["ownerId"] = owner_id
    snap.reference.update(update)
    print(f"✅ projected '{book_name}' into setlist {snap.id}")


def validate_titles(songs: list[dict], db_file: Path) -> list[str]:
    """Titles that don't resolve against the catalog (rename-tolerant)."""
    if not db_file.exists():
        return []
    from db import init_db, canonical_title
    init_db(db_file)
    return [s["title"] for s in songs if canonical_title(s["title"]) is None]


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("book", help="book name in lilypond-data/TeX, or a .tex path")
    ap.add_argument("--name", help="setlist name (default: book name)")
    ap.add_argument("--group", help="band/group name for import matching")
    ap.add_argument("--out", help="output path (default: setlists/<name>.musicforge.json)")
    ap.add_argument("--lilypond-data", default="lilypond-data")
    ap.add_argument("--catalog", default="catalog.db",
                    help="catalog.db for title validation (skipped if missing)")
    ap.add_argument("--project", action="store_true",
                    help="rewrite the sourceBook-bound Firestore setlist in place")
    ap.add_argument("--setlist-id",
                    help="with --project: bind this setlist to the book (first run)")
    ap.add_argument("--share-group", dest="share_group", action="append",
                    help="with --project: share the setlist with this group/band "
                         "doc id (repeatable). Writes one {'kind':'group','id':…} "
                         "entry per flag into `shares`; `groupId` mirrors the "
                         "first. Omit it to leave the setlist's sharing alone "
                         "(owner-only is a legal shape under #560).")
    ap.add_argument("--dry-run", action="store_true",
                    help="with --project: report changes, write nothing")
    ap.add_argument("--create", action="store_true",
                    help="with --project: create the book-bound setlist doc first "
                         "(refused if the book already has one)")
    ap.add_argument("--owner-id", help="ownerId uid — REQUIRED with --project (#560)")
    ap.add_argument("--force-owner", action="store_true",
                    help="with --project: overwrite an existing setlist's ownerId "
                         "with --owner-id even when they differ. Without it, a "
                         "conflicting ownerId REFUSEs the run (exit non-zero) — "
                         "the setlist already has a different editor. The previous "
                         "owner keeps a user share, as with Transfer.")
    ap.add_argument("--all-keys", action="store_true",
                    help="with --project: one item per wrapper, alternate keys "
                         "included (stress/offline tests), instead of one per song")
    args = ap.parse_args()

    ld = Path(args.lilypond_data)
    if "/" in args.book or args.book.endswith(".tex"):
        tex_path = Path(args.book)
    else:
        tex_path = ld / "TeX" / f"{args.book}.tex"
    if not tex_path.exists():
        sys.exit(f"book def not found: {tex_path}")

    name = args.name or tex_path.stem
    exported_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    setlist = book_to_setlist(tex_path.read_text(), name, args.group,
                              ld / "Wrappers", exported_at)

    missing = validate_titles(setlist["songs"], Path(args.catalog))
    for title in missing:
        print(f"⚠️  not in catalog: {title}")

    if args.project:
        if not args.owner_id:
            sys.exit("--project requires --owner-id: under the bands/setlists "
                     "rethink (#560) a setlist is person-owned, and the owner is "
                     "the only editor.")
        pick = all_key_songs_from_book if args.all_keys else main_songs_from_book
        editions = editions_from_songs(
            pick(tex_path.read_text(), ld / "Wrappers"),
            catalog_identity_resolver(Path(args.catalog)))
        project_to_firestore(name, editions, args.setlist_id, args.share_group,
                             args.dry_run, create=args.create, owner_id=args.owner_id,
                             force_owner=args.force_owner)
        return

    out_path = Path(args.out) if args.out else Path("setlists") / f"{name}.musicforge.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(setlist, indent=2, ensure_ascii=False) + "\n")
    print(f"✅ {len(setlist['songs'])} songs -> {out_path}"
          + (f" ({len(missing)} unresolved)" if missing else ""))


if __name__ == "__main__":
    main()
