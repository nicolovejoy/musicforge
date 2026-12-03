#!/usr/bin/env python3
"""
Build Eric's Core bundle (`musicforge-bundle/3` zip) from a lilypond-data checkout.

Spec: docs/superpowers/specs/2026-10-03-bundle-redesign.md, "The zip" and
"Eric's Core bundle". Every `Core/<Title> - Ly Core - <Key>.ly` file goes into
the zip verbatim as `charts/neonscribe/<song-id>.ly`; `manifest.json` lists each one
with its canonical id `neonscribe/<song-id>`, title, format `lilypond` and sha256.
The title is the catalog's for that Core (see _catalog_titles and _chart_titles):
the header title, with build_catalog's collision qualifier ("We Three Kings of
Orient Are (Waltz)"), never the filename's ("St Louis Blues" is "St. Louis Blues").
Format 3 (render on device) adds: the whole `Include/` tree (recursive) as
`includes/Include/<name>` with a sha256 each in `lilypond.includes`, and
`lilypond.includeVersion` = build_catalog.compute_include_version(Include/) so a
browser caches by the same key as the server; a per-chart `baseOctave` read from
the wrapper the catalog build would pick for that Core (see _base_octaves); and,
when --release-tag and --release-ordinal are given, a `release` block
{ordinal, tag, publishedAt} that orders bundles (the workflow passes the GitHub
run number). `lilypond.includesCommit` still records the checkout's HEAD.

    song id   slug of the title: ASCII-folded (NFKD), lowercase, every run of
              [^a-z0-9] becomes '-', trimmed, at most 64 characters. A word in
              the key segment that is not the key names a variant and joins
              the id: '- Ly Core - G Chords.ly' -> '<title>-chords', whether or
              not another file shares the title, so the id never has to change
              when one appears (Eric, #685). Core files that still collide (one
              title in two bare keys): --main "TITLE=KEY" names the file that
              takes the plain id ("The Long Black Veil=E"), else filename
              order; the others get '-2', '-3' ... with a warning on stderr.
              The title is truncated so the whole id still fits 64.
    publisher --publisher SLUG (default 'neonscribe') prefixes every chart id and
              path; --display-name sets exportedBy.displayName.
    setlists  --setlist NAME=path/to/titles.txt, one title per line (blank
              lines and '#' comments skipped), repeatable. Written as
              setlist interchange v3 (`format: musicforge-setlist`) with
              `chartId: neonscribe/<song-id>` per item, matched by title ignoring
              case; a title with no chart -> warning, item without chartId.

    chart-ids --chart-ids PATH the id map (default catalog/chart_ids.json when present);
              a Core whose songID stamp the map knows takes that id, the rest mint by
              filename and are printed as warnings; the map is never written here.

Dry-run by default: prints the manifest summary and the chart count. --apply
writes the zip. Nothing inside the checkout is modified.

    python3 tools/build_eric_bundle.py --repo lilypond-data --out eric-core.musicforge.zip
    ... --titles "All of Me" "502 Blues"
    ... --setlist "Standards Book"=books/standards.txt --apply
"""
import argparse
import contextlib
import hashlib
import io
import json
import re
import sqlite3
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

# The minting rule lives in chart_ids.py (shared with the catalog build); the
# names stay importable from here. The tests put only tools/ on sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from chart_ids import (  # noqa: E402
    ChartIdMap, ambiguous_stamps, extract_core_stamp, resolve_ambiguous,
    BARE_KEY_RE, CORE_SEPARATOR, PUBLISHER_MAX, SONG_ID_MAX, VARIANT_MAX,
    dedupe as _dedupe, key_segment_from_core_filename, slug as _slug,
    song_id_from_core_filename, title_from_core_filename, variant_from_key_segment,
)

BUNDLE_FORMAT = 'musicforge-bundle/3'
INCLUDES_PREFIX = 'includes/Include/'
MANIFEST_PATH = 'manifest.json'
SETLIST_FORMAT = 'musicforge-setlist'
SETLIST_VERSION = 3
PUBLISHER = 'neonscribe'
DISPLAY_NAME = 'Eric'
# Same caps as the web grammar (frontend utils/bundleManifest.ts) live in chart_ids.py;
# the setlist slug cap is [a-z0-9][a-z0-9-]{0,63}.
SETLIST_SLUG_MAX = 64
# The id map used when --chart-ids is not given (the committed seed).
DEFAULT_ID_MAP = Path(__file__).resolve().parent.parent / 'catalog' / 'chart_ids.json'

assert re.fullmatch(r'[a-z0-9][a-z0-9-]*', PUBLISHER) and len(PUBLISHER) <= PUBLISHER_MAX


def _id_order(core: Path, main_keys=None):
    """A --main key claims the base id first, then bare-key files, then filename order."""
    key = key_segment_from_core_filename(core.name)
    title = title_from_core_filename(core.name).casefold()
    is_main = bool(main_keys) and main_keys.get(title, '').casefold() == key.casefold()
    return (not is_main, not BARE_KEY_RE.match(key), core.name)


def _warn(msg: str) -> None:
    print(f'warning: {msg}', file=sys.stderr)


def _now() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


# The web parser's include path grammar, ported exactly from
# frontend/src/utils/bundleManifest.ts:84 (INCLUDE_PATH_RE) and :128
# (isSafeIncludePath, which also refuses '..'). A path the web refuses fails the build.
INCLUDE_PATH_RE = re.compile(r'^includes/Include/[A-Za-z0-9_][A-Za-z0-9._-]*(/[A-Za-z0-9_][A-Za-z0-9._-]*)*$')


def is_safe_include_path(p: str) -> bool:
    # fullmatch: Python's '$' also matches before a trailing newline, JS's does not.
    return INCLUDE_PATH_RE.fullmatch(p) is not None and '..' not in p


_RE_WRAPPER_CORE = re.compile(r'\\include\s+"\.\./Core/([^"]+)"')


def _base_octaves(wrappers_dir: Path) -> dict:
    """Core filename -> the whatKey octave of the wrapper the catalog build uses for it.

    The catalog build (build_catalog.py, main loop; extract_whatkey_octave) reads
    the octave from the wrapper chosen per song: the first of
    order_wrappers_by_standard_rule(get_standard_wrappers(dir)) (Eric's rule
    #170: "Standard Key" subtitle, then key matching the Core, then filename;
    bass wrappers are not Standard wrappers and never enter). Walking that
    order, the first wrapper that includes a Core owns it. The number comes from
    wrapper_presets.whatkey_octave, which counts the same marks.
    """
    # Imported here: build_catalog reads lilypond-data at import time and prints
    # a warning when the checkout is not beside it.
    from build_catalog import get_standard_wrappers, order_wrappers_by_standard_rule
    from wrapper_presets import whatkey_octave

    out = {}
    for w in order_wrappers_by_standard_rule(get_standard_wrappers(wrappers_dir)):
        content = w.read_text()
        for core_name in _RE_WRAPPER_CORE.findall(content):
            out.setdefault(core_name, whatkey_octave(content))
    return out


def _catalog_titles(wrappers_dir: Path) -> dict:
    """Resolved Core path -> the title of the catalog row built from that Core.

    Runs the catalog build's own title pass (build_catalog.CatalogTitles) over
    the Standard wrappers in the build's order, each read by extract_song_info
    against the Core directory the wrappers include from (../Core). The rows go
    into an in-memory songs table, so a qualifier that renames an earlier row
    renames it here too. A wrapper the build would fail on is skipped, as the
    build skips it. The catalog's custom charts are not walked: a custom chart
    colliding with one of Eric's titles would qualify it there, not here.
    """
    # Imported here for the reason _base_octaves gives.
    from build_catalog import CatalogTitles, extract_song_info, get_standard_wrappers, order_wrappers_by_standard_rule

    core_dir = wrappers_dir.parent / 'Core'
    conn = sqlite3.connect(':memory:')
    conn.execute('CREATE TABLE songs (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT UNIQUE NOT NULL, '
                 'title_qualifier TEXT)')
    pass_ = CatalogTitles()
    core_of_row = {}
    for wrapper in order_wrappers_by_standard_rule(get_standard_wrappers(wrappers_dir)):
        try:
            # The pass logs each rename and collision for the catalog build; not ours to repeat.
            with contextlib.redirect_stdout(io.StringIO()):
                song = extract_song_info(wrapper, core_dir=core_dir)
                if not pass_.qualify(conn, song, wrapper, core_dir):
                    continue
                row = conn.execute('INSERT INTO songs (title, title_qualifier) VALUES (?, ?)',
                                   (song['title'], song['title_qualifier'])).lastrowid
                pass_.remember(conn, song, wrapper, core_dir)
        except sqlite3.Error:
            # Our table no longer fits the pass (a column it reads or writes is
            # missing): every wrapper would fail and every title fall back
            # silently. Fail the build instead.
            raise
        except Exception as e:  # the build's own per-wrapper catch (build_catalog.main)
            _warn(f'{wrapper.name}: the catalog build would fail on it ({e}); no catalog title from it')
            continue
        # The row's Core is its first include, as assign_chart_identity reads it.
        if song['core_files']:
            core_of_row[row] = (core_dir / song['core_files'][0]).resolve()
    # The catalog build makes one row per Core (CoreTitleCollisions.by_core);
    # setdefault keeps the first row's title if that ever changes.
    titles = {}
    for row, title in conn.execute('SELECT id, title FROM songs ORDER BY id'):
        if row in core_of_row:
            titles.setdefault(core_of_row[row], title)
    return titles


def _chart_titles(cores, hosted: dict) -> dict:
    """Core path -> the title the bundle writes for it.

    A Core the catalog builds a row from takes that row's title (`hosted`,
    from _catalog_titles). Any other Core takes its header title, read as the
    catalog reads it (extract_title_from_core). Only a Core with no header
    title falls back to its filename title, as the catalog falls back to the
    wrapper's. A header title another chart already carries (a "Bass Line"
    Core sharing "Buckaroo" with the hosted one) also gives way to the
    filename title, so two charts do not read alike.
    """
    from build_catalog import extract_title_from_core

    taken = {title.casefold() for title in hosted.values()}
    out = {}
    for core in sorted(cores, key=lambda c: c.name):
        title = hosted.get(core.resolve())
        if title is None:
            title = (extract_title_from_core(core.name, core.parent)
                     # No header title: the filename title.
                     or title_from_core_filename(core.name))
            own = title_from_core_filename(core.name)
            if title.casefold() in taken and own.casefold() != title.casefold():
                _warn(f'{core.name}: {title!r} is already another chart\'s title; using {own!r}')
                title = own
            if title.casefold() in taken:
                _warn(f'{core.name}: {title!r} is already another chart\'s title and the filename gives no other; '
                      'two charts carry it')
            taken.add(title.casefold())
        out[core] = title
    return out


def _include_files(include_dir: Path) -> dict:
    """Posix path under Include/ -> bytes, for every file in the tree."""
    return {p.relative_to(include_dir).as_posix(): p.read_bytes()
            for p in sorted(include_dir.rglob('*')) if p.is_file() and not p.name.startswith('.')}


def build_bundle(cores, repo_commit, setlists, *, exported_at=None, publisher=PUBLISHER,
                 display_name=DISPLAY_NAME, main_keys=None, id_map=None,
                 include_dir=None, wrappers_dir=None, release=None):
    """Return (manifest, files) where files maps zip path -> bytes, manifest included.

    `main_keys` maps a casefolded title to the key segment whose Core file takes
    the plain id when several files share that title (`--main`).

    `id_map` (a ChartIdMap) makes a Core whose songID stamp the map knows take
    that id verbatim; every other Core mints by filename and is warned about.
    Of several Cores on one stamp, the one the map recorded keeps the id
    (resolve_ambiguous) and the rest mint by filename. The map is only read
    here, never written.

    `include_dir` (the checkout's Include/) puts the whole tree in the zip and
    its version in the manifest (an include path outside the web grammar
    raises ValueError); `wrappers_dir` gives each chart its `baseOctave`,
    omitted when no wrapper owns its Core (a missing or empty directory is
    warned about) and the catalog's title for each Core the catalog builds a
    row from (without it every chart takes its header title, see _chart_titles);
    `release` is
    {'tag', 'ordinal'} and adds the `release` block, publishedAt = exported_at.
    """
    # Materialise once: a generator would be spent by the stamp scan and yield an empty bundle.
    cores = [Path(c) for c in cores]
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', publisher) or len(publisher) > PUBLISHER_MAX:
        raise ValueError(f'publisher {publisher!r}: lowercase letters, digits, dashes, at most {PUBLISHER_MAX}')
    exported_at = exported_at or _now()
    octaves = {}
    hosted_titles = {}
    if wrappers_dir is not None:
        wdir = Path(wrappers_dir)
        if not wdir.is_dir() or not any(p.is_file() for p in wdir.iterdir()):
            _warn(f'Wrappers directory {wdir} is missing or empty; no chart gets a baseOctave or a catalog title')
        else:
            octaves = _base_octaves(wdir)
            hosted_titles = _catalog_titles(wdir)
    titles = _chart_titles(cores, hosted_titles)
    files = {}
    charts = []
    ambiguous = ambiguous_stamps(cores) if id_map is not None else {}
    keeper_of = {stamp: resolve_ambiguous(stamp, names, id_map) for stamp, names in ambiguous.items()}
    for stamp, names in ambiguous.items():
        if keeper_of[stamp]:
            _warn(f'stamp {stamp!r} is on {len(names)} Core files ({", ".join(names)}); {keeper_of[stamp]} keeps '
                  f'{id_map.get(stamp)}, the others mint by filename, none recorded')
        else:
            _warn(f'stamp {stamp!r} is on {len(names)} Core files ({", ".join(names)}); minting each by filename, none recorded')
    taken_ids = set()
    owner_of = {}
    chart_by_title = {}
    if id_map is not None:
        taken_ids |= {cid.split('/', 1)[1] for cid in id_map.taken() if cid.startswith(publisher + '/')}

    for core in sorted(cores, key=lambda c: _id_order(c, main_keys)):
        title = titles[core]
        stamp = extract_core_stamp(core) if id_map is not None else None
        owns_stamp = stamp not in ambiguous or keeper_of[stamp] == core.name
        known = id_map.get(stamp) if (id_map is not None and stamp and owns_stamp) else None
        if known:
            chart_id = known
            song_id = known.split('/', 1)[1]
        else:
            base = song_id_from_core_filename(core.name)
            song_id = _dedupe(base, taken_ids, SONG_ID_MAX)
            if song_id != base:
                _warn(f'{core.name}: song id {base!r} already taken by {owner_of.get(base, "the id map")}; using {song_id!r}')
            chart_id = f'{publisher}/{song_id}'
            if id_map is not None:
                _warn(f'minted {chart_id} for {core.name} (stamp {stamp or "none"})')
        taken_ids.add(song_id)
        owner_of[song_id] = core.name

        data = core.read_bytes()
        path = f'charts/{chart_id}.ly'
        chart = {'id': chart_id, 'title': title, 'format': 'lilypond', 'path': path,
                 'sha256': hashlib.sha256(data).hexdigest()}
        # Absent, never 0, when no wrapper owns the Core: 0 is a real octave.
        if core.name in octaves:
            chart['baseOctave'] = octaves[core.name]
        charts.append(chart)
        files[path] = data
        # A setlist may name the chart by its title or by its filename's.
        chart_by_title.setdefault(title.casefold(), (title, chart_id))
        chart_by_title.setdefault(title_from_core_filename(core.name).casefold(), (title, chart_id))

    setlist_entries = []
    taken_slugs = set()
    for name, titles in setlists:
        slug = _dedupe(_slug(name, SETLIST_SLUG_MAX) or 'setlist', taken_slugs, SETLIST_SLUG_MAX)
        taken_slugs.add(slug)
        songs = []
        for wanted in titles:
            hit = chart_by_title.get(wanted.strip().casefold())
            if hit:
                songs.append({'title': hit[0], 'chartId': hit[1]})
            else:
                _warn(f'setlist {name!r}: no chart titled {wanted!r}; item kept without chartId')
                songs.append({'title': wanted.strip()})
        path = f'setlists/{slug}.json'
        doc = {'format': SETLIST_FORMAT, 'version': SETLIST_VERSION, 'name': name,
               'exportedAt': exported_at, 'songs': songs}
        files[path] = json.dumps(doc, indent=2, ensure_ascii=False).encode('utf-8')
        setlist_entries.append({'path': path, 'title': name})

    lilypond = {'includesCommit': repo_commit}
    if include_dir is not None and Path(include_dir).is_dir():
        # Lazy for the same reason as _base_octaves. The hash is the server's own
        # (top-level *.ily only) so caches key alike; the zip carries the whole tree.
        from build_catalog import compute_include_version
        include_files = _include_files(Path(include_dir))
        bad = [INCLUDES_PREFIX + n for n in include_files if not is_safe_include_path(INCLUDES_PREFIX + n)]
        if bad:
            raise ValueError(f'include paths the web bundle parser refuses: {", ".join(bad)} '
                             f'(letters, digits, . _ -, not starting with . or -, no ..)')
        lilypond['includeVersion'] = compute_include_version(Path(include_dir))
        lilypond['includes'] = []
        for name, data in include_files.items():
            files[INCLUDES_PREFIX + name] = data
            lilypond['includes'].append({'path': INCLUDES_PREFIX + name, 'sha256': hashlib.sha256(data).hexdigest()})
    manifest = {
        'format': BUNDLE_FORMAT,
        'exportedAt': exported_at,
        'exportedBy': {'publisher': publisher, 'displayName': display_name},
        'lilypond': lilypond,
        'charts': charts,
        'setlists': setlist_entries,
    }
    if release:
        manifest['release'] = {'ordinal': release['ordinal'], 'tag': release['tag'], 'publishedAt': exported_at}
    files[MANIFEST_PATH] = json.dumps(manifest, indent=2, ensure_ascii=False).encode('utf-8')
    return manifest, files


def build_manifest(cores, repo_commit, setlists, *, exported_at=None, **kwargs):
    """The manifest dict for these Core files and setlists (see build_bundle)."""
    return build_bundle(cores, repo_commit, setlists, exported_at=exported_at, **kwargs)[0]


def find_cores(repo: Path):
    return sorted(p for p in (repo / 'Core').glob('*.ly') if CORE_SEPARATOR in p.name)


def repo_head(repo: Path) -> str:
    return subprocess.run(['git', '-C', str(repo), 'rev-parse', 'HEAD'],
                          capture_output=True, text=True, check=True).stdout.strip()


def read_titles_file(path: Path):
    lines = (line.strip() for line in Path(path).read_text(encoding='utf-8').splitlines())
    return [line for line in lines if line and not line.startswith('#')]


def parse_setlist_arg(arg: str):
    name, sep, path = arg.partition('=')
    if not sep or not name.strip() or not path.strip():
        raise argparse.ArgumentTypeError(f'--setlist wants NAME=path/to/titles.txt, got {arg!r}')
    return name.strip(), Path(path.strip())


def parse_main_arg(arg: str):
    """'The Long Black Veil=E' -> ('the long black veil', 'E')."""
    title, sep, key = arg.rpartition('=')
    if not sep or not title.strip() or not key.strip():
        raise argparse.ArgumentTypeError(f'--main wants TITLE=KEY (the key segment of the Core filename), got {arg!r}')
    return title.strip().casefold(), key.strip()


def write_zip(out: Path, files: dict) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr(MANIFEST_PATH, files[MANIFEST_PATH])
        for path in sorted(p for p in files if p != MANIFEST_PATH):
            z.writestr(path, files[path])


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--repo', type=Path, default=Path('lilypond-data'), help='lilypond-data checkout (default lilypond-data)')
    ap.add_argument('--out', type=Path, default=Path('eric-core.musicforge.zip'), help='zip to write with --apply')
    ap.add_argument('--titles', nargs='+', help='only these titles (ignoring case)')
    ap.add_argument('--setlist', dest='setlists', action='append', type=parse_setlist_arg, default=[],
                    metavar='NAME=FILE', help='a setlist from a titles file, one per line (repeatable)')
    ap.add_argument('--publisher', default=PUBLISHER,
                    help=f'publisher slug for every chart id (default {PUBLISHER!r})')
    ap.add_argument('--display-name', default=DISPLAY_NAME, help=f'exportedBy.displayName (default {DISPLAY_NAME!r})')
    ap.add_argument('--main', dest='main_keys', action='append', type=parse_main_arg, default=[],
                    metavar='TITLE=KEY', help='when two Core files share a title, the key whose file takes '
                    'the plain id, e.g. "The Long Black Veil=E" (repeatable)')
    ap.add_argument('--chart-ids', type=Path, default=None, metavar='PATH',
                    help='the chart id map (default: catalog/chart_ids.json beside this repo when it exists)')
    ap.add_argument('--wrappers', type=Path, default=None, metavar='DIR',
                    help='the Wrappers directory baseOctave is read from (default: <repo>/Wrappers)')
    ap.add_argument('--release-tag', default=None, help='release tag, e.g. bundle-12 (needs --release-ordinal)')
    ap.add_argument('--release-ordinal', type=int, default=None,
                    help='release ordinal; the workflow passes the GitHub run number (needs --release-tag)')
    ap.add_argument('--apply', action='store_true', help='write the zip (default: dry-run)')
    args = ap.parse_args(argv)
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', args.publisher) or len(args.publisher) > PUBLISHER_MAX:
        print(f'error: --publisher {args.publisher!r}: lowercase letters, digits, dashes, at most {PUBLISHER_MAX}',
              file=sys.stderr)
        return 2
    if (args.release_tag is None) != (args.release_ordinal is None):
        print('error: --release-tag and --release-ordinal go together', file=sys.stderr)
        return 2
    if args.release_ordinal is not None and args.release_ordinal < 0:
        print(f'error: --release-ordinal {args.release_ordinal}: must be 0 or more', file=sys.stderr)
        return 2
    release = ({'tag': args.release_tag, 'ordinal': args.release_ordinal}
               if args.release_tag is not None else None)
    main_keys = dict(args.main_keys)

    repo = args.repo
    if not (repo / 'Core').is_dir():
        print(f'error: {repo}/Core is not a directory — is the lilypond-data checkout there?', file=sys.stderr)
        return 2
    commit = repo_head(repo)
    cores = find_cores(repo)

    if args.titles:
        wanted = {t.strip().casefold(): t for t in args.titles}
        found = set()
        kept = []
        for core in cores:
            key = title_from_core_filename(core.name).casefold()
            if key in wanted:
                kept.append(core)
                found.add(key)
        for key, title in wanted.items():
            if key not in found:
                _warn(f'--titles: no Core file titled {title!r}')
        cores = kept

    setlists = [(name, read_titles_file(path)) for name, path in args.setlists]
    for title, key in main_keys.items():
        if not any(title_from_core_filename(c.name).casefold() == title
                   and key_segment_from_core_filename(c.name).casefold() == key.casefold() for c in cores):
            _warn(f'--main: no Core file titled {title!r} in key {key!r}')
    map_path = args.chart_ids or DEFAULT_ID_MAP
    id_map = None
    if args.chart_ids or map_path.exists():
        try:
            id_map = ChartIdMap.load(map_path)
        except (OSError, ValueError) as e:
            print(f'error: --chart-ids {map_path}: {e}', file=sys.stderr)
            return 2
    try:
        manifest, files = build_bundle(cores, commit, setlists, publisher=args.publisher,
                                       display_name=args.display_name, main_keys=main_keys, id_map=id_map,
                                       include_dir=repo / 'Include', wrappers_dir=args.wrappers or repo / 'Wrappers',
                                       release=release)
    except ValueError as e:
        print(f'error: {e}', file=sys.stderr)
        return 2

    print(f'{"APPLY" if args.apply else "DRY RUN"}: {repo} @ {commit}')
    print(f'{len(manifest["charts"])} charts, {len(manifest["setlists"])} setlists, publisher '
          f'{manifest["exportedBy"]["publisher"]!r}')
    print(f'id map: {map_path} ({len(id_map)} ids)' if id_map is not None else 'id map: none')
    for chart in manifest['charts'][:5]:
        print(f'  {chart["id"]:40} {chart["title"]}')
    if len(manifest['charts']) > 5:
        print(f'  ... {len(manifest["charts"]) - 5} more')
    for entry in manifest['setlists']:
        songs = json.loads(files[entry['path']])['songs']
        resolved = sum(1 for s in songs if 'chartId' in s)
        print(f'  setlist {entry["title"]!r} -> {entry["path"]}: {resolved}/{len(songs)} resolved')
    size = sum(len(b) for b in files.values())
    print(f'{len(files)} files, {size:,} bytes uncompressed')

    if args.apply:
        write_zip(args.out, files)
        print(f'wrote {args.out} ({args.out.stat().st_size:,} bytes)')
    else:
        print(f'(dry run — pass --apply to write {args.out})')
    return 0


if __name__ == '__main__':
    sys.exit(main())
