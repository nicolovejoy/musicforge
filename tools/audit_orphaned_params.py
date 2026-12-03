#!/usr/bin/env python3
"""
Read-only audit: size the orphaned-param population (docs/archive.md,
open question 5).

The Agua de Beber bug: a stored chart-option param (`alternateChords`) that a
song's core file used to declare, and no longer does after an edit. The
client sends it anyway, `/api/v2/generate` 400s the whole request, and the
song never opens again. This script does not fix anything -- it walks the two
Firestore surfaces that can hold this shape of stale data and reports how big
the problem is.

Storage surfaces audited (see docs/archive.md and
frontend/src/services/perSongPrefsLogic.ts / types/chartRendition.ts for how
each one turns into `params` on a POST /api/v2/generate call):

  1. users/{uid}.preferredLyricsLanguages -- a per-song map (songID-first with
     a title compat key, #223 dual-write). iOS seeds a fresh PDFViewerView's
     `lyricsLanguage` param from this map (PDFViewerView.buildFreshParamsState
     -> cachedKeysStore.getPreferredLyricsLanguage). Web writes the same field
     but has no current read site that turns it into a generate() param --
     included anyway since it is a legitimate per-song param store and the
     write path (perSongPrefs.ts) is shared.

  2. setlists/{id}.items[] -- `rendition.options` (canonical) or, on
     un-migrated docs, legacy flat `params`, plus the `lyricsLanguage` field
     (rendition.lyricsLanguage / params.lyricsLanguage / item.lyricsLanguage).
     This mirrors `renditionToGenerateParams()` (chartRendition.ts) and
     `resolveItemExtraParams()` + `resolveItemLyricsLanguage()` (setlist.ts) --
     the exact merge that becomes the `params` body field. This is where the
     live Agua de Beber entry actually lives (verified against prod below).

Surfaces deliberately NOT scanned, and why:
  - users/{uid}.barstockSongPrefs -- typed display prefs (textScale/spacing/
    vSpacing/showBarlines), never sent to /api/v2/generate as `params`.
  - users/{uid}.metronomeSettings -- tempo/time-sig, not chart-option params.
  - users/{uid}.preferredKeys -- concert key, not gated by available_params.
  - users/{uid}.preferredParams (iOS-only global toggle list) -- already
    filtered against the song's availableParams at use time
    (ParamResolver.filterToAvailable), so it cannot carry a stale entry into
    a request; self-healing by construction.
  - HistoryEntry (iOS UserDefaults / web localStorage) -- device-local, not
    in Firestore, not reachable by a backend script. Genuine blind spot: a
    user can reopen a chart from History with a stored `rendition.options`
    that has since gone stale, and this audit cannot see it.
  - Groove Sync session docs -- ephemeral, cleaned up after the session; not
    "stored" data worth sizing.

A stored entry whose CURRENT catalog row resolves to a `barstock`-format song
is skipped (not counted as orphaned, not counted as scanned): barstock charts
render client-side and never reach `/api/v2/generate`, so anything stored on
them -- including barstock-display keys like `barstockTextScale` that ride
along in the same legacy flat `params` field -- can never 400. A song that
WAS barstock and is now LilyPond (or vice versa) is judged by what it is
today, matching how the app would actually behave on next open.

Resolution mirrors the app: songID first (catalog's `song_id`), falling back
to an exact title match, then a diacritic/case-insensitive normalized title
match (same normalization as tools/backfill_setlist_song_ids.py). A song
whose stored ref matches nothing in the catalog is reported separately, not
counted as orphaned -- the song is gone, not the param.

`available_params` from GET /api/v2/catalog is the raw per-song list (it does
NOT include the backend's ALWAYS_ALLOWED_PARAMS union -- that union only
happens server-side in `_load_song_metadata` at generate time). This script
adds the same always-allowed names by hand, read from the shared contract
fixture (tests/fixtures/chart-param-contracts.json, `alwaysAllowed` key) --
the same fixture test_chart_param_contracts.py pins app.py's
ALWAYS_ALLOWED_PARAMS against, so this script tracks the backend without a
hardcoded, driftable copy.

Dual-write awareness: a per-song pref entry can appear twice in
preferredLyricsLanguages (once under the songID key, once under the title
compat key, #223). Both keys are resolved and deduped to one logical entry
per user per song before counting, so a dual-written pair is not double
counted.

No writes. No --apply mode -- this is sizing, not repair.

Usage:
    python3 tools/audit_orphaned_params.py [--out PATH]

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import json
import os
import sys
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import firebase_admin
import requests
from firebase_admin import firestore as firebase_firestore

CATALOG_URL = 'https://www.musicforge.org/api/v2/catalog'

CONTRACT_FIXTURE = Path(__file__).parent.parent / 'tests' / 'fixtures' / 'chart-param-contracts.json'


def load_always_allowed():
    """Read the always-allowed param set from the shared contract fixture.

    This is the same fixture backend/web/iOS tests all pin against
    (test_chart_param_contracts.py::test_always_allowed_matches proves
    fixture == app.py's ALWAYS_ALLOWED_PARAMS), so this script tracks the
    backend without a second, driftable hardcoded copy.
    """
    with open(CONTRACT_FIXTURE, encoding='utf-8') as f:
        fixture = json.load(f)
    return set(fixture['alwaysAllowed'])


# Mirrors app.py ALWAYS_ALLOWED_PARAMS via the shared contract fixture. The
# catalog endpoint does not union these in (see module docstring), so every
# song's allowed set is computed as `set(available_params) | ALWAYS_ALLOWED`.
ALWAYS_ALLOWED = load_always_allowed()

# Keys that live in dedicated request fields, never in `params`. Mirrors
# RESERVED_PARAM_KEYS in frontend/src/types/chartRendition.ts.
RESERVED_KEYS = {'whatKey', 'lyricsLanguage', 'tempoBpm', 'timeSignature', 'whatClef'}

DEFAULT_OUT = (
    '/private/tmp/claude-501/-Users-nico-src-musicforge/'
    '49948a05-7f40-4a8b-89c0-6244f02a7880/scratchpad/orphaned-params-report.json'
)


def normalize_title(s):
    """Diacritic/case-insensitive title key, matching backfill_setlist_song_ids.py."""
    if not s:
        return ''
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = s.lower().strip()
    for article in ('the ', 'an ', 'a '):
        if s.startswith(article):
            s = s[len(article):]
            break
    return s


def load_catalog():
    """Fetch the live catalog and index it by songID and by title (exact + normalized)."""
    resp = requests.get(CATALOG_URL, timeout=30)
    resp.raise_for_status()
    payload = resp.json()
    songs = payload.get('songs', [])

    by_id = {}
    by_title = {}
    by_normalized_title = {}
    for song in songs:
        title = song.get('title')
        song_id = song.get('song_id')
        allowed = set(song.get('available_params') or []) | ALWAYS_ALLOWED
        record = {'title': title, 'song_id': song_id, 'allowed': allowed, 'format': song.get('format')}
        if song_id:
            by_id[song_id] = record
        if title:
            by_title[title] = record
            by_normalized_title.setdefault(normalize_title(title), record)
    return {
        'total': payload.get('total', len(songs)),
        'by_id': by_id,
        'by_title': by_title,
        'by_normalized_title': by_normalized_title,
    }


def resolve_song(catalog, song_id, title):
    """songID first, then exact title, then normalized title. Returns (record, method)."""
    if song_id and song_id in catalog['by_id']:
        return catalog['by_id'][song_id], 'songID'
    if title and title in catalog['by_title']:
        return catalog['by_title'][title], 'title-exact'
    if title:
        norm = normalize_title(title)
        if norm in catalog['by_normalized_title']:
            return catalog['by_normalized_title'][norm], 'title-normalized'
    return None, 'not-found'


def scan_lyrics_prefs(db, catalog):
    """users/{uid}.preferredLyricsLanguages -> one logical (song, param) entry per
    user, deduping the songID/title dual-write pair onto whichever key resolves."""
    findings = []
    not_found = []
    users_scanned = 0
    entries_scanned = 0

    for doc in db.collection('users').stream():
        users_scanned += 1
        data = doc.to_dict() or {}
        pref_map = data.get('preferredLyricsLanguages')
        if not isinstance(pref_map, dict) or not pref_map:
            continue

        # Dedupe dual-write pairs: group raw keys by resolved song identity.
        seen_songs = {}  # resolved key -> (record_or_None, method, value, raw_keys)
        for raw_key, value in pref_map.items():
            entries_scanned += 1
            if not isinstance(value, str) or not value:
                continue
            record, method = resolve_song(catalog, raw_key, raw_key)
            dedupe_key = record['song_id'] or record['title'] if record else ('__unresolved__', raw_key)
            bucket = seen_songs.setdefault(dedupe_key, {'record': record, 'method': method, 'value': value, 'raw_keys': []})
            bucket['raw_keys'].append(raw_key)

        for bucket in seen_songs.values():
            record = bucket['record']
            if record is None:
                not_found.append({
                    'surface': 'users.preferredLyricsLanguages',
                    'uid': doc.id,
                    'raw_keys': bucket['raw_keys'],
                })
                continue
            if record['format'] == 'barstock':
                # Barstock songs render client-side; a stored lyricsLanguage
                # pref for one is never turned into a generate() call.
                continue
            allowed = record['allowed']
            if 'lyricsLanguage' not in allowed:
                findings.append({
                    'surface': 'users.preferredLyricsLanguages',
                    'uid': doc.id,
                    'song_title': record['title'],
                    'song_id': record['song_id'],
                    'param': 'lyricsLanguage',
                    'value': bucket['value'],
                    'resolution': bucket['method'],
                })

    return findings, not_found, users_scanned, entries_scanned


def item_effective_params(item):
    """rendition.options (canonical) with legacy `params` fallback, plus the
    resolved lyricsLanguage merged in under its own key. Mirrors
    renditionToGenerateParams() + resolveItemExtraParams()/resolveItemLyricsLanguage()
    (frontend/src/types/chartRendition.ts, frontend/src/types/setlist.ts)."""
    rendition = item.get('rendition') if isinstance(item.get('rendition'), dict) else None
    legacy_params = item.get('params') if isinstance(item.get('params'), dict) else {}

    if rendition and isinstance(rendition.get('options'), dict) and rendition['options']:
        source = rendition['options']
    else:
        source = legacy_params

    options = {
        k: v for k, v in source.items()
        if k not in RESERVED_KEYS and isinstance(v, (str, bool))
    }

    lyrics = None
    if rendition and rendition.get('lyricsLanguage'):
        lyrics = rendition['lyricsLanguage']
    elif legacy_params.get('lyricsLanguage'):
        lyrics = legacy_params['lyricsLanguage']
    elif item.get('lyricsLanguage'):
        lyrics = item['lyricsLanguage']
    if isinstance(lyrics, str) and lyrics:
        options['lyricsLanguage'] = lyrics

    return options


def scan_setlist_items(db, catalog):
    findings = []
    not_found = []
    setlists_scanned = 0
    items_scanned = 0
    param_entries_scanned = 0

    for doc in db.collection('setlists').stream():
        setlists_scanned += 1
        data = doc.to_dict() or {}
        owner_id = data.get('ownerId')
        items = data.get('items') or []
        if not isinstance(items, list):
            continue

        for item in items:
            if not isinstance(item, dict):
                continue
            items_scanned += 1
            title = item.get('songTitle')
            song_id = item.get('songID')
            params = item_effective_params(item)
            if not params:
                continue

            record, method = resolve_song(catalog, song_id, title)
            if record is None:
                not_found.append({
                    'surface': 'setlists.items',
                    'setlist_id': doc.id,
                    'owner_id': owner_id,
                    'item_id': item.get('id'),
                    'song_title': title,
                    'song_id': song_id,
                })
                continue

            if record['format'] == 'barstock':
                # Barstock songs render client-side; the setlist item's
                # stored params (including barstock*-prefixed display prefs
                # picked up from the legacy flat `params` field) never reach
                # a generate() call, so they cannot orphan-400.
                continue

            param_entries_scanned += len(params)
            allowed = record['allowed']
            for param, value in params.items():
                if param not in allowed:
                    findings.append({
                        'surface': 'setlists.items',
                        'uid': owner_id,
                        'setlist_id': doc.id,
                        'item_id': item.get('id'),
                        'song_title': record['title'],
                        'song_id': record['song_id'],
                        'param': param,
                        'value': value,
                        'resolution': method,
                    })

    return findings, not_found, setlists_scanned, items_scanned, param_entries_scanned


def truncate_uid(uid):
    if not uid or len(uid) <= 10:
        return uid or '(none)'
    return f'{uid[:8]}…'


def aggregate(findings):
    """Group by (song_title, param) -> affected uids, sources, sample values."""
    groups = defaultdict(lambda: {'uids': set(), 'sources': set(), 'values': set(), 'song_id': None})
    for f in findings:
        key = (f['song_title'], f['param'])
        g = groups[key]
        g['uids'].add(f.get('uid') or '(none)')
        g['sources'].add(f['surface'])
        g['values'].add(str(f['value']))
        g['song_id'] = f.get('song_id')
    rows = []
    for (song_title, param), g in groups.items():
        rows.append({
            'song_title': song_title,
            'song_id': g['song_id'],
            'param': param,
            'affected_user_count': len(g['uids']),
            'affected_uids': sorted(g['uids']),
            'sources': sorted(g['sources']),
            'sample_values': sorted(g['values'])[:5],
        })
    rows.sort(key=lambda r: (-r['affected_user_count'], r['song_title'], r['param']))
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument('--out', default=DEFAULT_OUT, help='JSON report path')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    print(f'Fetching catalog from {CATALOG_URL} ...')
    catalog = load_catalog()
    print(f"Catalog loaded: {catalog['total']} songs.")

    print('Scanning users/{uid}.preferredLyricsLanguages ...')
    lyrics_findings, lyrics_not_found, users_scanned, lyrics_entries = scan_lyrics_prefs(db, catalog)

    print('Scanning setlists/{id}.items[] ...')
    (setlist_findings, setlist_not_found, setlists_scanned,
     items_scanned, setlist_param_entries) = scan_setlist_items(db, catalog)

    all_findings = lyrics_findings + setlist_findings
    all_not_found = lyrics_not_found + setlist_not_found
    aggregated = aggregate(all_findings)

    total_param_entries = lyrics_entries + setlist_param_entries
    all_affected_uids = {f.get('uid') or '(none)' for f in all_findings}

    report = {
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'catalog_total_songs': catalog['total'],
        'surfaces_scanned': [
            'users/{uid}.preferredLyricsLanguages',
            'setlists/{id}.items[].rendition.options (or legacy .params) + lyricsLanguage',
        ],
        'always_allowed_params': sorted(ALWAYS_ALLOWED),
        'counts': {
            'users_scanned': users_scanned,
            'preferred_lyrics_language_entries_scanned': lyrics_entries,
            'setlists_scanned': setlists_scanned,
            'setlist_items_scanned': items_scanned,
            'setlist_param_entries_scanned': setlist_param_entries,
            'total_param_entries_scanned': total_param_entries,
            'orphaned_findings': len(all_findings),
            'orphaned_song_param_groups': len(aggregated),
            'distinct_affected_users': len(all_affected_uids),
            'songs_not_found_in_catalog': len(all_not_found),
        },
        'orphaned': aggregated,
        'raw_findings': all_findings,
        'songs_not_found_in_catalog': all_not_found,
    }

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, 'w') as fh:
        json.dump(report, fh, indent=2, default=str)

    # --- Console summary ----------------------------------------------------
    print()
    print('=== Orphaned-param audit summary ===')
    print(f"Users scanned: {users_scanned}")
    print(f"Setlists scanned: {setlists_scanned} ({items_scanned} items)")
    print(f"Stored param entries scanned: {total_param_entries} "
          f"({lyrics_entries} preferredLyricsLanguages + {setlist_param_entries} setlist-item params)")
    print(f"Songs referenced that no longer exist in the catalog: {len(all_not_found)}")
    print(f"Orphaned param entries: {len(all_findings)}, across {len(aggregated)} (song, param) groups, "
          f"{len(all_affected_uids)} distinct affected users")
    print()
    if not aggregated:
        print('No orphaned per-song params found.')
    else:
        print('Top offenders (song, param) by affected user count:')
        for row in aggregated[:30]:
            uids = ', '.join(truncate_uid(u) for u in row['affected_uids'][:5])
            more = '' if len(row['affected_uids']) <= 5 else f" (+{len(row['affected_uids']) - 5} more)"
            print(f"  {row['song_title']!r} · {row['param']} "
                  f"— {row['affected_user_count']} user(s) [{uids}{more}] "
                  f"sample={row['sample_values']} via {row['sources']}")

    print()
    print(f'Full report (untruncated UIDs) written to {args.out}')


if __name__ == '__main__':
    main()
