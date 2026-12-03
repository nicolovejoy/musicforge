#!/usr/bin/env python3
"""Corpus scan for #259 (singer wrappers are preset-only, excluded from the
plain-key placement curve).

Re-runs the #255 corpus scan (instrument-vs-singer anchor tie-break) with the
BEFORE/AFTER pair updated to this issue's change:

    BEFORE = current main `placement.ts` logic (post-#255): deriveAnchors adds
             every preset as an anchor; preferAnchor ranks instrument anchors
             (isStandard/isAlternate) above singer anchors on a pitch-class
             collision.
    AFTER  = #259 logic: deriveAnchors SKIPS presets that are neither
             isStandard nor isAlternate (singer wrappers never become plain-key
             anchors); preferAnchor's instrument-vs-singer clause is dead code
             and removed (every remaining anchor is already instrument-grade).

Both are reimplemented here in Python (mirroring `frontend/src/utils/
placement.ts` / `Placement.swift`) rather than shelling out to node/swift, so
the scan is a single self-contained script.

For every Standard-wrapper song in `lilypond-data/Wrappers`, computes the
plain-key placement octave at all 12 pitch classes under BEFORE and AFTER and
reports any song where they diverge. Expected result (per #259): zero diffs —
#255 already promoted the only two affected songs (East of the Sun, I
Remember You) to their instrument anchor via the tie-break; excluding singer
anchors outright should not change anything further since the tie-break
already always preferred the instrument anchor when both existed at the same
pitch class.

Usage:
    python3 tools/placement_corpus_scan.py [WRAPPERS_DIR]

Default WRAPPERS_DIR is lilypond-data/Wrappers relative to repo root.
"""
import math
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from build_catalog import get_standard_wrappers, order_wrappers_by_standard_rule  # noqa: E402
from wrapper_presets import (  # noqa: E402
    build_presets_by_core,
    parse_wrapper_file,
    to_catalog_preset,
)

# Mirrors ROOT_PITCH_CLASS in placement.ts / Placement.swift, one canonical
# spelling per pitch class (flats preferred, matching jazz-chart convention).
TARGET_KEYS = ["c", "df", "d", "ef", "e", "f", "gf", "g", "af", "a", "bf", "b"]

ROOT_PITCH_CLASS = {
    "c": 0, "cs": 1, "df": 1, "d": 2, "ds": 3, "ef": 3, "e": 4, "f": 5,
    "fs": 6, "gf": 6, "g": 7, "gs": 8, "af": 8, "a": 9, "as": 10, "bf": 10, "b": 11,
}


def key_pitch_class(api_key):
    if not api_key:
        return None
    root = api_key[:-1] if api_key.endswith("m") else api_key
    return ROOT_PITCH_CLASS.get(root.lower())


def pc_distance(a, b):
    d = abs(a - b) % 12
    return min(d, 12 - d)


def prefer_anchor_before(a, b):
    """Current main (post-#255) preferAnchor: instrument anchors outrank
    singer anchors, THEN isStandard, THEN smaller |octave|, THEN lower octave."""
    if a["isDefault"] != b["isDefault"]:
        return a["isDefault"]
    a_inst = a["isStandard"] or a["isAlternate"]
    b_inst = b["isStandard"] or b["isAlternate"]
    if a_inst != b_inst:
        return a_inst
    if a["isStandard"] != b["isStandard"]:
        return a["isStandard"]
    if abs(a["octave"]) != abs(b["octave"]):
        return abs(a["octave"]) < abs(b["octave"])
    return a["octave"] < b["octave"]


def prefer_anchor_after(a, b):
    """#259 preferAnchor: instrument-vs-singer clause removed (dead — every
    surviving anchor is already instrument-grade after deriveAnchors excludes
    singer presets). isDefault, then isStandard, then smaller |octave|, then
    lower octave."""
    if a["isDefault"] != b["isDefault"]:
        return a["isDefault"]
    if a["isStandard"] != b["isStandard"]:
        return a["isStandard"]
    if abs(a["octave"]) != abs(b["octave"]):
        return abs(a["octave"]) < abs(b["octave"])
    return a["octave"] < b["octave"]


def derive_anchors(default_key, presets, *, exclude_singers, prefer_fn):
    by_pc = {}

    def consider(candidate):
        existing = by_pc.get(candidate["pitchClass"])
        if existing is None or prefer_fn(candidate, existing):
            by_pc[candidate["pitchClass"]] = candidate

    default_pc = key_pitch_class(default_key)
    if default_pc is not None:
        consider({"pitchClass": default_pc, "octave": 0, "isDefault": True,
                   "isStandard": True, "isAlternate": False})

    for p in presets or []:
        pc = key_pitch_class(p.get("key"))
        if pc is None:
            continue
        is_standard = bool(p.get("isStandard"))
        is_alternate = bool(p.get("isAlternate"))
        if exclude_singers and not (is_standard or is_alternate):
            continue
        consider({
            "pitchClass": pc,
            "octave": p.get("octave") or 0,
            "isDefault": False,
            "isStandard": is_standard,
            "isAlternate": is_alternate,
        })
    return list(by_pc.values())


def placement_octave(target_key, default_key, presets, *, exclude_singers, prefer_fn):
    target_pc = key_pitch_class(target_key)
    if target_pc is None:
        return 0

    anchors = derive_anchors(default_key, presets, exclude_singers=exclude_singers, prefer_fn=prefer_fn)
    if not anchors:
        return 0

    exact = next((a for a in anchors if a["pitchClass"] == target_pc), None)
    if exact is not None:
        return exact["octave"]

    best = None
    best_dist = None
    for a in anchors:
        dist = pc_distance(a["pitchClass"], target_pc)
        if best is None or dist < best_dist or (dist == best_dist and prefer_fn(a, best)):
            best = a
            best_dist = dist
    if best is None:
        return 0

    if best["isDefault"]:
        return 0

    # Math.round ties toward +Infinity (JS/Swift parity) — NOT Python's
    # round-half-to-even, which would disagree at an exact tritone.
    anchor_ref = best["pitchClass"] + 12 * best["octave"]
    octave = math.floor((anchor_ref - target_pc) / 12 + 0.5)
    return 0 if octave == 0 else octave


def placement_before(target_key, default_key, presets):
    return placement_octave(target_key, default_key, presets, exclude_singers=False, prefer_fn=prefer_anchor_before)


def placement_after(target_key, default_key, presets):
    return placement_octave(target_key, default_key, presets, exclude_singers=True, prefer_fn=prefer_anchor_after)


def main():
    wrappers_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO_ROOT / "lilypond-data" / "Wrappers"

    presets_by_core = build_presets_by_core(wrappers_dir)

    standard_wrappers = order_wrappers_by_standard_rule(get_standard_wrappers(wrappers_dir))

    seen_prefixes = set()
    songs = []
    for w in standard_wrappers:
        prefix = w.stem.split(" - Ly - ")[0]
        if prefix in seen_prefixes:
            continue
        seen_prefixes.add(prefix)
        try:
            parsed = parse_wrapper_file(w)
        except ValueError:
            continue
        default_key = parsed["key"]
        base_octave = parsed.get("octave") or 0
        core_file = parsed.get("coreFile")
        raw_presets = presets_by_core.get(core_file, []) if core_file else []
        presets = [to_catalog_preset(p, base_octave=base_octave) for p in raw_presets]
        songs.append((prefix, default_key, presets))

    print(f"Songs scanned: {len(songs)}")

    diffs = []
    for title, default_key, presets in songs:
        for key in TARGET_KEYS:
            before = placement_before(key, default_key, presets)
            after = placement_after(key, default_key, presets)
            if before != after:
                diffs.append((title, default_key, key, before, after))

    if not diffs:
        print("Zero diffs: BEFORE (post-#255 main) == AFTER (#259 exclusion) across all songs/keys.")
        return

    print(f"\n{len(diffs)} diff(s) found — REVIEW BEFORE MERGE:\n")
    by_song = {}
    for title, default_key, key, before, after in diffs:
        by_song.setdefault((title, default_key), []).append((key, before, after))
    for (title, default_key), changes in sorted(by_song.items()):
        change_str = ", ".join(f"{k} {b:+d}->{a:+d}" for k, b, a in changes)
        print(f"  {title[:50]:50} (default {default_key:4}) {change_str}")


if __name__ == "__main__":
    main()
