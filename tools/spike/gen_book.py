#!/usr/bin/env python3
"""Spike prototype: assemble a TeX book def into one LilyPond \\book PDF.

Approach (forced by what we learned): stock wrappers can't be \\include'd as-is
into a multi-song book — their top-level \\header collapses to one global header
(last wins) and their assignments are illegal inside \\bookpart. So per song we:
  1. set the wrapper vars (subtitle/whatKey/whatClef) at top level
  2. reset optional refrain* vars to ##f (kills (defined? ...) bleed across songs)
  3. emit Core's *definitions* at top level (header + trailing includes stripped)
  4. wrap the score in \\bookpart { \\header {<scoped>} \\include refrain.ily }
"""
import re, os, sys

LD = sys.argv[1]
BOOK = sys.argv[2] if len(sys.argv) > 2 else "Spring Songs"

# optional vars guarded by (defined? 'X) in refrain.ily — reset each so a prior
# song's definition doesn't bleed into a later song that omits it.
OPTIONAL = [
    "refrainAltChords", "refrainKicksOverTime", "printNoteNames", "refrainBass",
    "refrainLyrics", "refrainLyricsTwo", "refrainLyricsThree", "refrainLyricsFour",
    "refrainTwoLanguages", "refrainMelodyTwo", "refrainLyricsVoiceTwo",
    "refrainLyricsTwoVoiceTwo", "refrainMelodyThree", "refrainLyricsVoiceThree",
    "refrainLyricsTwoVoiceThree", "hideLyrics", "altChordSize", "chordSize",
]


def balanced_block(text, start):
    """Return (block_text, end_index) for a {...} starting at the '{' at/after start."""
    i = text.index("{", start)
    depth, j = 0, i
    while j < len(text):
        if text[j] == "{":
            depth += 1
        elif text[j] == "}":
            depth -= 1
            if depth == 0:
                return text[i:j + 1], j + 1
        j += 1
    raise ValueError("unbalanced")


def split_core(core_text):
    """-> (defs_without_header, header_block). Strip trailing paper/refrain includes."""
    m = re.search(r"\\header\s*", core_text)
    hdr_start = m.start()
    header_block, hdr_end = balanced_block(core_text, m.end())
    defs = core_text[:hdr_start] + core_text[hdr_end:]
    # drop the trailing paper.ily / refrain.ily includes — we emit those ourselves
    defs = re.sub(r'\\include\s+"\.\./Include/paper\.ily"\s*', "", defs)
    defs = re.sub(r'\\include\s+"\.\./Include/refrain\.ily"\s*', "", defs)
    # inlined into the spike dir → make remaining relative includes absolute
    defs = defs.replace('"../Include/', f'"{LD}/Include/').replace('"../Core/', f'"{LD}/Core/')
    return defs, header_block


def parse_wrapper(wpath):
    """-> (dict of var assignments, core_include_path)."""
    txt = open(wpath).read()
    core = re.search(r'\\include\s+"(\.\./Core/[^"]+)"', txt).group(1)
    return txt, core


tex = open(os.path.join(LD, "TeX", f"{BOOK}.tex")).read()
entries = re.findall(r'\\(d?[mx]?song)\{([^}]*)\}\{"([^"]+)"\}', tex)

out = ['\\version "2.26.0"', '\\include "english.ly"']
# book-level paper: two-sided so 2-page songs land on the left
out.append('\\paper { two-sided = ##t  print-all-headers = ##t }')

WRAP = os.path.join(LD, "Wrappers")
for macro, title, path in entries:
    base = os.path.basename(path)
    wtxt, core_rel = parse_wrapper(os.path.join(WRAP, base + ".ly"))
    core_abs = os.path.normpath(os.path.join(WRAP, core_rel))
    defs, header_block = split_core(open(core_abs).read())

    out.append(f"\n% ===== {title} ({macro}) =====")
    # 1. wrapper var assignments (subtitle/whatKey/whatClef), minus include lines
    for line in wtxt.splitlines():
        s = line.strip()
        if s and not s.startswith("\\include") and not s.startswith("\\version"):
            out.append(s)
    # 2. reset optional vars to kill bleed
    out.append("".join(f"{v} = ##f " for v in OPTIONAL))
    # 3. Core defs at top level (header + trailing includes already stripped)
    out.append(defs.strip())
    # 3b. transformed refrain at top level -> defines `songScore` (assignments legal here)
    out.append('\\include "refrain_book.ily"')
    # 4. scoped header + the captured score inside a bookpart
    out.append("\\bookpart {")
    out.append(f"  \\header {header_block}")
    out.append("  \\songScore")
    out.append("}")

open("book_regen.ly", "w").write("\n".join(out) + "\n")
print(f"{len(entries)} songs -> book_regen.ly")
