"""Project a book into a Firestore setlist's items, in place (#207, Proposal A).

Pure logic only — no Firestore I/O (that lives in book_to_setlist.py --project).
The book is the source of membership, order, and keys. Per-item user overlays
(rendition fields) survive via the Edition+Overlay staleness rule
(docs/edition-overlay-model.md): a key change clears the song's whole overlay,
another aspect's change clears only that aspect, untouched aspects survive.

Each projected item carries an `edition` basis snapshot ({concertKey, options})
so the next projection can tell a user override from a stale edition value.
Items without a basis (first projection over a legacy setlist) reconcile
conservatively: keep the rendition only if its key already matches the book.

Keys are API notation ('bf', 'fsm') — mirror of frontend keyConvert.ts.
"""
import uuid
from dataclasses import dataclass, field

_ASCII_TO_API = {
    "C": "c", "C#": "cs", "Db": "df", "D": "d", "D#": "ds", "Eb": "ef",
    "E": "e", "F": "f", "F#": "fs", "Gb": "gf", "G": "g", "G#": "gs",
    "Ab": "af", "A": "a", "A#": "as", "Bb": "bf", "B": "b",
}


def ascii_key_to_api(ascii_key: str) -> str:
    """'Bb' -> 'bf', 'F#m' -> 'fsm'. Mirror of keyConvert.ts asciiKeyToApi."""
    trimmed = ascii_key.strip()
    is_minor = trimmed.endswith("m")
    root = trimmed[:-1] if is_minor else trimmed
    api = _ASCII_TO_API.get(root, root.lower())
    return api + "m" if is_minor else api


@dataclass(frozen=True)
class BookEdition:
    """One book entry as authored: Eric's key/options for a song."""
    title: str
    key: str | None                 # API notation; None if the wrapper had no key token
    options: dict = field(default_factory=dict)
    song_id: str | None = None


def _tonic(key: str) -> str:
    """'fm' -> 'f', 'bf' -> 'bf'. The trailing m marks minor, display-only."""
    return key[:-1] if key.endswith("m") else key


def _basis(edition: BookEdition) -> dict:
    basis = {"concertKey": edition.key or ""}
    if edition.options:
        basis["options"] = dict(edition.options)
    return basis


def _fresh_rendition(edition: BookEdition) -> dict:
    rendition = {"title": edition.title, "concertKey": edition.key or "", "octaveOffset": 0}
    if edition.options:
        rendition["options"] = dict(edition.options)
    return rendition


def _reconcile_rendition(item: dict, edition: BookEdition) -> tuple[dict, str | None]:
    """New rendition for a matched item.
    Returns (rendition, change) where change is 'rekeyed' (real key change —
    whole overlay cleared), 'keyfilled' (missing key backfilled — other
    aspects survive), or None."""
    old = item.get("rendition") if isinstance(item.get("rendition"), dict) else None
    old_basis = item.get("edition") if isinstance(item.get("edition"), dict) else None
    new_key = edition.key or ""

    if not old:
        return _fresh_rendition(edition), "keyfilled"

    if not old.get("concertKey"):
        # The live null-key shape: filling a MISSING key is not a key change,
        # so curated tempo/octave/language survive; only the key is written.
        rendition = {**old, "title": edition.title, "concertKey": new_key}
        if edition.options and not rendition.get("options"):
            rendition["options"] = dict(edition.options)
        return rendition, "keyfilled"

    if old_basis is None:
        # First projection, no basis: a key mismatch is indistinguishable from
        # a stale edition key, so the book wins; a matching key keeps the overlay.
        if old["concertKey"] == new_key:
            return {**old, "title": edition.title}, None
        if _tonic(old["concertKey"]) == _tonic(new_key):
            # Same tonic, different spelling ('f' vs 'fm') — renders identically
            # (the m suffix is display-only), so this is a respelling, not a
            # key change: overlay survives, spelling updates.
            return {**old, "title": edition.title, "concertKey": new_key}, "respelled"
        return _fresh_rendition(edition), "rekeyed"

    if old_basis.get("concertKey") != new_key:
        # Edition re-keyed: clears the whole overlay.
        return _fresh_rendition(edition), "rekeyed"

    rendition = {**old, "title": edition.title}
    if old_basis.get("options", {}) != edition.options:
        # Options aspect changed in the edition: reset that aspect only.
        rendition.pop("options", None)
        if edition.options:
            rendition["options"] = dict(edition.options)
    return rendition, None


def project_items(existing_items: list[dict], editions: list[BookEdition],
                  make_id=lambda: str(uuid.uuid4())) -> tuple[list[dict], dict]:
    """Rewrite a setlist's items to mirror the book.

    Membership and order come from `editions`; matched items keep their id,
    notes, and surviving overlay. Returns (items, report) where report lists
    added / removed / rekeyed titles.
    """
    by_song_id: dict[str, dict] = {}
    by_title: dict[str, list[dict]] = {}
    for item in existing_items:
        if item.get("songID"):
            by_song_id[item["songID"]] = item
        by_title.setdefault(item.get("songTitle", ""), []).append(item)

    def claim(edition: BookEdition) -> dict | None:
        item = by_song_id.get(edition.song_id) if edition.song_id else None
        if item is None:
            candidates = by_title.get(edition.title, [])
            item = candidates[0] if candidates else None
        if item is not None:
            by_title.get(item.get("songTitle", ""), [item]).remove(item)
            if item.get("songID"):
                by_song_id.pop(item["songID"], None)
        return item

    items, added, rekeyed, keyfilled, respelled = [], [], [], [], []
    matched_ids = set()
    for position, edition in enumerate(editions):
        existing = claim(edition)
        if existing is None:
            item = {
                "id": make_id(),
                "songTitle": edition.title,
                "position": position,
                "notes": None,
                "rendition": _fresh_rendition(edition),
            }
            added.append(edition.title)
        else:
            matched_ids.add(existing["id"])
            rendition, change = _reconcile_rendition(existing, edition)
            old_key = (existing.get("rendition") or {}).get("concertKey", "")
            if change == "rekeyed":
                rekeyed.append({"title": edition.title, "from": old_key,
                                "to": edition.key or ""})
            elif change == "keyfilled":
                keyfilled.append({"title": edition.title, "to": edition.key or ""})
            elif change == "respelled":
                respelled.append({"title": edition.title, "from": old_key,
                                  "to": edition.key or ""})
            item = {**existing,
                    "songTitle": edition.title,
                    "position": position,
                    "rendition": rendition}
        song_id = edition.song_id or item.get("songID")
        if song_id:
            item["songID"] = song_id
        item["edition"] = _basis(edition)
        items.append(item)

    dropped = [i for i in existing_items if i["id"] not in matched_ids]
    removed = [i.get("songTitle", "(set break)") if not i.get("isSetBreak") else "(set break)"
               for i in dropped]
    # #329: a dropped item may carry a band note; never delete one silently.
    # Surface it for the keep/reject review (tools/export_book_notes.py later).
    orphaned_notes = [{"title": i.get("songTitle", ""), "note": i["notes"]}
                      for i in dropped if i.get("notes")]
    return items, {"added": added, "removed": removed, "rekeyed": rekeyed,
                   "orphanedNotes": orphaned_notes,
                   "keyfilled": keyfilled, "respelled": respelled}
