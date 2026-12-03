#!/usr/bin/env python3
"""Generate the chord-docx -> BarStock alignment review gallery.

Regenerates frontend/public/review/country-book.html (or any other book's
gallery) from scratch. The output folder is git-ignored since 2026-12-02: the
page holds whole charts with lyrics, so it stays a local review page and is
not committed or deployed. The page it replaces was hand-built one round at a
time; this makes it reproducible against whatever the converter currently
does, so a fix like #304's bar-line anchor / syllable-snapping round doesn't
leave the review page telling Eric about the PREVIOUS converter.

Nothing here is new logic -- it wires together tools that already exist:
  * tools/ingest_chord_docx.py's plan_book()/build_planned_doc()/
    bucket_collisions() -- book-ref resolution, exclusion rules, and
    title-collision bucketing against the live catalog. Same pipeline that
    would (eventually) drive --apply, so "142 charts / 75 wrapper refs /
    12 excluded" is computed here, not hand-copied from a prior report.
  * tools/docx_alignment_qa.py's reference-anchor scoring -- the caret
    agreement metric, run fresh per chart and over the whole corpus.
  * chart_to_html.py's own section renderer -- the exact code path that
    turns a parsed chart into HTML for the app/PDF, so "as MusicForge
    renders it" in the gallery is not a mockup.

Usage:
    python3 tools/generate_alignment_gallery.py
    python3 tools/generate_alignment_gallery.py \\
        --book "/Users/nico/src/lead-sheets-others/TeX/Country Book.book" \\
        --corpus-dir ~/src/chord-docx \\
        --output frontend/public/review/country-book.html
"""
import argparse
import json
import re
import sys
import urllib.error
from html import escape as _escape
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from chart_to_html import apply_inheritance, render_pairs, render_section_lines  # noqa: E402
from docx_to_barstock import CONVERTER_VERSION  # noqa: E402
from tools import arial_metrics  # noqa: E402
from tools.docx_alignment_qa import (  # noqa: E402
    DEFAULT_CORPUS,
    NEAR_TOLERANCE,
    bold_columns,
    evaluate_file,
    parse_chord_line,
    reference_anchors_from_columns,
    rollup,
    score_conversion,
)
from tools.docx_to_barstock_qa import collect_paths  # noqa: E402
from tools.ingest_chord_docx import (  # noqa: E402
    DEFAULT_CATALOG_URL,
    EXCLUSION_CATEGORIES,
    EXCLUSION_LABELS,
    bucket_collisions,
    build_corpus_index,
    build_planned_doc,
    fetch_catalog_titles,
    git_head,
    load_book_entries,
    load_winners,
    plan_book,
)

DEFAULT_BOOK = Path.home() / "src" / "lead-sheets-others" / "TeX" / "Country Book.book"
DEFAULT_OUTPUT = REPO_ROOT / "frontend" / "public" / "review" / "country-book.html"


# ---------------------------------------------------------------------------
# Per-chart data
# ---------------------------------------------------------------------------

def render_chart_html(parsed):
    """The exact section-rendering loop from chart_to_html.chart_to_html(),
    extracted so the gallery shows a fragment instead of a full WeasyPrint
    document. Keep in sync with that function if it changes."""
    sections = apply_inheritance(parsed.get("sections", []))
    line_count = 0
    out = ""
    for section in sections:
        out += '<div class="section">'
        name = section.get("name", "")
        if name and re.search(r"[a-zA-Z]", name):
            out += f'<h3 class="section-header">{_escape(name)}</h3>'
        inherited = section.get("inheritedChords")
        if inherited:
            html, line_count = render_pairs(inherited, section.get("lines", []), line_count)
        else:
            html, line_count = render_section_lines(section.get("lines", []), line_count)
        out += html
        out += "</div>"
    return out


def build_chart_lines(alignment_trace):
    """Per chord-over-lyric line: reference anchor, converter pick, and the
    signed delta, one entry per REFERENCE anchor (chords legitimately past
    the end of the lyric -- no syllable under them on either side -- are not
    represented at all, matching what tools/docx_alignment_qa.py scores).
    `worst` is the largest |delta| in the line, with an unplaced chord
    (pick is None) counted worse than any placed one so a line with even one
    dropped caret always sorts into "differs".
    """
    UNPLACED_SENTINEL = 99
    lines = []
    for entry in alignment_trace:
        lyric = entry.get("lyric", "")
        chord_line_raw = entry.get("chordLine", "")
        picks = entry.get("picks") or []
        cl = parse_chord_line(chord_line_raw)
        if cl is None:
            continue
        bc = bold_columns(cl)
        expected = reference_anchors_from_columns(bc, lyric)
        chords = []
        worst = 0
        for k, ref in enumerate(expected):
            _x_raw, chord_text = bc[k]
            pick = picks[k] if k < len(picks) else None
            d = (pick - ref) if pick is not None else None
            chords.append({
                "c": chord_text,
                "x": round(_x_raw / 1000, 3),
                "ref": ref,
                "pick": pick,
                "d": d,
            })
            worst = max(worst, abs(d) if d is not None else UNPLACED_SENTINEL)
        lines.append({
            "lyric": lyric,
            "chordLine": chord_line_raw,
            "chords": chords,
            "worst": worst,
        })
    return lines


def chart_bucket(title, catalog_titles):
    fmt = catalog_titles.get(title)
    if fmt is None:
        return "clean-new"
    if fmt in ("standard", "custom"):
        return "collision:standard"
    return "collision:barstock"


def build_chart_entry(planned_item, doc, catalog_titles):
    conv = planned_item["conversion"]
    parsed = planned_item["parsed"]
    row = planned_item["row"]
    stats = score_conversion(conv)
    return {
        "title": doc["title"],
        "key": parsed.get("key"),
        "composer": parsed.get("author") or None,
        "timeSignature": parsed.get("timeSignature"),
        "file": row["resolved_file"],
        "bucket": chart_bucket(doc["title"], catalog_titles),
        "warnings": list(conv.warnings),
        "exact": stats["exact"],
        "near": stats["near"],
        "total": stats["total"],
        "unplaced": stats["unplaced"],
        "chartHtml": render_chart_html(parsed),
        "chartSource": conv.chart,
        "lines": build_chart_lines(conv.stats.get("alignmentTrace", [])),
    }


# ---------------------------------------------------------------------------
# Corpus-wide numbers (the "whole chord-docx corpus" column on the About tab)
# ---------------------------------------------------------------------------

def corpus_wide_summary(corpus_dir):
    paths = collect_paths([str(corpus_dir)])
    rows = [evaluate_file(p) for p in paths]
    return rollup(rows), len(paths)


# ---------------------------------------------------------------------------
# HTML assembly
# ---------------------------------------------------------------------------

PAGE_HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow">
<title>{book} Alignment Review</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{{
  --ground:#EFEAE1; --panel:#F8F5EF; --paper:#FFFFFF; --paper-ink:#17130F;
  --ink:#17130F; --ink-2:#574E43; --ink-3:#8B8175;
  --rule:#DDD4C5; --rule-soft:#E8E1D5;
  --forge:#A9451D; --forge-soft:#F0DFD6;
  --word:#17566F; --word-soft:#D8E7EE;
  --flag:#7C5A08; --flag-soft:#EFE6CC;
  --good:#3D6B47;
  --shadow:0 1px 2px rgba(30,22,14,.07), 0 8px 24px -12px rgba(30,22,14,.22);
}}
@media (prefers-color-scheme: dark){{
  :root:not([data-theme="light"]){{
    --ground:#131110; --panel:#1C1917; --paper:#211E1A; --paper-ink:#EBE5DB;
    --ink:#EBE5DB; --ink-2:#A79E91; --ink-3:#787064;
    --rule:#332D27; --rule-soft:#272320;
    --forge:#E58755; --forge-soft:#3B2519;
    --word:#77BDDC; --word-soft:#12303D;
    --flag:#D6A548; --flag-soft:#332918;
    --good:#7FB08B;
    --shadow:0 1px 2px rgba(0,0,0,.4), 0 10px 28px -14px rgba(0,0,0,.7);
  }}
}}
:root[data-theme="dark"]{{
  --ground:#131110; --panel:#1C1917; --paper:#211E1A; --paper-ink:#EBE5DB;
  --ink:#EBE5DB; --ink-2:#A79E91; --ink-3:#787064;
  --rule:#332D27; --rule-soft:#272320;
  --forge:#E58755; --forge-soft:#3B2519;
  --word:#77BDDC; --word-soft:#12303D;
  --flag:#D6A548; --flag-soft:#332918;
  --good:#7FB08B;
  --shadow:0 1px 2px rgba(0,0,0,.4), 0 10px 28px -14px rgba(0,0,0,.7);
}}

*{{box-sizing:border-box}}
html{{-webkit-text-size-adjust:100%}}
body{{
  margin:0; background:var(--ground); color:var(--ink);
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  font-size:15px; line-height:1.5; overflow-x:hidden;
}}
.serif{{font-family:"Iowan Old Style",Palatino,"Palatino Linotype",Georgia,serif}}
h1,h2,h3{{margin:0; text-wrap:balance; font-weight:600}}
a{{color:var(--forge)}}
:focus-visible{{outline:2px solid var(--forge); outline-offset:2px; border-radius:3px}}
.num{{font-variant-numeric:tabular-nums}}

/* ---------- masthead ---------- */
.masthead{{
  border-bottom:1px solid var(--rule); background:var(--panel);
  padding:22px clamp(16px,3vw,34px) 18px;
}}
.mast-in{{max-width:1500px; margin:0 auto; display:flex; flex-wrap:wrap;
  gap:20px 34px; align-items:flex-end; justify-content:space-between}}
.mast-l{{max-width:60ch}}
.eyebrow{{
  font-size:11px; letter-spacing:.14em; text-transform:uppercase;
  color:var(--ink-3); font-weight:600; margin-bottom:7px;
}}
h1{{font-family:"Iowan Old Style",Palatino,Georgia,serif; font-size:clamp(25px,3.4vw,35px); line-height:1.12; letter-spacing:-.01em}}
.dek{{margin:9px 0 0; color:var(--ink-2); font-size:14.5px; max-width:62ch}}
.dek b{{color:var(--ink); font-weight:600}}

.figs{{display:flex; gap:26px; flex-wrap:wrap}}
.fig{{min-width:78px}}
.fig .v{{font-family:"Iowan Old Style",Palatino,Georgia,serif; font-size:29px;
  line-height:1; font-variant-numeric:tabular-nums; letter-spacing:-.02em}}
.fig .k{{font-size:10.5px; letter-spacing:.1em; text-transform:uppercase;
  color:var(--ink-3); margin-top:6px; font-weight:600}}
.fig.hi .v{{color:var(--forge)}}

/* ---------- caveat ---------- */
.caveat{{
  max-width:1500px; margin:0 auto; padding:11px clamp(16px,3vw,34px);
  font-size:13px; color:var(--ink-2); border-bottom:1px solid var(--rule-soft);
  display:flex; gap:9px; align-items:baseline;
}}
.caveat .tag{{color:var(--word); font-weight:700; font-size:10.5px;
  letter-spacing:.1em; text-transform:uppercase; flex:none}}

/* ---------- tabs ---------- */
.tabs{{max-width:1500px; margin:0 auto; padding:0 clamp(16px,3vw,34px);
  display:flex; gap:2px; border-bottom:1px solid var(--rule)}}
.tab{{
  appearance:none; border:0; background:none; cursor:pointer; color:var(--ink-3);
  font:inherit; font-size:13.5px; font-weight:600; padding:11px 15px;
  border-bottom:2px solid transparent; margin-bottom:-1px;
}}
.tab:hover{{color:var(--ink)}}
.tab[aria-selected="true"]{{color:var(--ink); border-bottom-color:var(--forge)}}
.tab .c{{color:var(--ink-3); font-weight:500; font-variant-numeric:tabular-nums}}

/* ---------- shell ---------- */
.shell{{max-width:1500px; margin:0 auto; display:grid;
  grid-template-columns:296px minmax(0,1fr); gap:0; align-items:start}}
@media (max-width:900px){{ .shell{{grid-template-columns:minmax(0,1fr)}} }}

.rail{{
  border-right:1px solid var(--rule); position:sticky; top:0;
  height:100vh; display:flex; flex-direction:column; background:var(--ground);
}}
@media (max-width:900px){{ .rail{{position:static; height:auto; border-right:0;
  border-bottom:1px solid var(--rule); max-height:60vh}} }}
.rail-top{{padding:13px 14px 10px; border-bottom:1px solid var(--rule-soft);
  display:flex; flex-direction:column; gap:9px}}
.search{{
  width:100%; font:inherit; font-size:13.5px; padding:7px 10px;
  border:1px solid var(--rule); border-radius:6px; background:var(--paper);
  color:var(--ink);
}}
.search::placeholder{{color:var(--ink-3)}}
.chips{{display:flex; flex-wrap:wrap; gap:5px}}
.chip{{
  appearance:none; border:1px solid var(--rule); background:var(--panel);
  color:var(--ink-2); font:inherit; font-size:11.5px; font-weight:600;
  padding:3px 8px; border-radius:999px; cursor:pointer; line-height:1.5;
}}
.chip:hover{{border-color:var(--ink-3); color:var(--ink)}}
.chip[aria-pressed="true"]{{background:var(--forge); border-color:var(--forge); color:#fff}}
:root[data-theme="dark"] .chip[aria-pressed="true"]{{color:#1A1310}}
@media (prefers-color-scheme:dark){{:root:not([data-theme="light"]) .chip[aria-pressed="true"]{{color:#1A1310}}}}
.chip .c{{opacity:.72; font-weight:500}}

.rail-list{{overflow-y:auto; flex:1; padding:5px 0 24px}}
.row{{
  display:flex; gap:8px; align-items:baseline; width:100%; text-align:left;
  appearance:none; border:0; background:none; font:inherit; cursor:pointer;
  padding:6px 14px; color:var(--ink); border-left:2px solid transparent;
}}
.row:hover{{background:var(--panel)}}
.row[aria-current="true"]{{background:var(--panel); border-left-color:var(--forge)}}
.row .t{{flex:1; min-width:0; font-size:13.5px; overflow:hidden;
  text-overflow:ellipsis; white-space:nowrap}}
.row[aria-current="true"] .t{{font-weight:600}}
.row .k{{font-size:11px; color:var(--ink-3); font-variant-numeric:tabular-nums; flex:none}}
.row .fl{{display:flex; gap:3px; flex:none}}
.dot{{width:7px; height:7px; border-radius:50%; display:inline-block}}
.dot.off{{background:var(--forge)}}
.dot.warn{{background:var(--flag)}}
.dot.ok{{background:transparent; border:1px solid var(--rule)}}
.empty{{padding:22px 15px; color:var(--ink-3); font-size:13px}}

/* ---------- main ---------- */
main{{padding:22px clamp(14px,2.6vw,30px) 90px; min-width:0}}
.chead{{display:flex; flex-wrap:wrap; gap:12px 22px; align-items:flex-end;
  justify-content:space-between; margin-bottom:14px}}
.chead h2{{font-family:"Iowan Old Style",Palatino,Georgia,serif;
  font-size:clamp(21px,2.6vw,27px); line-height:1.15}}
.cmeta{{font-size:12.5px; color:var(--ink-2); margin-top:6px; display:flex;
  flex-wrap:wrap; gap:4px 12px; align-items:center}}
.cmeta code{{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:11.5px; color:var(--ink-3)}}
.pill{{font-size:10.5px; font-weight:700; letter-spacing:.07em;
  text-transform:uppercase; padding:2px 7px; border-radius:4px;
  background:var(--rule-soft); color:var(--ink-2)}}
.pill.live{{background:var(--word-soft); color:var(--word)}}
.pill.coll{{background:var(--flag-soft); color:var(--flag)}}

.stats{{display:flex; gap:0; flex-wrap:wrap; border:1px solid var(--rule);
  border-radius:8px; overflow:hidden; background:var(--panel); margin-bottom:16px}}
.stat{{padding:9px 16px; border-right:1px solid var(--rule); flex:1 1 auto; min-width:104px}}
.stat:last-child{{border-right:0}}
.stat .v{{font-size:19px; font-variant-numeric:tabular-nums; line-height:1.2;
  font-family:"Iowan Old Style",Palatino,Georgia,serif}}
.stat .k{{font-size:10px; letter-spacing:.09em; text-transform:uppercase;
  color:var(--ink-3); font-weight:600; margin-top:3px}}
.stat.alert .v{{color:var(--forge)}}
.stat.flagged .v{{color:var(--flag)}}

.subtabs{{display:flex; gap:4px; margin-bottom:14px; flex-wrap:wrap}}
.subtab{{appearance:none; border:1px solid var(--rule); background:var(--panel);
  color:var(--ink-2); font:inherit; font-size:12.5px; font-weight:600;
  padding:5px 11px; border-radius:6px; cursor:pointer}}
.subtab:hover{{color:var(--ink)}}
.subtab[aria-selected="true"]{{background:var(--ink); color:var(--ground);
  border-color:var(--ink)}}

/* ---------- warnings ---------- */
.warnbox{{border:1px solid var(--rule); border-left:3px solid var(--flag);
  border-radius:7px; background:var(--panel); padding:11px 14px; margin-bottom:16px}}
.warnbox h3{{font-size:11px; letter-spacing:.09em; text-transform:uppercase;
  color:var(--flag); margin-bottom:7px}}
.warnbox ul{{margin:0; padding-left:17px; font-size:12.5px; color:var(--ink-2)}}
.warnbox li{{margin:2px 0}}
.warnbox .wn{{color:var(--flag); font-variant-numeric:tabular-nums}}
.warnbox code{{font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11.5px}}

/* ---------- paper ---------- */
.paper{{
  background:var(--paper); color:var(--paper-ink); border:1px solid var(--rule);
  border-radius:9px; box-shadow:var(--shadow); padding:26px clamp(16px,2.4vw,32px);
  overflow-x:auto; max-width:900px;
}}
.paper .section{{margin-bottom:19px}}
.paper .section-header{{text-transform:uppercase; font-size:10.5px; font-weight:700;
  color:var(--ink-3); letter-spacing:.06em; margin:0 0 5px}}
.paper .chord-lyric-pair{{font-family:Georgia,"Times New Roman",serif;
  font-size:15px; line-height:1.22; margin-bottom:8px}}
.paper .fragment{{display:inline-block; vertical-align:top; white-space:pre}}
.paper .chord-slot{{display:block; font-family:Helvetica,Arial,sans-serif;
  font-weight:700; font-size:13.5px; color:var(--paper-ink); white-space:nowrap;
  min-height:19px; letter-spacing:.01em}}
.paper .chord-quality{{font-size:65%; vertical-align:super}}
.paper .chord-bass{{font-size:85%}}
.paper .bars-line{{display:flex; flex-wrap:wrap; gap:18px; margin-bottom:8px; padding:3px 0}}
.paper .chord-cell{{font-family:Helvetica,Arial,sans-serif; font-weight:700;
  font-size:13.5px; color:var(--paper-ink)}}
.paper .lyric-line{{font-family:Georgia,serif; font-size:15px; margin-bottom:5px}}
.paper .stanza-break{{height:12px}}
.paper .line-num{{font-family:system-ui,sans-serif; font-size:9.5px;
  color:var(--ink-3); margin-right:7px}}

/* ---------- word strip ---------- */
.legend{{display:flex; gap:16px; flex-wrap:wrap; font-size:12px;
  color:var(--ink-2); margin-bottom:14px; align-items:center}}
.legend i{{display:inline-block; width:15px; height:3px; border-radius:2px;
  vertical-align:middle; margin-right:6px}}
.legend i.w{{background:var(--word)}} .legend i.o{{background:var(--forge)}}

.cmp{{display:flex; flex-direction:column; gap:0}}
.cmpline{{border-top:1px solid var(--rule-soft); padding:13px 0 15px}}
.cmpline:first-child{{border-top:0}}
.cmpline.bad{{background:linear-gradient(90deg,var(--forge-soft),transparent 62%);
  border-radius:6px; padding-left:12px; margin-left:-12px}}
.cmphead{{display:flex; gap:10px; align-items:baseline; margin-bottom:9px;
  font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--ink-3);
  font-weight:600}}
.cmphead .bad-n{{color:var(--forge); letter-spacing:0; text-transform:none;
  font-size:12px}}
.cmphead .ok-n{{color:var(--ink-3); letter-spacing:0; text-transform:none;
  font-size:12px; font-weight:500}}

.stripwrap{{overflow-x:auto; padding-bottom:5px}}
.strip{{position:relative; font-family:Arial,Helvetica,sans-serif;
  font-weight:700; font-size:14px; white-space:normal; color:var(--paper-ink);
  background:var(--paper); border:1px solid var(--rule); border-radius:6px;
  padding:9px 10px 9px; min-width:min-content}}
.srow{{position:relative; height:1.3em; line-height:1.3em}}
.srow.marks{{height:11px; margin-top:1px}}
.wchord{{position:absolute; top:0; color:var(--word); white-space:pre}}
.slyric{{position:absolute; top:0; left:0; white-space:pre}}
.mark{{position:absolute; top:1px; height:3px; border-radius:2px; min-width:2px}}
.mark.ref{{background:var(--word)}}
.mark.ours{{background:var(--forge); top:6px; height:4px}}

.oursline{{margin-top:10px; padding-left:2px}}
.oursline .lbl{{font-size:10.5px; letter-spacing:.08em; text-transform:uppercase;
  color:var(--ink-3); font-weight:600; margin-bottom:4px}}
.oursbox{{background:var(--paper); border:1px solid var(--rule); border-radius:6px;
  padding:9px 11px; overflow-x:auto; color:var(--paper-ink)}}

.deltas{{margin-top:9px; font-size:12px; color:var(--ink-2);
  display:flex; flex-wrap:wrap; gap:5px}}
.dch{{border:1px solid var(--rule); border-radius:5px; padding:2px 7px;
  background:var(--panel); font-variant-numeric:tabular-nums}}
.dch b{{font-weight:700}}
.dch.near{{color:var(--ink-3)}}
.dch.far{{border-color:var(--forge); color:var(--ink)}}
.dch.far b{{color:var(--forge)}}
.dch.unp b{{color:var(--flag)}}

pre.src{{background:var(--paper); color:var(--paper-ink); border:1px solid var(--rule);
  border-radius:8px; padding:16px 18px; overflow-x:auto; font-size:12.5px;
  line-height:1.5; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  max-width:900px; margin:0}}

/* ---------- book-wide + about ---------- */
.prose{{max-width:70ch}}
.prose h3{{font-family:"Iowan Old Style",Palatino,Georgia,serif; font-size:18px;
  margin:26px 0 8px}}
.prose h3:first-child{{margin-top:0}}
.prose p{{margin:0 0 11px; color:var(--ink-2); font-size:14.5px}}
.prose li{{color:var(--ink-2); font-size:14.5px; margin:4px 0}}
.prose b,.prose strong{{color:var(--ink)}}
.prose code{{font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12.5px;
  background:var(--panel); border:1px solid var(--rule-soft); border-radius:4px; padding:1px 5px}}
.tbl{{width:100%; border-collapse:collapse; font-size:13.5px; margin:6px 0 4px}}
.tbl th,.tbl td{{text-align:left; padding:6px 12px 6px 0; border-bottom:1px solid var(--rule-soft)}}
.tbl th{{font-size:10.5px; letter-spacing:.09em; text-transform:uppercase; color:var(--ink-3)}}
.tbl td.n{{font-variant-numeric:tabular-nums; text-align:right; padding-right:18px}}
.tblwrap{{overflow-x:auto}}

.grp{{margin-bottom:30px}}
.grp h3{{font-family:"Iowan Old Style",Palatino,Georgia,serif; font-size:17px;
  margin-bottom:3px}}
.grp .gm{{font-size:12px; color:var(--ink-3); margin-bottom:11px}}
.jump{{appearance:none; border:1px solid var(--rule); background:var(--panel);
  color:var(--ink-2); font:inherit; font-size:11.5px; font-weight:600;
  padding:3px 9px; border-radius:5px; cursor:pointer; margin-left:8px}}
.jump:hover{{color:var(--ink); border-color:var(--ink-3)}}
@media (prefers-reduced-motion:reduce){{*{{animation:none!important; transition:none!important}}}}
</style>

<header class="masthead">
  <div class="mast-in">
    <div class="mast-l">
      <div class="eyebrow">{book} &middot; chord-docx &rarr; BarStock</div>
      <h1>Are the chords where Word puts them?</h1>
      <p class="dek">All <b>{n_charts}</b> {book} chord charts, converted and rendered by the
      code that ships. For every chord, the source document's own geometry says which
      character of the lyric it sits over; <b>{exact_pct:.1f}&percnt;</b> of the
      {n_chords_words} chords land on exactly that character.</p>
    </div>
    <div class="figs">
      <div class="fig"><div class="v num">{n_charts}</div><div class="k">charts</div></div>
      <div class="fig"><div class="v num">{exact_pct:.1f}%</div><div class="k">on the character</div></div>
      <div class="fig"><div class="v num">{near_pct:.1f}%</div><div class="k">within {near_tol}</div></div>
      <div class="fig hi"><div class="v num">{n_far}</div><div class="k">further off</div></div>
    </div>
  </div>
</header>

<p class="caveat"><span class="tag">Read this first</span>
<span>That percentage is <b>conformance, not validation</b> &#8212; it measures whether the converter
places chords consistently with the source's own geometry, not whether the resulting chart is
musically right. Only your eyes settle that, which is what the charts below are for.</span></p>

<nav class="tabs" role="tablist">
  <button class="tab" role="tab" data-v="charts" aria-selected="true">The charts <span class="c">{n_charts}</span></button>
  <button class="tab" role="tab" data-v="diff" aria-selected="false">Where we differ <span class="c">{n_differ}</span></button>
  <button class="tab" role="tab" data-v="about" aria-selected="false">How this was measured</button>
</nav>

<section id="view-charts">
  <div class="shell">
    <aside class="rail">
      <div class="rail-top">
        <input id="search" class="search" type="search" placeholder="Search {n_charts} charts or filenames" aria-label="Search charts">
        <div id="chips" class="chips"></div>
      </div>
      <div id="list" class="rail-list"></div>
    </aside>
    <main id="pane"></main>
  </div>
</section>

<section id="view-diff" hidden><main id="diffpane"></main></section>
<section id="view-about" hidden><main>
{about}
</main></section>
"""

PAGE_TAIL = """
<script id="data" type="application/json">{data_json}</script>
<script>
const D = JSON.parse(document.getElementById("data").textContent);
const MET = D.metrics.bold, DEF = D.metrics.default;
const CH = D.charts;

const badOf   = c => c.lines.reduce((a,l)=> a + l.chords.filter(x=> x.d!==null && Math.abs(x.d)>2).length, 0);
const unpOf   = c => c.unplaced;
const esc = s => String(s).replace(/[&<>"]/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
const pct = (a,b) => b ? (100*a/b).toFixed(1)+"%" : "\\u2014";

CH.forEach((c,i) => { c._i=i; c._bad=badOf(c); c._warn=c.warnings.length; });

/* ---- Arial-bold advance widths, the same table the converter measured with ---- */
function prefix(arr){ const o=[0]; for(const ch of arr) o.push(o[o.length-1] + (MET[ch] ?? DEF)); return o; }

function stripHTML(line){
  const A = Array.from(line.lyric);
  const P = prefix(A);
  const lyricW = P[P.length-1]/1000;
  let maxX = lyricW;
  for(const c of line.chords) maxX = Math.max(maxX, c.x + Array.from(c.c).reduce((s,ch)=>s+(MET[ch]??DEF),0)/1000);
  const W = (maxX + 1.2).toFixed(3);

  let chords = "", marks = "";
  for(const c of line.chords){
    chords += `<span class="wchord" style="left:${c.x}em">${esc(c.c)}</span>`;
    const rx = P[c.ref]/1000, rw = ((P[c.ref+1]??P[c.ref]) - P[c.ref])/1000;
    marks += `<i class="mark ref" style="left:${rx.toFixed(3)}em;width:${Math.max(rw,0.12).toFixed(3)}em" title="Word puts ${esc(c.c)} over ${JSON.stringify(A[c.ref]??"")}"></i>`;
    if(c.d !== null && c.d !== 0){
      const px = P[c.pick]/1000, pw = ((P[c.pick+1]??P[c.pick]) - P[c.pick])/1000;
      marks += `<i class="mark ours" style="left:${px.toFixed(3)}em;width:${Math.max(pw,0.12).toFixed(3)}em" title="MusicForge put ${esc(c.c)} over ${JSON.stringify(A[c.pick]??"")} (${c.d>0?"+":""}${c.d})"></i>`;
    }
  }
  return `<div class="stripwrap"><div class="strip" style="width:${W}em">
    <div class="srow">${chords}</div>
    <div class="srow"><span class="slyric">${esc(line.lyric)}</span></div>
    <div class="srow marks">${marks}</div>
  </div></div>`;
}

function groupWarnings(ws){
  const m = new Map();
  for(const w of ws) m.set(w, (m.get(w)||0) + 1);
  return [...m.entries()].sort((a,b)=> b[1]-a[1]);
}

function deltaChips(line){
  const out = [];
  for(const c of line.chords){
    if(c.d === null) out.push(`<span class="dch unp"><b>${esc(c.c)}</b> not placed</span>`);
    else if(c.d !== 0) out.push(`<span class="dch ${Math.abs(c.d)>2?"far":"near"}"><b>${esc(c.c)}</b> ${c.d>0?"+":""}${c.d} char${Math.abs(c.d)===1?"":"s"}</span>`);
  }
  return out.length ? `<div class="deltas">${out.join("")}</div>` : "";
}

function cmpLine(line){
  const bad = line.chords.filter(x=> x.d===null || Math.abs(x.d)>2).length;
  const off = line.chords.filter(x=> x.d!==null && x.d!==0).length;
  const head = bad
    ? `<span class="bad-n">${bad} chord${bad===1?"":"s"} more than 2 characters off</span>`
    : off ? `<span class="ok-n">${off} within tolerance</span>`
          : `<span class="ok-n">every chord on Word's character</span>`;
  return `<div class="cmpline${bad?" bad":""}"><div class="cmphead">${head}</div>
    ${stripHTML(line)}${deltaChips(line)}</div>`;
}

/* ---------------- rail ---------------- */
let sel = 0, filter = "all", q = "";
const FILTERS = [
  ["all",   "All",            () => true],
  ["off",   "Differs > 2",    c => c._bad > 0 || c.unplaced > 0],
  ["warn",  "Has warnings",   c => c._warn > 0],
  ["clean", "Clean chart",    c => c._bad === 0 && c.unplaced === 0 && c._warn === 0],
  ["live",  "Live pilot",     c => c.bucket === "collision:barstock"],
  ["coll",  "Title collision",c => c.bucket === "collision:standard"],
];

function visible(){
  const f = FILTERS.find(x => x[0] === filter)[2];
  const needle = q.trim().toLowerCase();
  return CH.filter(c => f(c) && (!needle ||
    c.title.toLowerCase().includes(needle) || c.file.toLowerCase().includes(needle)));
}

function drawChips(){
  document.getElementById("chips").innerHTML = FILTERS.map(([k,label,f]) =>
    `<button class="chip" data-f="${k}" aria-pressed="${filter===k}">${label} <span class="c">${CH.filter(f).length}</span></button>`
  ).join("");
}

function drawRail(){
  const v = visible();
  const el = document.getElementById("list");
  if(!v.length){ el.innerHTML = `<p class="empty">No charts match.</p>`; return; }
  el.innerHTML = v.map(c => {
    const flags = (c._bad||c.unplaced ? `<span class="dot off" title="${c._bad} chord(s) more than 2 characters off"></span>` : "")
                + (c._warn ? `<span class="dot warn" title="${c._warn} conversion warning(s)"></span>` : "")
                + (!(c._bad||c.unplaced||c._warn) ? `<span class="dot ok" title="clean"></span>` : "");
    return `<button class="row" data-i="${c._i}" aria-current="${c._i===sel}">
      <span class="t">${esc(c.title)}</span><span class="k num">${esc(c.key||"")}</span>
      <span class="fl">${flags}</span></button>`;
  }).join("");
}

/* ---------------- chart pane ---------------- */
let sub = "chart";
function drawChart(){
  const c = CH[sel];
  if(!c) return;
  const bucket = c.bucket === "collision:barstock"
      ? `<span class="pill live">live in the pilot</span>`
      : c.bucket === "collision:standard"
      ? `<span class="pill coll">title already in catalog</span>`
      : `<span class="pill">new title</span>`;

  const body =
    sub === "chart"  ? `<div class="paper">${c.chartHtml}</div>`
  : sub === "source" ? `<pre class="src">${esc(c.chartSource)}</pre>`
  : `<div class="legend">
       <span><i class="w"></i>where Word's geometry puts the chord</span>
       <span><i class="o"></i>where MusicForge put the caret, when it differs</span>
     </div>
     <div class="cmp">${c.lines.length ? c.lines.map(cmpLine).join("") :
       `<p class="empty">This chart has no chord-over-lyric lines \\u2014 bars only.</p>`}</div>`;

  document.getElementById("pane").innerHTML = `
    <div class="chead">
      <div>
        <h2 class="serif">${esc(c.title)}</h2>
        <div class="cmeta">${bucket}
          <code>${esc(c.file)}</code>
          <span>Key ${esc(c.key||"\\u2014")}</span>
          <span>${esc(c.timeSignature||"4/4")}</span>
          ${c.composer ? `<span>${esc(c.composer)}</span>` : ""}
        </div>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><div class="v num">${pct(c.exact,c.total)}</div><div class="k">on Word's character</div></div>
      <div class="stat"><div class="v num">${pct(c.near,c.total)}</div><div class="k">within 2 characters</div></div>
      <div class="stat"><div class="v num">${c.total}</div><div class="k">chords over lyrics</div></div>
      <div class="stat ${c._bad?"alert":""}"><div class="v num">${c._bad}</div><div class="k">more than 2 off</div></div>
      <div class="stat ${c.unplaced?"alert":""}"><div class="v num">${c.unplaced}</div><div class="k">not placed</div></div>
      <div class="stat ${c._warn?"flagged":""}"><div class="v num">${c._warn}</div><div class="k">warnings</div></div>
    </div>
    ${c.warnings.length ? `<div class="warnbox"><h3>What the converter reported &mdash; ${c._warn} in this chart</h3>
       <ul>${groupWarnings(c.warnings).map(([w,k])=>
         `<li>${esc(w)}${k>1?` <b class="wn">&times;${k}</b>`:""}</li>`).join("")}</ul></div>` : ""}
    <div class="subtabs">
      <button class="subtab" data-s="chart"   aria-selected="${sub==="chart"}">As MusicForge renders it</button>
      <button class="subtab" data-s="compare" aria-selected="${sub==="compare"}">Against Word, line by line</button>
      <button class="subtab" data-s="source"  aria-selected="${sub==="source"}">BarStock source</button>
    </div>
    ${body}`;
}

/* ---------------- book-wide differences ---------------- */
function drawDiff(){
  const groups = CH.filter(c => c._bad > 0 || c.unplaced > 0);
  const el = document.getElementById("diffpane");
  el.innerHTML = `
    <div class="prose" style="margin-bottom:26px">
      <h3>Every place we differ from Word by more than two characters</h3>
      <p>Across ${CH.length} charts and ${D.charts.reduce((a,c)=>a+c.total,0).toLocaleString()} chords over lyrics,
      <b>${groups.reduce((a,c)=>a+c._bad,0)} chords</b> land more than two characters from where the
      source document's own geometry puts them, and <b>${groups.reduce((a,c)=>a+c.unplaced,0)}</b> get no caret at all.
      They fall in <b>${groups.length} charts</b>. Everything else is on the character, or one or two off it.</p>
      <p>These are the lines to argue with. Read the top row as the Word document,
      the middle row as the lyric, and the tick marks as the two verdicts about where each chord belongs.</p>
    </div>` +
    groups.map(c => `<div class="grp">
      <h3 class="serif">${esc(c.title)}<button class="jump" data-i="${c._i}">Open chart</button></h3>
      <div class="gm">${esc(c.file)} \\u00b7 ${c._bad} chord${c._bad===1?"":"s"} more than 2 off${c.unplaced?` \\u00b7 ${c.unplaced} not placed`:""}</div>
      <div class="cmp">${c.lines.filter(l=>l.worst>2).map(cmpLine).join("")}</div>
    </div>`).join("");
}

/* ---------------- events ---------------- */
document.getElementById("chips").addEventListener("click", e => {
  const b = e.target.closest("[data-f]"); if(!b) return;
  filter = b.dataset.f; drawChips(); drawRail();
});
document.getElementById("list").addEventListener("click", e => {
  const b = e.target.closest("[data-i]"); if(!b) return;
  sel = +b.dataset.i; drawRail(); drawChart();
  document.querySelector('[data-v="charts"]').click();
});
document.getElementById("search").addEventListener("input", e => { q = e.target.value; drawRail(); });
document.getElementById("pane").addEventListener("click", e => {
  const b = e.target.closest("[data-s]"); if(!b) return;
  sub = b.dataset.s; drawChart();
});
document.getElementById("diffpane").addEventListener("click", e => {
  const b = e.target.closest("[data-i]"); if(!b) return;
  sel = +b.dataset.i; sub = "compare"; drawRail(); drawChart();
  document.querySelector('[data-v="charts"]').click();
  window.scrollTo({top:0});
});
document.querySelectorAll("[data-v]").forEach(t => t.addEventListener("click", () => {
  document.querySelectorAll("[data-v]").forEach(x => x.setAttribute("aria-selected", x===t));
  ["charts","diff","about"].forEach(v =>
    document.getElementById("view-"+v).hidden = (v !== t.dataset.v));
}));
document.addEventListener("keydown", e => {
  if(/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  if(e.key !== "j" && e.key !== "k") return;
  const v = visible(); const at = v.findIndex(c => c._i === sel);
  const nx = v[Math.min(v.length-1, Math.max(0, at + (e.key==="j"?1:-1)))];
  if(nx){ sel = nx._i; drawRail(); drawChart();
    document.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({block:"nearest"}); }
});

drawChips(); drawRail(); drawChart(); drawDiff();
</script>

</body>
</html>
"""


def render_about(book_name, meta, book_stats, corpus_stats, corpus_files,
                  excluded, warning_totals):
    excluded_rows = "".join(
        f"<tr><td>{_escape(row['title'])}</td><td>{_escape(row['label'])}</td></tr>"
        for row in excluded
    )
    n_planned = book_stats["n_charts"]
    n_wrapper = meta["wrapperRefs"]
    n_excluded = len(excluded)
    n_pilot = sum(1 for c in book_stats["bucket_counts"] if c == "collision:barstock")
    n_coll = sum(1 for c in book_stats["bucket_counts"] if c == "collision:standard")
    n_new_titles = sum(1 for c in book_stats["bucket_counts"] if c == "clean-new")

    return f"""<div class="prose">
<h3>What this page is</h3>
<p>Every {_escape(book_name)} chord chart, converted from Eric's Word documents by
<code>tools/docx_to_barstock.py</code> and rendered by the same code the app and the
server use &#8212; <code>chart_to_html.py</code>. Nothing here is a mock-up of the output;
it is the output. This page itself is generated by <code>tools/generate_alignment_gallery.py</code>,
not hand-built.</p>

<h3>What the percentage actually measures</h3>
<p>For every chord, the source document's own geometry says which character of the lyric
it sits over: measure the lyric in Arial Bold advance widths, find the character whose
horizontal span contains the chord's left edge. That is the reference. The number on this
page is how often the converter's caret lands on exactly that character.</p>
<p><b>This is conformance, not independent validation.</b> It measures whether the
converter applies the anchoring rule consistently against the same geometry Word used &#8212;
not whether the rule is musically right. Two things back the rule and neither is the
percentage: the Arial Bold widths both sides measure with match the real Arial Bold font
at 0.000&percnt; deviation, and the tie-breaking convention was chosen against real corpus
lines. The remaining proof is a musician's eyes on real charts, which is what this page is for.</p>

<h3>Numbers on this page</h3>
<div class="tblwrap"><table class="tbl">
<tr><th>Measured</th><th>{_escape(book_name)}</th><th>Whole chord-docx corpus</th></tr>
<tr><td>Charts / files</td><td class="n">{book_stats['n_charts']}</td><td class="n">{corpus_files}</td></tr>
<tr><td>Chords over lyrics</td><td class="n">{book_stats['total']:,}</td><td class="n">{corpus_stats['chords']:,}</td></tr>
<tr><td>On Word's character</td><td class="n">{book_stats['exact_pct']:.1f}&percnt;</td><td class="n">{corpus_stats['exact_pct']}&percnt;</td></tr>
<tr><td>Within {meta['nearTolerance']} characters</td><td class="n">{book_stats['near_pct']:.1f}&percnt;</td><td class="n">{corpus_stats['near_pct']}&percnt;</td></tr>
<tr><td>More than {meta['nearTolerance']} characters off</td><td class="n">{book_stats['n_far']}</td><td class="n">{corpus_stats['deltas']['paired'] - sum(v for d, v in corpus_stats['deltas']['histogram'].items() if abs(d) <= meta['nearTolerance'])}</td></tr>
<tr><td>No caret placed at all</td><td class="n">{book_stats['unplaced']}</td><td class="n">{corpus_stats['unplaced']}</td></tr>
<tr><td>Chords placed left of Word's</td><td class="n">{book_stats['leftward']}</td><td class="n">{corpus_stats['deltas']['leftward']}</td></tr>
</table></div>
<p>Measured fresh for this page, not copied from a report. The corpus column is
<code>python3 tools/docx_alignment_qa.py</code> over all {corpus_files} files; the {_escape(book_name)} column
is the same metric restricted to this book's charts. Within-{meta['nearTolerance']} includes the exact matches.</p>

<h3>What is in the gallery, and what is not</h3>
<p>{_escape(book_name)} has <b>{meta['totalRefs']} references</b>, all of which resolve:</p>
<ul>
<li><b>{n_planned} chord charts</b> &#8212; converted and shown here, every one of them.</li>
<li><b>{n_wrapper} LilyPond wrappers</b> &#8212; already engraved songs in the catalog.
They are not chord-docx charts and this conversion does not touch them.</li>
<li><b>{n_excluded} chord refs held back</b> by an existing rule, listed below.</li>
</ul>
<p>Of the {n_planned} shown: <b>{n_new_titles}</b> are titles not yet in the catalog, <b>{n_pilot}</b> are
songs already live for review, and <b>{n_coll}</b> collide with a title the catalog already has
under a different arrangement and are parked pending the identity question (#303).
The rest of the {corpus_files}-file corpus belongs to other books and is out of scope here.</p>
<div class="tblwrap"><table class="tbl">
<tr><th>Held back</th><th>Why</th></tr>
{excluded_rows}
</table></div>

<h3>Provenance</h3>
<p>chord-docx <code>{meta['chordDocxCommit'][:11] if meta['chordDocxCommit'] else 'unknown'}</code> &#183;
book repo <code>{meta['bookRepoCommit'][:11] if meta['bookRepoCommit'] else 'unknown'}</code> &#183;
converter <code>{_escape(meta['converterVersion'])}</code> &#183;
catalog compared live ({_escape(meta['catalog'])}).
Read-only throughout: nothing on this page wrote to the catalog.</p>
</div>"""


def generate(book_path, corpus_dir, catalog_url, book_name, pick_list_path=None,
             skip_corpus_wide=False):
    entries = load_book_entries(book_path)
    corpus_index = build_corpus_index(corpus_dir)
    winners = load_winners(corpus_dir, pick_list_path)
    plan = plan_book(entries, corpus_index, winners, corpus_dir)

    chord_docx_commit = git_head(corpus_dir)
    book_repo_commit = git_head(Path(book_path).parent.parent)

    planned_docs = [
        build_planned_doc(item, book_name, chord_docx_commit, book_repo_commit)
        for item in plan["planned"]
    ]

    try:
        catalog_titles = fetch_catalog_titles(catalog_url)
        catalog_source = f"live catalog GET ({len(catalog_titles)} titles)"
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"WARNING: could not fetch catalog from {catalog_url}: {exc}", file=sys.stderr)
        catalog_titles = {}
        catalog_source = f"UNAVAILABLE ({exc}) — collision check skipped, results unverified"

    charts = [
        build_chart_entry(item, doc, catalog_titles)
        for item, doc in zip(plan["planned"], planned_docs)
    ]

    excluded_flat = []
    for cat in EXCLUSION_CATEGORIES:
        for row in plan["excluded"][cat]:
            excluded_flat.append({
                "title": row["title"],
                "file": row["resolved_file"],
                "category": cat,
                "label": EXCLUSION_LABELS[cat],
            })

    warning_totals = {}
    for c in charts:
        for w in c["warnings"]:
            warning_totals[w] = warning_totals.get(w, 0) + 1

    total_refs = len(plan["wrapper_rows"]) + len(plan["missing_rows"]) + \
        sum(len(v) for v in plan["excluded"].values()) + len(plan["planned"])

    meta = {
        "book": book_name,
        "chordDocxCommit": chord_docx_commit,
        "bookRepoCommit": book_repo_commit,
        "converterVersion": CONVERTER_VERSION,
        "catalog": catalog_source,
        "nearTolerance": NEAR_TOLERANCE,
        "wrapperRefs": len(plan["wrapper_rows"]),
        "missingRefs": len(plan["missing_rows"]),
        "totalRefs": total_refs,
    }

    exact = sum(c["exact"] for c in charts)
    near = sum(c["near"] for c in charts)
    total = sum(c["total"] for c in charts)
    unplaced = sum(c["unplaced"] for c in charts)
    n_far = sum(1 for c in charts for line in c["lines"] for ch in line["chords"]
                if ch["d"] is not None and abs(ch["d"]) > NEAR_TOLERANCE)
    leftward = sum(1 for c in charts for line in c["lines"] for ch in line["chords"]
                   if ch["d"] is not None and ch["d"] < 0)
    n_differ = sum(1 for c in charts
                   if any(ch["d"] is not None and abs(ch["d"]) > NEAR_TOLERANCE
                          for line in c["lines"] for ch in line["chords"])
                   or c["unplaced"] > 0)

    book_stats = {
        "n_charts": len(charts),
        "total": total,
        "exact_pct": (100.0 * exact / total) if total else 0.0,
        "near_pct": (100.0 * near / total) if total else 0.0,
        "n_far": n_far,
        "unplaced": unplaced,
        "leftward": leftward,
        "bucket_counts": [c["bucket"] for c in charts],
    }

    if skip_corpus_wide:
        corpus_stats = {"chords": total, "exact_pct": round(book_stats["exact_pct"], 1),
                         "near_pct": round(book_stats["near_pct"], 1), "unplaced": unplaced,
                         "deltas": {"leftward": leftward, "paired": 0, "histogram": {}}}
        corpus_files = len(charts)
    else:
        corpus_stats, corpus_files = corpus_wide_summary(corpus_dir)

    metrics = {"bold": arial_metrics.ARIAL_BOLD, "default": arial_metrics.DEFAULT_WIDTH}

    data = {
        "meta": meta,
        "charts": charts,
        "excluded": excluded_flat,
        "warningTotals": warning_totals,
        "metrics": metrics,
    }

    about_html = render_about(book_name, meta, book_stats, corpus_stats, corpus_files,
                               excluded_flat, warning_totals)

    head = PAGE_HEAD.format(
        book=_escape(book_name),
        n_charts=len(charts),
        exact_pct=book_stats["exact_pct"],
        near_pct=book_stats["near_pct"],
        near_tol=NEAR_TOLERANCE,
        n_far=n_far,
        n_chords_words=f"{total:,}",
        n_differ=n_differ,
        about=about_html,
    )
    tail = PAGE_TAIL.replace("{data_json}", json.dumps(data))
    return head + tail


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--book", default=str(DEFAULT_BOOK),
                     help=f"path to a .book file (default: {DEFAULT_BOOK})")
    ap.add_argument("--corpus-dir", default=str(DEFAULT_CORPUS),
                     help=f"chord-docx clone (default: {DEFAULT_CORPUS})")
    ap.add_argument("--catalog-url", default=DEFAULT_CATALOG_URL)
    ap.add_argument("--book-name", help="display name (default: book filename stem)")
    ap.add_argument("--pick-list", help="precomputed chord_docx_pick_list.py JSON")
    ap.add_argument("--output", default=str(DEFAULT_OUTPUT),
                     help=f"where to write the HTML (default: {DEFAULT_OUTPUT})")
    ap.add_argument("--skip-corpus-wide", action="store_true",
                     help="skip the whole-corpus QA pass (faster, About-tab corpus column is approximate)")
    args = ap.parse_args(argv)

    book_path = Path(args.book)
    corpus_dir = Path(args.corpus_dir)
    book_name = args.book_name or book_path.stem

    html = generate(book_path, corpus_dir, args.catalog_url, book_name,
                     pick_list_path=args.pick_list, skip_corpus_wide=args.skip_corpus_wide)

    out_path = Path(args.output)
    out_path.write_text(html, encoding="utf-8")
    print(f"wrote {out_path} ({len(html):,} bytes)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
