#!/usr/bin/env python3
"""Gate 1: compare the wasm run (out/wasm) with the native Cairo run (out/native)."""
import json
import sys
from pathlib import Path

import fitz

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
NATIVE = HERE / 'out' / 'native'
WASM = HERE / 'out' / 'wasm'
MAX_PIXEL_FRACTION = 0.0011


def fonts_of(doc):
    names = set()
    for page_number in range(doc.page_count):
        for font in doc.get_page_fonts(page_number):
            base = font[3]
            names.add(base.split('+', 1)[1] if '+' in base else base)
    return sorted(names)


def pass_view(passes):
    return [(p.get('locationsIn'), p.get('sidecarPages'), p.get('sidecarStarts')) for p in passes]


def compare(native_row, wasm_row):
    out = dict(id=native_row['id'], problems=[])
    problems = out['problems']
    if wasm_row is None:
        problems.append('no wasm result')
        return out
    out['passes'] = (len(native_row['passes']), len(wasm_row['passes']))
    out['final'] = (native_row['finalAction'], wasm_row['finalAction'])
    out['ms_wasm'] = [p.get('ms') for p in wasm_row['passes']]
    if pass_view(native_row['passes']) != pass_view(wasm_row['passes']):
        problems.append('passes differ (locations, pages or starts)')
    if native_row['finalAction'] != wasm_row['finalAction']:
        problems.append('final action differs')
    if native_row['shippedPass'] != wasm_row['shippedPass']:
        problems.append('shipped pass differs')

    native_pdf, wasm_pdf = NATIVE / f"{out['id']}.pdf", WASM / f"{out['id']}.pdf"
    if not native_pdf.exists() or not wasm_pdf.exists():
        problems.append('missing pdf')
        return out
    out['bytes'] = (native_pdf.stat().st_size, wasm_pdf.stat().st_size)
    with fitz.open(str(native_pdf)) as a, fitz.open(str(wasm_pdf)) as b:
        out['pages'] = (a.page_count, b.page_count)
        if a.page_count != b.page_count:
            problems.append('page count differs')
            return out
        fonts_a, fonts_b = fonts_of(a), fonts_of(b)
        out['fonts'] = len(fonts_a)
        if fonts_a != fonts_b:
            out['fonts_native'], out['fonts_wasm'] = fonts_a, fonts_b
            problems.append('embedded fonts differ')
        worst = 0.0
        for index in range(a.page_count):
            size_a = tuple(round(v, 2) for v in a[index].rect.br)
            size_b = tuple(round(v, 2) for v in b[index].rect.br)
            if size_a != size_b:
                problems.append(f'page {index + 1} size differs: {size_a} vs {size_b}')
                continue
            pix_a = a[index].get_pixmap(dpi=100, colorspace=fitz.csGRAY, alpha=False)
            pix_b = b[index].get_pixmap(dpi=100, colorspace=fitz.csGRAY, alpha=False)
            if (pix_a.width, pix_a.height) != (pix_b.width, pix_b.height):
                problems.append(f'page {index + 1} raster size differs')
                continue
            differing = sum(1 for x, y in zip(pix_a.samples, pix_b.samples) if abs(x - y) > 128)
            fraction = differing / (pix_a.width * pix_a.height)
            worst = max(worst, fraction)
            if fraction > MAX_PIXEL_FRACTION:
                problems.append(f'page {index + 1} differs in {fraction:.4%} of pixels')
        out['worst_pixel_fraction'] = worst
    return out


def main():
    baseline = json.loads((HERE / 'baseline.json').read_text())
    wasm = {row['id']: row for row in json.loads((WASM / 'results.json').read_text())}
    rows = [compare(row, wasm.get(row['id'])) for row in baseline]
    for row in rows:
        status = 'PASS' if not row['problems'] else 'FAIL'
        print(f"{status} {row['id']:26s} passes={row.get('passes')} final={row.get('final')} "
              f"pages={row.get('pages')} bytes={row.get('bytes')} fonts={row.get('fonts')} "
              f"worst={row.get('worst_pixel_fraction', 0):.4%} ms={row.get('ms_wasm')}")
        for problem in row['problems']:
            print(f'     - {problem}')
    (HERE / 'out' / 'compare.json').write_text(json.dumps(rows, indent=1) + '\n')
    failed = [row['id'] for row in rows if row['problems']]
    print(f'{len(rows) - len(failed)} of {len(rows)} pass; failed: {failed}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
