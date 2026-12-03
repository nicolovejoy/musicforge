#!/usr/bin/env python3
"""Survey wrapper-level presets across the LilyPond corpus (#140, Part A).

Read-only. Runs the pure `wrapper_presets` ingestion over every wrapper and
prints corpus statistics — the data Eric needs to answer #140 Q1-Q3 (how many
songs have multiple canonical keys, what multi-singer combos exist, voice-type
distribution) plus tempo coverage as Eric ships those fields.

Usage:
    python3 tools/analyze_wrapper_presets.py [WRAPPERS_DIR]

Default WRAPPERS_DIR is lilypond-data/Wrappers relative to repo root.
"""
import sys
from collections import Counter
from pathlib import Path

# Allow running from repo root or tools/.
REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from wrapper_presets import build_presets_by_core, parse_wrapper_file  # noqa: E402


def main() -> None:
    wd = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO_ROOT / "lilypond-data" / "Wrappers"
    files = sorted(wd.glob("*.ly"))

    inst = parse_fail = empty_sub = 0
    presets = []
    for f in files:
        try:
            p = parse_wrapper_file(f)
        except ValueError:
            parse_fail += 1
            continue
        if p["isInstrumentOutput"]:
            inst += 1
        elif not p["subtitleRaw"]:
            empty_sub += 1
        else:
            presets.append(p)

    print(f"Wrapper files:              {len(files)}")
    print(f"  unparseable filenames:    {parse_fail}")
    print(f"  instrument-output renders:{inst}")
    print(f"  empty-subtitle (excluded):{empty_sub}")
    print(f"  song presets:             {len(presets)}")

    by_core = build_presets_by_core(wd)
    print(f"\nSongs with >=1 preset: {len(by_core)}")

    multi_std = {c: ps for c, ps in by_core.items()
                 if sum(1 for p in ps if p["isStandard"]) > 1}
    print(f"\nQ1 — songs with >1 'Standard' preset: {len(multi_std)}")
    for c, ps in sorted(multi_std.items()):
        keys = [f"{p['key']}{'+' + str(p['octave']) if p['octave'] else ''}"
                for p in ps if p["isStandard"]]
        print(f"   {c[:50]:50} {keys}")

    multi_singer = [p for p in presets if len(p["singers"]) > 1]
    print(f"\nQ2 — multi-singer presets: {len(multi_singer)}")
    for combo, n in Counter(" + ".join(p["singers"]) for p in multi_singer).most_common(15):
        print(f"   {n:3}  {combo}")

    # Voice-type is no longer modeled (Eric #140 2026-05-30). Survey the real
    # gender signal (the singerGender option) and option coverage instead.
    genders = Counter(p["options"].get("singerGender") for p in presets
                      if p.get("options", {}).get("singerGender"))
    opt_keys = Counter(k for p in presets for k in p.get("options", {}))
    named = sorted({s for p in presets for s in p["singers"]})
    print(f"\nQ3 — singerGender values: {dict(genders)}")
    print(f"     option coverage: {dict(opt_keys)}")
    print(f"     distinct named singers: {len(named)}")

    with_ind = [p for p in presets if p["tempoIndication"]]
    with_bpm = [p for p in presets if p["tempoBPM"] is not None]
    print(f"\nTempo — w/ indication: {len(with_ind)}; w/ bpm: {len(with_bpm)}")
    for p in with_ind[:10]:
        print(f"   {p['wrapperFile'][:42]:42} {p['tempoIndication']!r} bpm={p['tempoBPM']}")

    notes_only = [p for p in presets if p["notes"] and not p["isStandard"]
                  and not p["isAlternate"] and not p["singers"]]
    print(f"\nFree-form-only subtitles (notes, no class): {len(notes_only)}")
    for s, n in Counter(p["subtitleRaw"] for p in notes_only).most_common(15):
        print(f"   {n:3}  {s!r}")


if __name__ == "__main__":
    main()
