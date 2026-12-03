"""The catalog sync: the chart-options registry reader, the publishedSongs row
sync from catalog.db, and the catalogMeta/current doc (providers, the
chart-options registry, the catalog hash).

Takes the Firestore client as an argument where it needs one. Never imports
`app`, Flask or boto3, so `tools/sync_catalog.py` and the catalog workflow can
use it with firebase-admin alone.

The row sync writes only the rows that differ from what is stored, so a re-run
over an unchanged catalog writes nothing and `updatedAt` moves only on a real
change. The in-memory fake cannot prove that a stored row compares equal after
a real Firestore round trip; `test_catalog_sync_emulator.py` does.
"""
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import NamedTuple

from firebase_admin import firestore as fb

from format_registry import SOURCE_TO_FORMAT
from outbound_timeouts import FIRESTORE_READ, FIRESTORE_WRITE
from transpose_chart import normalize_lily_key
from utc_stamp import iso_utc_ms, parse_iso_utc


# Static reference data (options.json / choices.json for
# /api/v2/chart-options-registry). Deliberately NOT the resolved sources root:
# this is the pinned copy locally and the two files the Dockerfile bakes into
# the image in production — neither is ever touched by the S3 sync, which only
# ships Core/ and Include/.
WRAPPERS_DIR = 'lilypond-data/Wrappers'


# Bundled fallback for the chart-options registry. Used when the submodule
# pre-dates Eric's chart-options overhaul and Wrappers/options.json /
# choices.json don't exist on disk yet. Mirrors the frontend fallback in
# frontend/src/services/chartOptionsRegistry.ts. Both go away in Phase 5
# once the submodule is permanently bumped.
_FALLBACK_CHART_OPTIONS_REGISTRY = {
    'options': [
        {'name': 'hideLyrics',       'category': 'language',  'type': 'toggle', 'description': 'Hide lyrics'},
        {'name': 'noIntro',          'category': 'structure', 'type': 'toggle', 'description': 'Skip the intro'},
        {'name': 'withPianoAndBass', 'category': 'structure', 'type': 'toggle', 'description': 'Include piano and bass'},
        {'name': 'petulaLyrics',     'category': 'language',  'type': 'toggle', 'description': 'Petula Clark lyrics'},
        {'name': 'singerGender',     'category': 'gender',    'type': 'choice', 'description': 'Singer voice'},
        {'name': 'lyricsLanguage',   'category': 'language',  'type': 'choice', 'description': 'Lyrics language'},
        {'name': 'alternateChords',  'category': 'chords',    'type': 'choice', 'description': 'Chord voicings'},
    ],
    'choices': [
        {'option': 'singerGender',    'name': 'male',           'description': 'Male'},
        {'option': 'singerGender',    'name': 'female',         'description': 'Female'},
        {'option': 'lyricsLanguage',  'name': 'english',        'description': 'English'},
        {'option': 'lyricsLanguage',  'name': 'french',         'description': 'French'},
        {'option': 'lyricsLanguage',  'name': 'portuguese',     'description': 'Portuguese'},
        {'option': 'lyricsLanguage',  'name': 'spanish',        'description': 'Spanish'},
        {'option': 'alternateChords', 'name': 'simple',         'description': 'Simple Chords'},
        {'option': 'alternateChords', 'name': 'dfb',            'description': 'Django Fakebook Chords'},
        {'option': 'alternateChords', 'name': 'hlrb',           'description': 'Hal Leonard Real Book Chords'},
        {'option': 'alternateChords', 'name': 'ireal',          'description': 'iReal Pro Chords'},
        {'option': 'alternateChords', 'name': 'nolan',          'description': 'Robin Nolan Chords'},
        {'option': 'alternateChords', 'name': 'oldreal',        'description': 'Old (illegal) Real Book Chords'},
        {'option': 'alternateChords', 'name': 'newreal',        'description': 'New (Sher Music) Real Book Chords'},
        {'option': 'alternateChords', 'name': 'newrealalt',     'description': 'New (Sher Music) Real Book Alternate Chords'},
        {'option': 'alternateChords', 'name': 'firehouse',      'description': 'Firehouse Jazz Band Fake Book Chords'},
        {'option': 'alternateChords', 'name': 'djam',           'description': 'Djypsy Djazz Djam Book Chords'},
        {'option': 'alternateChords', 'name': '557',            'description': '557 Jazz Standards Chords'},
        {'option': 'alternateChords', 'name': 'billevans',      'description': 'Bill Evans Chords'},
        {'option': 'alternateChords', 'name': 'gilevans',       'description': 'Gil Evans Chords'},
        {'option': 'alternateChords', 'name': 'nico',           'description': 'Nico Lovejoy Chords'},
        {'option': 'alternateChords', 'name': 'realdixieland',  'description': 'Real Dixieland Book Chords'},
        {'option': 'alternateChords', 'name': 'vanilla',        'description': 'Vanilla Book Chords'},
        {'option': 'alternateChords', 'name': 'colorado',       'description': 'Colorado Cookbook Chords'},
        {'option': 'alternateChords', 'name': 'nojam',          'description': 'New Orleans Jam Book Chords'},
        {'option': 'alternateChords', 'name': 'mjq',            'description': 'Modern Jazz Quartet Chords'},
        {'option': 'alternateChords', 'name': 'cowboy',         'description': 'Cowboy Chords'},
        {'option': 'alternateChords', 'name': 'jazz',           'description': 'Jazz Chords'},
        {'option': 'alternateChords', 'name': 'original',       'description': 'Original Sheet Music Chords'},
    ],
}


# Short UI labels for chart options/choices. The registry's `description` field
# is Eric's help-text (his repo, neonscribe/lilypond-lead-sheets); these are the
# on-screen labels the modal/chips render via `label ?? description`. Remove an
# entry once Eric adds a real `label` to options.json/choices.json upstream. (#140)
_OPTION_LABELS = {
    'lyricsLanguage': 'Lyrics language',
    'alternateChords': 'Chords',
    'singerGender': 'Singer',
    'noIntro': 'Skip intro',
    'withPianoAndBass': 'Piano + bass parts',
    'petulaLyrics': 'Petula Clark lyrics',
    'hideLyrics': 'Hide lyrics',
}
# Choice-value labels missing from Eric's choices.json (keyed by option+name).
_CHOICE_LABELS = {
    ('singerGender', 'male'): 'Male',
    ('singerGender', 'female'): 'Female',
}
# singerGender carries no rows in choices.json; songs still declare it in
# availableOptions.choices, so synthesize the values the modal needs to render.
_SYNTHESIZED_CHOICES = [
    {'option': 'singerGender', 'name': 'male'},
    {'option': 'singerGender', 'name': 'female'},
]


# Absolute twin of WRAPPERS_DIR, anchored at this file instead of the process
# cwd. The render allowlist is derived from options.json at import time (#616),
# and import happens before anything can guarantee a cwd: gunicorn's WORKDIR is
# /app in production, but a test runner, a CLI or a worktree can import app.py
# from anywhere. Same directory either way — /app/app.py sits beside
# /app/lilypond-data.
WRAPPERS_PATH = Path(__file__).resolve().parent / WRAPPERS_DIR


def load_chart_options_registry(wrappers_dir=None):
    """Read Eric's Wrappers/options.json + choices.json off disk.

    Returns (payload, fallback_reason). fallback_reason is None on success;
    otherwise the payload is the bundled fixture and the caller logs once.

    The single parser for that pair — both the registry endpoint (what the
    modal renders) and the render allowlist (#616) read through here, so the
    dialog and the render route can never again disagree about which toggles
    exist.
    """
    root = Path(wrappers_dir) if wrappers_dir is not None else WRAPPERS_PATH
    options_path = root / 'options.json'
    choices_path = root / 'choices.json'
    if not (options_path.exists() and choices_path.exists()):
        return _FALLBACK_CHART_OPTIONS_REGISTRY, 'missing_files'
    try:
        return {
            'options': json.loads(options_path.read_text()),
            'choices': json.loads(choices_path.read_text()),
        }, None
    except (OSError, json.JSONDecodeError) as e:
        return _FALLBACK_CHART_OPTIONS_REGISTRY, f'parse_error: {type(e).__name__}'


def registry_toggle_params(payload):
    """The `type: "toggle"` option names in a registry payload. Pure."""
    names = set()
    for o in (payload or {}).get('options', []) or []:
        if isinstance(o, dict) and o.get('type') == 'toggle' and o.get('name'):
            names.add(o['name'])
    return names


def _enrich_registry(payload):
    """Add a short `label` to each option/choice (falls back to `description`),
    and synthesize singerGender choices when absent. Pure; returns a new dict."""
    options = []
    for o in payload.get('options', []):
        o = dict(o)
        o['label'] = o.get('label') or _OPTION_LABELS.get(o['name']) or o.get('description', o['name'])
        options.append(o)

    choices = [dict(c) for c in payload.get('choices', [])]
    present = {c['option'] for c in choices}
    for syn in _SYNTHESIZED_CHOICES:
        if syn['option'] not in present:
            choices.append(dict(syn))
    for c in choices:
        c['label'] = (c.get('label')
                      or _CHOICE_LABELS.get((c['option'], c['name']))
                      or c.get('description', c['name']))
    return {'options': options, 'choices': choices}


def synced_first_published(stored_stamps, first_committed_at, sync_stamp):
    """#882: the `firstPublishedAt` a catalog-synced doc should hold.

    `stored_stamps` are the values on every doc for the title (the survivor's
    and any duplicate's); `first_committed_at` is the row's Core first-commit
    date from catalog.db, or None. The result is the earliest of the stored
    stamps and the commit date, so a stamp only ever moves earlier; with
    neither, the sync time. Compared as times, not strings; the result is in
    the stored form (utc_stamp.iso_utc_ms), so a doc whose stamp already wins
    in that form is not rewritten.
    """
    times = [t for t in map(parse_iso_utc, [*stored_stamps, first_committed_at]) if t]
    return iso_utc_ms(min(times)) if times else sync_stamp


def firestore_song_from_catalog(song) -> 'FirestorePublishedSong':
    """Convert a catalog.db song dict to a Firestore publishedSongs doc.

    See song_types.py for the FirestorePublishedSong TypedDict definition.
    """
    fmt = SOURCE_TO_FORMAT.get(song.get('source', 'standard'), 'standard')
    return {
        'title': song['title'],
        'workTitle': song.get('work_title'),
        'titleQualifier': song.get('title_qualifier'),
        'format': fmt,
        'ownerId': None,
        'defaultKey': normalize_lily_key(song.get('default_key') or 'c'),
        'whatkeyOctave': song.get('whatkey_octave', 0),
        'composer': song.get('composer'),
        'tempoBpm': song.get('tempo_bpm'),
        'tempoStyle': song.get('tempo_style'),
        'tempoSource': song.get('tempo_source'),
        'tempoNoteValue': song.get('tempo_note_value'),
        'timeSignature': song.get('time_signature'),
        'lowNoteMidi': song.get('low_note_midi'),
        'highNoteMidi': song.get('high_note_midi'),
        'availableParams': song.get('available_params', []),
        'availableOptions': song.get('available_options'),
        'presets': song.get('presets', []),
        'hasLyrics': song.get('has_lyrics', True),
        'songID': song.get('song_id'),
        'chartId': song.get('chart_id'),
        'chartSha256': song.get('chart_sha256'),
        'public': bool(song.get('public', False)),
        'coreFiles': song.get('core_files'),
        'coreModified': song.get('core_modified'),
        'scoreId': song.get('score_id'),
        'partName': song.get('part_name'),
        's3SourceKey': None,
        'draftId': None,
        'audiences': ['public'],
        'syncedFrom': 'catalog.db',
        'updatedAt': datetime.now(timezone.utc),
    }


# A catalog-sync claim older than this is presumed crashed and may be retaken by
# another worker/restart. Comfortably longer than a full sync of the catalog.
CATALOG_SYNC_CLAIM_STALE_SECONDS = 600


def catalog_db_hash(db_path: Path) -> str:
    """The md5 hex of catalog.db's bytes: the version the sync claims and completes."""
    return hashlib.md5(db_path.read_bytes()).hexdigest()


class RowSyncResult(NamedTuple):
    """What one row sync did (or, on a dry run, would do). A skipped sync
    (already synced for this hash, claimed by another run, or no file) has
    every count at 0."""
    skipped: bool
    rows: int        # rows in the catalog
    created: int
    updated: int
    unchanged: int
    pruned: int      # duplicate docs deleted
    removed: int     # docs whose title left the catalog


_SKIPPED = RowSyncResult(True, 0, 0, 0, 0, 0, 0)


def row_changed(stored: dict, doc_data: dict) -> bool:
    """True when any key of `doc_data` other than `updatedAt` is absent from
    `stored` or holds a different value. A missing field is not equal to None."""
    for key, value in doc_data.items():
        if key == 'updatedAt':
            continue
        if key not in stored or stored[key] != value:
            return True
    return False


def sync_catalog_to_firestore(client, db_path: Path, catalog, *, dry_run=False) -> RowSyncResult:
    """
    Sync catalog.db songs to Firestore publishedSongs collection.
    Skips sync if catalog.db hash hasn't changed since last sync.
    Only touches docs with syncedFrom='catalog.db' — native Firestore docs
    (songwriter-published) are left untouched.
    Writes a row only when it differs from the stored doc (row_changed).
    With dry_run=True it computes the same result and writes nothing at all:
    no claim, no batch, no completion marker.
    """
    # Compute hash of catalog.db to detect changes
    if not db_path.exists():
        return _SKIPPED
    db_hash = catalog_db_hash(db_path)

    # Atomically claim this sync. gunicorn runs 2 workers that both execute this
    # at module load, so on a hash-changed deploy both used to read "not synced"
    # and each create fresh docs — the root of the duplicate-title bug (#57). The
    # transaction lets exactly one worker win. Pair with the self-healing prune
    # loop below as the safety net for any dupes that predate this fix.
    #
    # Claim marker vs. completion marker (deep review 2026-07-12): the completed
    # hash (catalogDbHash) is written ONLY after the batches commit, at the bottom
    # of this function. The claim writes a separate `syncingHash` + `claimedAt`.
    # If the winning worker crashes mid-sync (batch.commit throwing, OOM, a deploy
    # interruption) the version stays unclaimed rather than being permanently
    # skipped — a stale claim (claimedAt older than the window) is retaken on the
    # next startup instead of waiting for the next lilypond-data hash change.
    meta_ref = client.collection('_metadata').document('catalogSync')

    @fb.transactional
    def _claim_sync(transaction):
        snapshot = meta_ref.get(transaction=transaction)
        data = snapshot.to_dict() if snapshot.exists else {}
        # Already completed for this catalog version — nothing to do.
        if data.get('catalogDbHash') == db_hash:
            return False
        # Another worker is mid-sync for this same hash and its claim is fresh —
        # let it finish. A crashed claim (stale claimedAt) falls through and is
        # retaken here.
        if data.get('syncingHash') == db_hash:
            claimed_at = data.get('claimedAt')
            try:
                fresh = claimed_at is not None and \
                    (datetime.now(timezone.utc) - claimed_at).total_seconds() < CATALOG_SYNC_CLAIM_STALE_SECONDS
            except TypeError:
                fresh = False  # unparseable timestamp → treat as stale, retake
            if fresh:
                return False
        # Claim without writing catalogDbHash — completion writes that.
        transaction.set(meta_ref, {
            'syncingHash': db_hash,
            'claimedAt': datetime.now(timezone.utc),
        }, merge=True)
        return True

    if dry_run:
        # Read the marker without a transaction and without claiming; a claim in
        # progress is ignored.
        snapshot = meta_ref.get()
        marker = snapshot.to_dict() if snapshot.exists else {}
        if (marker or {}).get('catalogDbHash') == db_hash:
            return _SKIPPED
    elif not _claim_sync(client.transaction()):
        print("✅ Firestore catalog sync: catalog.db already synced or claimed by another worker, skipping")
        return _SKIPPED

    # Read all songs from catalog.db
    catalog_songs = catalog.get_all_songs()

    # Query Firestore for all synced-from-catalog docs
    synced_docs = client.collection('publishedSongs') \
        .where('syncedFrom', '==', 'catalog.db').stream()

    # Map each title to ALL of its catalog-synced doc ids. Keeping a list (not a
    # single id) makes the sync self-healing: if a prior race left two docs for a
    # title, we update one and delete the rest on the next sync rather than
    # orphaning the extra forever. See #57.
    existing = {}
    # #882: firstPublishedAt is the earliest of what the title's docs hold and
    # the Core's first commit (catalog.db first_committed_at), else this sync's
    # time; it never moves later (synced_first_published). Not part of the
    # converter's doc, so the update below leaves it alone unless set here.
    stamps = {}
    stored = {}  # doc id -> stored data, to compare a row before writing it
    for doc in synced_docs:
        data = doc.to_dict()
        existing.setdefault(data.get('title'), []).append(doc.id)
        stamps[doc.id] = data.get('firstPublishedAt')
        stored[doc.id] = data
    sync_stamp = iso_utc_ms(datetime.now(timezone.utc))

    catalog_titles = set()
    batch = client.batch()
    batch_count = 0

    def _flush_if_full():
        nonlocal batch, batch_count
        if batch_count >= 500:
            batch.commit()
            batch = client.batch()
            batch_count = 0

    created = updated = unchanged = dupes_pruned = removed = 0
    for song in catalog_songs:
        title = song['title']
        catalog_titles.add(title)
        doc_data = firestore_song_from_catalog(song)

        doc_ids = existing.get(title)
        if doc_ids:
            # Update the first existing doc in place...
            ref = client.collection('publishedSongs').document(doc_ids[0])
            stamp = synced_first_published(
                [stamps.get(i) for i in doc_ids], song.get('first_committed_at'), sync_stamp)
            if stamp != stamps.get(doc_ids[0]):
                doc_data['firstPublishedAt'] = stamp
            # ...but only when something differs, so updatedAt moves on a real
            # change and a re-run over the same rows writes nothing.
            if row_changed(stored[doc_ids[0]], doc_data):
                updated += 1
                if not dry_run:
                    batch.update(ref, doc_data)
                    batch_count += 1
                    _flush_if_full()
            else:
                unchanged += 1
            # ...and prune any duplicate docs for the same title.
            for extra_id in doc_ids[1:]:
                dupes_pruned += 1
                if not dry_run:
                    batch.delete(client.collection('publishedSongs').document(extra_id))
                    batch_count += 1
                    _flush_if_full()
        else:
            created += 1
            if not dry_run:
                ref = client.collection('publishedSongs').document()
                doc_data['firstPublishedAt'] = synced_first_published(
                    [], song.get('first_committed_at'), sync_stamp)
                batch.set(ref, doc_data)
                batch_count += 1
                _flush_if_full()

    # Delete synced songs no longer in catalog.db (all docs, dupes included).
    for title, doc_ids in existing.items():
        if title not in catalog_titles:
            for doc_id in doc_ids:
                removed += 1
                if not dry_run:
                    batch.delete(client.collection('publishedSongs').document(doc_id))
                    batch_count += 1
                    _flush_if_full()

    result = RowSyncResult(False, len(catalog_songs), created, updated, unchanged, dupes_pruned, removed)
    if dry_run:
        return result

    if batch_count > 0:
        batch.commit()

    if dupes_pruned:
        print(f"🧹 Firestore catalog sync: pruned {dupes_pruned} duplicate doc(s)")

    # Mark completion: only now do we commit catalogDbHash, so a crash before
    # this point leaves the version claimable/retakeable rather than skipped.
    meta_ref.set({
        'catalogDbHash': db_hash,
        'syncingHash': None,
        'lastSyncedAt': datetime.now(timezone.utc),
    }, merge=True)
    print(f"✅ Firestore catalog sync: {result.rows} songs ({created} created, {updated} updated, {unchanged} unchanged)")
    return result


META_COLLECTION = 'catalogMeta'
META_DOC = 'current'
_META_CONTENT_KEYS = ('providers', 'chartOptionsRegistry', 'catalogDbHash', 'builtAt')


def catalog_registry(wrappers_dir=None):
    """(the enriched chart-options registry, fallback_reason). fallback_reason is
    None when Eric's options.json and choices.json were read; otherwise the registry
    is the bundled fallback and the caller must not publish it."""
    payload, reason = load_chart_options_registry(wrappers_dir)
    return _enrich_registry(payload), reason


def catalog_meta_content(providers: dict, registry: dict, db_hash: str, built_at) -> dict:
    """The four content fields of catalogMeta/current. Refuses what would read to
    the browser as "no Include version" (it feeds chart cache keys) or as no options."""
    if not providers:
        raise ValueError('catalogMeta: providers is empty')
    for name, provider in providers.items():
        if not (provider or {}).get('includeVersion'):
            raise ValueError(f'catalogMeta: provider {name!r} has no includeVersion')
    if not (registry or {}).get('options'):
        raise ValueError('catalogMeta: the chart-options registry has no options')
    return {
        'providers': providers,
        'chartOptionsRegistry': registry,
        'catalogDbHash': db_hash,
        'builtAt': built_at,
    }


def write_catalog_meta(client, providers, registry, db_hash, built_at, *, dry_run=False) -> bool:
    """Write catalogMeta/current when it is missing or any content field differs.
    True when the doc was written (on a dry run, would be). An equal doc is left
    alone, so `syncedAt` moves only on a real change."""
    content = catalog_meta_content(providers, registry, db_hash, built_at)
    ref = client.collection(META_COLLECTION).document(META_DOC)
    snapshot = ref.get(**FIRESTORE_READ)
    stored = (snapshot.to_dict() if snapshot.exists else None) or {}
    if snapshot.exists and all(key in stored and stored[key] == content[key] for key in _META_CONTENT_KEYS):
        return False
    if not dry_run:
        ref.set({**content, 'syncedAt': fb.SERVER_TIMESTAMP}, **FIRESTORE_WRITE)
    return True
