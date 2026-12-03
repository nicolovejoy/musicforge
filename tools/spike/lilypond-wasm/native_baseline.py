#!/usr/bin/env python3
"""Native LilyPond (Cairo backend) run of the 25 spike renders.

Writes out/native/ and baseline.json next to this file. Reads the repo; writes
nothing inside it except baseline.json in this directory.
"""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DATA = Path(os.environ.get('MF_LILYPOND_DATA', '/Users/nico/src/musicforge/lilypond-data'))
CORE = DATA / 'Core'
PAGE_START_INCLUDE = REPO / 'lilypond' / 'page-start-clef-key.ily'
LILYPOND = '/opt/homebrew/bin/lilypond'
OUT = HERE / 'out' / 'native'
STRING_PARAMS = {'alternateChords', 'lyricsLanguage', 'singerGender'}

sys.path.insert(0, str(REPO))
import page_start_passes as psp  # noqa: E402


def wrapper_content(chart):
    key, clef = chart['key'], chart['clef']
    bass_key = key.rstrip(',')
    what_key = f'{key},' if clef.split('_')[0].split('^')[0] == 'bass' else key
    param_lines = ''
    for name, value in sorted(chart['params'].items()):
        if name in STRING_PARAMS:
            param_lines += f'{name} = "{value}"\n'
        else:
            param_lines += f'{name} = {"##t" if value else "##f"}\n'
    include = str(CORE / chart['core']).replace('\\', '\\\\').replace('"', '\\"')
    return (
        '%% -*- Mode: LilyPond -*-\n\n\\version "2.24.0"\n\n\\include "english.ly"\n\n'
        f'subtitle = ""\nwhatKey = {what_key}\nbassKey = {bass_key}\nwhatClef = "{clef}"\n{param_lines}\n'
        f'\\include "{include}"\n'
    )


def run_pass(chart_id, wrapper, pass_number, locations):
    base = OUT / f'{chart_id}.pass{pass_number}'
    pdf = OUT / f'{chart_id}.pass{pass_number}.pdf'
    sidecar = OUT / f'{chart_id}.pass{pass_number}.pagestarts'
    settings = OUT / f'{chart_id}.pass{pass_number}.pagestart-settings.ly'
    for path in (pdf, sidecar):
        path.unlink(missing_ok=True)
    settings.write_text(psp.render_settings(str(sidecar), locations, str(PAGE_START_INCLUDE)))
    cmd = [LILYPOND, '-dbackend=cairo', '-dno-point-and-click',
           f'-dinclude-settings={settings}', '-o', str(base), str(wrapper)]
    started = time.perf_counter()
    result = subprocess.run(cmd, cwd=str(OUT), capture_output=True, text=True, timeout=300)
    ms = round((time.perf_counter() - started) * 1000)
    (OUT / f'{chart_id}.pass{pass_number}.log').write_text(result.stderr)
    info = dict(passNumber=pass_number, exitCode=result.returncode,
                locationsIn=[list(loc) for loc in locations],
                pdfBytes=pdf.stat().st_size if pdf.exists() else 0, ms=ms)
    starts = None
    if sidecar.exists():
        try:
            starts = psp.parse_page_starts(sidecar.read_text())
            info['sidecarPages'] = starts.pages
            info['sidecarStarts'] = [list(s) for s in starts.starts]
        except ValueError as error:
            info['sidecarProblem'] = str(error)
    else:
        info['sidecarProblem'] = 'missing'
    return info, starts, pdf


def render(chart):
    wrapper = OUT / 'wrappers' / f"{chart['id']}.ly"
    wrapper.write_text(wrapper_content(chart))
    passes, pdfs = [], {}
    locations, pass_number, pruning = (), 1, False
    while True:
        info, starts, pdf = run_pass(chart['id'], wrapper, pass_number, locations)
        passes.append(info)
        pdfs[pass_number] = pdf
        if info['exitCode'] != 0 or starts is None:
            final, shipped = 'fell-back', 1
            break
        action = psp.next_action(pass_number, locations, starts, pruning=pruning)
        if action.kind in (psp.RECOMPILE, psp.PRUNE):
            pruning = action.kind == psp.PRUNE
            locations = action.locations
            pass_number += 1
            continue
        final = action.kind
        shipped = pass_number - 1 if action.kind == psp.REVERT else pass_number
        break
    if pdfs[shipped].exists():
        shutil.copyfile(pdfs[shipped], OUT / f"{chart['id']}.pdf")
    return dict(id=chart['id'], passes=passes, finalAction=final, shippedPass=shipped)


def main():
    assert PAGE_START_INCLUDE.is_file(), PAGE_START_INCLUDE
    (OUT / 'wrappers').mkdir(parents=True, exist_ok=True)
    charts = json.loads((HERE / 'charts.json').read_text())
    rows = []
    for chart in charts:
        assert (CORE / chart['core']).is_file(), chart['core']
        row = render(chart)
        rows.append(row)
        print(f"{row['id']:26s} passes={len(row['passes'])} final={row['finalAction']} "
              f"shipped={row['shippedPass']} ms={[p['ms'] for p in row['passes']]}", flush=True)
    (HERE / 'baseline.json').write_text(json.dumps(rows, indent=1) + '\n')
    bad = [r['id'] for r in rows if r['finalAction'] == 'fell-back']
    print(f'{len(rows)} renders; fell back: {bad}')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
