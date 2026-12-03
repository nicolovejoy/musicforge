"""The chart id registry: one minting rule, one persisted map (chart library stage 2).

A hosted chart's canonical id is `publisher/song-id`. The song-id half is minted
from the Core filename with the same rule Eric's zip tool uses
(tools/build_eric_bundle.py imports it from here), so the catalog and the zip
print the same id for the same Core. The map is keyed by the Core's `songID`
stamp — Eric's identity for his content — never by the filename, so a renamed
Core keeps its id. Minting is append-only: a known key is never re-minted.

Map file: {"version": 1, "ids": {<key>: {"chartId", "mintedAt", "core"}}}.
Live copy: s3://musicforge-pdfs/chart_ids.json (beside catalog.db); the repo's
catalog/chart_ids.json is the seed and the no-S3 fallback.
Spec: docs/superpowers/specs/2026-10-07-chart-ref-stage-2-design.md.
"""
from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Iterable

MAP_VERSION = 1
CORE_SEPARATOR = ' - Ly Core - '
# Same caps as the web grammar (frontend utils/bundleManifest.ts).
PUBLISHER_MAX = 32
SONG_ID_MAX = 64
# A key segment with nothing after the key: 'G', 'Am', 'Bb', 'Fsm', 'F#m'.
BARE_KEY_RE = re.compile(r'^[A-G](?:b|#|s)?m?$')
VARIANT_MAX = 24
_STAMP_RE = re.compile(r'songID\s*=\s*"([^"]+)"')


def slug(text: str, cap: int) -> str:
    """ASCII-fold (NFKD), lowercase, runs of [^a-z0-9] -> '-', trim, cap."""
    ascii_text = unicodedata.normalize('NFKD', text).encode('ascii', 'ignore').decode('ascii')
    return re.sub(r'[^a-z0-9]+', '-', ascii_text.lower()).strip('-')[:cap].rstrip('-')


def dedupe(base: str, taken: set[str], cap: int) -> str:
    """base, else base-2, base-3 ... with base truncated so the result fits `cap`."""
    candidate = base
    n = 2
    while candidate in taken:
        suffix = f'-{n}'
        candidate = base[:cap - len(suffix)].rstrip('-') + suffix
        n += 1
    return candidate


def title_from_core_filename(name: str) -> str:
    """'502 Blues - Ly Core - Am.ly' -> '502 Blues'."""
    # Takes the bare filename, not a path: a title string may contain '/'.
    stem = name[:-3] if name.endswith('.ly') else name
    return stem.rsplit(CORE_SEPARATOR, 1)[0].strip()


def key_segment_from_core_filename(name: str) -> str:
    """'Act Naturally - Ly Core - G Chords.ly' -> 'G Chords'."""
    stem = name[:-3] if name.endswith('.ly') else name
    return stem.rsplit(CORE_SEPARATOR, 1)[1].strip() if CORE_SEPARATOR in stem else ''


def variant_from_key_segment(key: str) -> str:
    """'G Chords' -> 'chords', 'G' -> '': the words of a key segment that are not the key."""
    return slug(' '.join(w for w in key.split() if not BARE_KEY_RE.match(w)), VARIANT_MAX)


def song_id_from_core_filename(name: str) -> str:
    """'502 Blues - Ly Core - Am.ly' -> '502-blues'; 'Act Naturally - Ly Core -
    G Chords.ly' -> 'act-naturally-chords' (no publisher, no '-2' suffix)."""
    base = slug(title_from_core_filename(name), SONG_ID_MAX) or 'song'
    variant = variant_from_key_segment(key_segment_from_core_filename(name))
    if not variant:
        return base
    return base[:SONG_ID_MAX - len(variant) - 1].rstrip('-') + f'-{variant}'


def extract_core_stamp(core_path: Path) -> str | None:
    """The `songID = "…"` header Eric's makesheet.py stamps into a Core (#88), or None."""
    try:
        content = core_path.read_text(encoding='utf-8', errors='replace')
    except OSError:
        return None
    match = _STAMP_RE.search(content)
    return match.group(1) if match else None


def ambiguous_stamps(cores: Iterable[Path]) -> dict[str, list[str]]:
    """Stamps carried by more than one Core file, with those filenames (sorted).
    A stamp names one chart; two files on one stamp cannot be told apart, so
    neither is minted until Eric re-stamps one (ruling 4)."""
    by_stamp: dict[str, list[str]] = {}
    for core in cores:
        stamp = extract_core_stamp(core)
        if stamp:
            by_stamp.setdefault(stamp, []).append(core.name)
    return {s: sorted(names) for s, names in by_stamp.items() if len(names) > 1}


class ChartIdMap:
    """key (a Core stamp, or `custom:<filename>` for our own Cores) -> chart id. Append-only."""

    def __init__(self, ids: dict[str, dict] | None = None):
        self._ids: dict[str, dict] = dict(ids or {})
        self._taken: set[str] = {v['chartId'] for v in self._ids.values()}
        self.new_mints: list[tuple[str, str]] = []

    @classmethod
    def empty(cls) -> 'ChartIdMap':
        return cls()

    @classmethod
    def load(cls, path: Path) -> 'ChartIdMap':
        data = json.loads(Path(path).read_text(encoding='utf-8'))
        if data.get('version') != MAP_VERSION:
            raise ValueError(f'{path}: chart id map version {data.get("version")!r}, expected {MAP_VERSION}')
        return cls(data.get('ids', {}))

    def __len__(self) -> int:
        return len(self._ids)

    def get(self, key: str) -> str | None:
        entry = self._ids.get(key)
        return entry['chartId'] if entry else None

    def core_of(self, key: str) -> str | None:
        """The Core filename recorded when `key` was minted. Read back ONLY by
        resolve_ambiguous's tiebreak; identity is the stamp, never the filename."""
        entry = self._ids.get(key)
        return entry.get('core') if entry else None

    def taken(self) -> set[str]:
        return set(self._taken)

    def mint(self, key: str, publisher: str, core_filename: str, *, now: str) -> str:
        """The id for `key`: the recorded one, else a fresh one from the filename."""
        existing = self.get(key)
        if existing:
            return existing
        taken_here = {cid.split('/', 1)[1] for cid in self._taken if cid.startswith(publisher + '/')}
        song_id = dedupe(song_id_from_core_filename(core_filename), taken_here, SONG_ID_MAX)
        chart_id = f'{publisher}/{song_id}'
        self._ids[key] = {'chartId': chart_id, 'mintedAt': now, 'core': core_filename}
        self._taken.add(chart_id)
        self.new_mints.append((key, chart_id))
        return chart_id

    def record(self, key: str, chart_id: str, core_filename: str, *, now: str) -> None:
        """Record an id minted elsewhere (the seed). Refuses to change a known key or reuse a taken id."""
        if key in self._ids and self._ids[key]['chartId'] != chart_id:
            raise ValueError(f'{key!r} already maps to {self._ids[key]["chartId"]!r}, not {chart_id!r}')
        if chart_id in self._taken and self.get(key) != chart_id:
            raise ValueError(f'{chart_id!r} is already taken')
        if key not in self._ids:
            self._ids[key] = {'chartId': chart_id, 'mintedAt': now, 'core': core_filename}
            self._taken.add(chart_id)
            self.new_mints.append((key, chart_id))

    def save(self, path: Path) -> None:
        doc = {'version': MAP_VERSION, 'ids': {k: self._ids[k] for k in sorted(self._ids)}}
        Path(path).write_text(json.dumps(doc, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def resolve_ambiguous(stamp: str, filenames: Iterable[str], id_map: 'ChartIdMap | None') -> str | None:
    """Which of the Core files sharing `stamp` keeps the stamp's recorded id, or None.

    Eric copies a published Core to make a variant, so the copy carries the
    original's stamp. When the map already knows the stamp, the file whose
    basename is the recorded `core` keeps the id it was served under; every
    other file on that stamp is new. A stamp the map does not know (or whose
    recorded Core is no longer among the files) keeps nothing: ruling 4, no file
    on it is minted until Eric re-stamps. Shared by build_catalog.py and
    tools/build_eric_bundle.py.
    """
    if id_map is None or id_map.get(stamp) is None:
        return None
    core = id_map.core_of(stamp)
    return core if core is not None and core in set(filenames) else None


def mint_owned_chart_id(publisher: str, title: str, taken: set[str]) -> str:
    """`nico/blue-bossa`, or `-2`… if that owner already has it. For Songwriter-published charts."""
    taken_here = {cid.split('/', 1)[1] for cid in taken if cid.startswith(publisher + '/')}
    return f'{publisher}/{dedupe(slug(title, SONG_ID_MAX) or "song", taken_here, SONG_ID_MAX)}'
