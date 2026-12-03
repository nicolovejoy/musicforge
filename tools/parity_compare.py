#!/usr/bin/env python3
"""Compare the browser engraver's PDFs with the server's (render on device, #834, Task 1.6).

    python3 tools/parity_compare.py --oracle DIR --ours DIR [--cases FILE]
        [--threshold frontend/scripts/lilypond-engine/parity-threshold.json] [--report FILE]

DIR holds `<file_base>.pdf` + `<file_base>.json` pairs: --oracle from tools/parity_oracle.py
(the server: S3 cache or app.py's own compile), --ours from
frontend/scripts/lilypond-engine/parity.mjs (the browser). The case key is app.py's file_base.

Per case, a failure class each:
  pages           page counts differ
  pageStarts      the page-start outcome differs (oracle marker `v1:<outcome>` vs ours), or the
                  page-start locations differ when both sides recorded them
  crop            a crop edge more than 1 pt apart (or one side has no crop), unless the server's
                  own crop_detector.detect_bounds run on OUR PDF gives the oracle's crop within
                  1 pt: then the engraving agrees and only the browser's rasteriser (pdf.js) differs,
                  and the row passes with cropRule "rasteriser"; or, when no edge is more than
                  4 pt off (two 36 dpi raster pixels) and page 1's 72 dpi ink bounding box is
                  identical on both sides, it passes with cropRule "edge-pixel" (Cairo and
                  Ghostscript shade edge pixels differently); else "edges" (within 1 pt) or "fail"
  size            PDF bytes more than 2% apart (the hosting spec's floor), enforced only against a
                  Cairo oracle (`backend: "cairo"`); against a Ghostscript oracle (S3 objects and
                  app.py compiles) the ratio is informational: printed and reported, never failed
  raster          some page's differing-pixel fraction at 72 dpi (gray, |a-b| > 128, over the
                  common area) is above `rasterFraction` from the threshold file (0.0011 default)
  wrapper         the generated wrapper text differs (when both sides recorded it)
  browser-failed  the browser engrave threw (ours has `error`, no PDF) while the oracle has a PDF
  not-engraved    the oracle has a PDF and ours has no result at all
A case with no oracle PDF is `no-oracle`: listed and skipped, never failed.
A failing case whose id is in the threshold file's `knownEngineFailures` is `known` (an engine
bug already filed) only when every class it fails on is in that entry's `classes` list (e.g.
`["browser-failed"]`): reported, not counted toward the exit code. A listed case failing on any
other class (or an entry with no `classes`) stays `fail`. A listed id that passes is reported as
`known: now passes`, so the list gets pruned.

Prints the non-passing rows and a summary, writes the report (default <ours>/parity-report.json)
and exits 1 on any failure, 2 when nothing was compared (every case no-oracle, or no cases), so an
empty or misdirected oracle never reads as a pass. Grows from tools/spike/lilypond-wasm/compare.py.
"""
import argparse
import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path

import fitz

REPO = Path(__file__).resolve().parent.parent
DEFAULT_THRESHOLD_FILE = REPO / 'frontend' / 'scripts' / 'lilypond-engine' / 'parity-threshold.json'
DEFAULT_RASTER_FRACTION = 0.0011
CROP_TOLERANCE_PT = 1.0
SIZE_TOLERANCE = 0.02
EDGE_PIXEL_PT = 4.0
INK_THRESHOLD = 250
RASTER_DPI = 72
PIXEL_DELTA = 128
CROP_EDGES = ('top', 'bottom', 'left', 'right')
GHOSTSCRIPT_ORACLES = ('s3', 'compile')


def oracle_backend(meta):
    """'ghostscript' | 'cairo' for an oracle sidecar. S3 objects and app.py compiles are
    Ghostscript; a sidecar that names neither a backend nor such an oracle is held to the size rule."""
    if meta.get('backend') in ('ghostscript', 'cairo'):
        return meta['backend']
    return 'ghostscript' if meta.get('oracle') in GHOSTSCRIPT_ORACLES else 'cairo'


def ink_box(pdf_path):
    """Page 1's ink bounding box at 72 dpi (gray, < INK_THRESHOLD) as (x0, y0, x1, y1), or None."""
    with fitz.open(str(pdf_path)) as doc:
        if not doc.page_count:
            return None
        pix = doc[0].get_pixmap(dpi=RASTER_DPI, colorspace=fitz.csGRAY, alpha=False)
    samples, width, stride = pix.samples, pix.width, pix.stride
    x0, y0, x1, y1 = width, None, -1, None
    for y in range(pix.height):
        row = samples[y * stride:y * stride + width]
        if min(row) >= INK_THRESHOLD:
            continue
        if y0 is None:
            y0 = y
        y1 = y
        dark = [x for x, v in enumerate(row) if v < INK_THRESHOLD]
        x0, x1 = min(x0, dark[0]), max(x1, dark[-1])
    return None if y0 is None else (x0, y0, x1, y1)


def server_crop_of(pdf_path):
    """app.py's crop rule (crop_detector.detect_bounds) applied to a PDF, as a dict or None."""
    if str(REPO) not in sys.path:
        sys.path.insert(0, str(REPO))
    from crop_detector import detect_bounds
    bounds = detect_bounds(str(pdf_path))
    return bounds.to_dict() if bounds else None


def _read_json(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def _marker_outcome(marker):
    """'v1:converged-transient' -> 'converged'; None or '' -> None."""
    if not marker or not isinstance(marker, str):
        return None
    token = marker.partition(':')[2] or marker
    return token[:-len('-transient')] if token.endswith('-transient') else token


def page_difference(page_a, page_b):
    """Fraction of differing pixels over the two rasters' common area (gray, 72 dpi)."""
    pix_a = page_a.get_pixmap(dpi=RASTER_DPI, colorspace=fitz.csGRAY, alpha=False)
    pix_b = page_b.get_pixmap(dpi=RASTER_DPI, colorspace=fitz.csGRAY, alpha=False)
    if (pix_a.width, pix_a.height) == (pix_b.width, pix_b.height) and pix_a.samples == pix_b.samples:
        return 0.0
    width, height = min(pix_a.width, pix_b.width), min(pix_a.height, pix_b.height)
    sa, sb = pix_a.samples, pix_b.samples
    stride_a, stride_b = pix_a.stride, pix_b.stride
    differing = 0
    for y in range(height):
        row_a = sa[y * stride_a:y * stride_a + width]
        row_b = sb[y * stride_b:y * stride_b + width]
        if row_a != row_b:
            differing += sum(1 for x, z in zip(row_a, row_b) if abs(x - z) > PIXEL_DELTA)
    return differing / (width * height)


def compare_crop(oracle_crop, ours_crop):
    """(ok, max edge difference or None, quantum hit) for two crop dicts."""
    if not oracle_crop and not ours_crop:
        return True, None, False
    if not oracle_crop or not ours_crop:
        return False, None, False
    diffs = [abs(float(oracle_crop[e]) - float(ours_crop[e])) for e in CROP_EDGES]
    worst = max(diffs)
    # The server's trims are quantized to 2 pt (36 dpi raster x 2): one raster pixel apart.
    quantum = any(abs(d - 2.0) < 1e-6 for d in diffs)
    return worst <= CROP_TOLERANCE_PT + 1e-9, worst, quantum


def compare_case(file_base, oracle_dir, ours_dir, raster_fraction=DEFAULT_RASTER_FRACTION):
    """One case's row: status pass | fail | no-oracle, and the failure classes."""
    oracle_dir, ours_dir = Path(oracle_dir), Path(ours_dir)
    oracle_pdf, ours_pdf = oracle_dir / f'{file_base}.pdf', ours_dir / f'{file_base}.pdf'
    oracle_meta = _read_json(oracle_dir / f'{file_base}.json') or {}
    ours_meta = _read_json(ours_dir / f'{file_base}.json')
    row = {'id': file_base, 'status': 'pass', 'failures': [], 'worstRaster': None}
    failures = row['failures']

    if not oracle_pdf.exists():
        row['status'] = 'no-oracle'
        return row
    if ours_meta is None and not ours_pdf.exists():
        row['status'] = 'fail'
        failures.append('not-engraved')
        return row
    ours_meta = ours_meta or {}
    if ours_meta.get('error') or not ours_pdf.exists():
        error = ours_meta.get('error') or {}
        row.update(status='fail', errorKind=error.get('kind'), errorMessage=str(error.get('message', ''))[:300])
        failures.append('browser-failed')
        return row

    if oracle_meta.get('wrapper') is not None and ours_meta.get('wrapper') is not None \
            and oracle_meta['wrapper'] != ours_meta['wrapper']:
        failures.append('wrapper')

    oracle_outcome = _marker_outcome(oracle_meta.get('pageStarts'))
    ours_outcome = ours_meta.get('outcome')
    row['outcome'] = (oracle_outcome, ours_outcome)
    page_starts_differ = oracle_outcome is not None and ours_outcome is not None and oracle_outcome != ours_outcome
    oracle_locations, ours_locations = oracle_meta.get('locations'), ours_meta.get('pageStarts')
    if isinstance(oracle_locations, list) and isinstance(ours_locations, list):
        if [list(x) for x in oracle_locations] != [list(x) for x in ours_locations]:
            page_starts_differ = True
    if page_starts_differ:
        failures.append('pageStarts')

    ok, worst_crop, quantum = compare_crop(oracle_meta.get('crop'), ours_meta.get('crop'))
    row['crop'] = (oracle_meta.get('crop'), ours_meta.get('crop'))
    row['cropDiff'] = worst_crop
    row['cropQuantum'] = quantum
    row['cropRule'] = 'edges' if ok else 'fail'
    if not ok:
        server_crop = server_crop_of(ours_pdf)
        row['serverCropOfOurs'] = server_crop
        if compare_crop(oracle_meta.get('crop'), server_crop)[0]:
            row['cropRule'] = 'rasteriser'
        elif worst_crop is not None and worst_crop <= EDGE_PIXEL_PT + 1e-9 \
                and ink_box(oracle_pdf) == ink_box(ours_pdf):
            row['cropRule'] = 'edge-pixel'
        else:
            failures.append('crop')

    bytes_a, bytes_b = oracle_pdf.stat().st_size, ours_pdf.stat().st_size
    row['bytes'] = (bytes_a, bytes_b)
    row['sizeRatio'] = round(bytes_b / bytes_a, 4) if bytes_a else None
    row['oracleBackend'] = oracle_backend(oracle_meta)
    size_off = not bytes_a or abs(bytes_b / bytes_a - 1) > SIZE_TOLERANCE
    row['sizeOff'] = size_off
    if size_off and row['oracleBackend'] == 'cairo':
        failures.append('size')

    with fitz.open(str(oracle_pdf)) as a, fitz.open(str(ours_pdf)) as b:
        row['pages'] = (a.page_count, b.page_count)
        if a.page_count != b.page_count:
            failures.append('pages')
        worst = 0.0
        for index in range(min(a.page_count, b.page_count)):
            worst = max(worst, page_difference(a[index], b[index]))
        row['worstRaster'] = worst
        if worst > raster_fraction:
            failures.append('raster')

    if failures:
        row['status'] = 'fail'
    return row


def case_ids(oracle_dir, ours_dir, cases_file=None):
    """The file_bases to compare: the cases file's, else every PDF or sidecar on either side."""
    if cases_file:
        data = json.loads(Path(cases_file).read_text())
        cases = data['cases'] if isinstance(data, dict) else data
        return [case['file_base'] for case in cases]
    names = set()
    for directory in (Path(oracle_dir), Path(ours_dir)):
        if directory.is_dir():
            for path in directory.iterdir():
                if path.suffix in ('.pdf', '.json') and not path.name.startswith(('parity-', 'oracle-')):
                    names.add(path.stem)
    return sorted(names)


def load_threshold(path):
    """(rasterFraction, {known id: entry}) from the threshold file, with defaults."""
    data = (_read_json(Path(path)) if path else None) or {}
    fraction = data.get('rasterFraction')
    fraction = float(fraction) if isinstance(fraction, (int, float)) else DEFAULT_RASTER_FRACTION
    known = {entry['id']: entry for entry in data.get('knownEngineFailures') or [] if entry.get('id')}
    return fraction, known


def apply_known(rows, known):
    """Mark failing rows listed as known engine failures (only when every failing class is one
    the entry lists), and listed rows that now pass."""
    for row in rows:
        if row['id'] not in known:
            continue
        excused = set(known[row['id']].get('classes') or [])
        if row['status'] == 'fail' and set(row['failures']) <= excused:
            row['status'] = 'known'
            row['knownReason'] = known[row['id']].get('reason')
            row['knownIssue'] = known[row['id']].get('issue')
        elif row['status'] == 'pass':
            row['known'] = 'now passes'
    return rows


def _quantile(values, q):
    if not values:
        return None
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(q * len(ordered)))]


def summarize(rows, raster_fraction):
    counts = Counter(row['status'] for row in rows)
    by_class = Counter(cls for row in rows if row['status'] == 'fail' for cls in row['failures'])
    rasters = [row['worstRaster'] for row in rows if row.get('worstRaster') is not None]
    return {
        'date': date.today().isoformat(),
        'cases': len(rows),
        'pass': counts['pass'],
        'fail': counts['fail'],
        'noOracle': counts['no-oracle'],
        'known': counts['known'],
        'knownNowPasses': [row['id'] for row in rows if row.get('known') == 'now passes'],
        'failuresByClass': dict(sorted(by_class.items())),
        'browserFailedByKind': dict(Counter(row.get('errorKind') for row in rows if 'browser-failed' in row['failures'])),
        'cropQuantumHits': sum(1 for row in rows if row.get('cropQuantum')),
        'cropRule': dict(Counter(row['cropRule'] for row in rows if row.get('cropRule'))),
        'sizeInformational': {
            'ghostscriptOracle': sum(1 for row in rows if row.get('oracleBackend') == 'ghostscript'),
            'over2pct': sum(1 for row in rows if row.get('oracleBackend') == 'ghostscript' and row.get('sizeOff')),
            'ratioMedian': _quantile([row['sizeRatio'] for row in rows
                                      if row.get('oracleBackend') == 'ghostscript' and row.get('sizeRatio')], 0.5),
        },
        'rasterFraction': raster_fraction,
        'raster': {'compared': len(rasters), 'median': _quantile(rasters, 0.5), 'p95': _quantile(rasters, 0.95),
                   'max': max(rasters) if rasters else None},
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--oracle', required=True)
    parser.add_argument('--ours', required=True)
    parser.add_argument('--cases')
    parser.add_argument('--threshold', default=str(DEFAULT_THRESHOLD_FILE))
    parser.add_argument('--report')
    args = parser.parse_args(argv)

    raster_fraction, known = load_threshold(args.threshold)
    rows = apply_known([compare_case(name, args.oracle, args.ours, raster_fraction)
                        for name in case_ids(args.oracle, args.ours, args.cases)], known)
    summary = summarize(rows, raster_fraction)
    for row in rows:
        if row.get('known') == 'now passes':
            print(f"KNOWN: NOW PASSES {row['id']} (prune it from knownEngineFailures)")
        if row['status'] == 'pass':
            continue
        print(f"{row['status'].upper():9s} {row['id'][:60]:60s} {','.join(row['failures'])}"
              f" pages={row.get('pages')} out={row.get('outcome')} crop={row.get('cropDiff')}"
              f" size={row.get('sizeRatio')}({row.get('oracleBackend')}) raster={row.get('worstRaster')}"
              f"{' err=' + str(row.get('errorKind')) if row.get('errorKind') else ''}")
    print(json.dumps(summary, indent=1))
    report = Path(args.report) if args.report else Path(args.ours) / 'parity-report.json'
    report.write_text(json.dumps({'summary': summary, 'rows': rows}, indent=1) + '\n')
    print(f'report written to {report}')
    if summary['pass'] + summary['fail'] + summary['known'] == 0:
        print(f"nothing compared: {summary['noOracle']} no-oracle of {summary['cases']} cases")
        return 2
    return 1 if summary['fail'] else 0


if __name__ == '__main__':
    sys.exit(main())
