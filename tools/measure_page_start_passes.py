#!/usr/bin/env python3
"""Lane A Task 4: measure the two-pass page-start compile's real cost.

Two measurements, both driven through app.compile_lilypond_with_page_starts
(Task 3's helper) against Eric's real sources:

1. Wall time on a verified three-page chart: pass-one-alone vs the full
   compile (2 or 3 passes), 3 runs each, median reported. "Pass-one alone"
   is the helper itself with `include_path` pointed at a file that does not
   exist, which forces its documented without-include fallback — pass one
   then runs exactly today's pre-Lane-A command
   (`['lilypond', '-o', target, wrapper]`, timeout 60s), once. That is the
   real "pass one alone" cost, not a hand-rolled subprocess call.

2. Convergence over a random sample of Core/ files at each core's own
   (filename) key and treble clef: how many multi-page charts converge at
   pass 2, need pass 3, get capped, or fall back; how many single-page
   charts were in the sample; pass-one exit-code-vs-PDF mismatches; and how
   many shipped page starts are mid-bar (moment != 0, so that page gets no
   forced clef/key — a known limitation).

Never writes into $MUSICFORGE_SOURCES_DIR — Core/ and Include/ are
read-only symlinks into a scratch sources tree, mirroring the app's layout
(see test_page_start_compile.py's `sources_tree` fixture). All output goes
under --scratch, which defaults to a fixed directory under the system temp
dir (#650 item 8); --results-json defaults to results.jsonl inside it.

Usage (one line each, so they paste):
    USE_S3=false MUSICFORGE_SOURCES_DIR=/path/to/lilypond-data python3 tools/measure_page_start_passes.py --phase convergence --sample-size 45

    python3 tools/measure_page_start_passes.py --phase timing

`--phase convergence` appends one JSON line per core to --results-json as it
goes (so a slow corpus run can be split across several invocations with
--resume, which skips cores already recorded). `--phase timing` reads that
file to pick a verified three-page chart (first multi-page-3-pages entry)
and always also times the four-page "Last Thing I Needed" for context.
`--phase report` prints the final summary from an existing results file
without compiling anything.
"""
# Laptop note (Nico's Mac, 2026-09-26): app.py imports chart_to_pdf, which
# imports WeasyPrint eagerly, and WeasyPrint could not find libgobject-2.0
# there until DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib was set (Homebrew's
# glib is not on the dynamic linker's default search path). An environment
# quirk, unrelated to this feature.
import argparse
import json
import os
import random
import statistics
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

os.environ.setdefault('USE_S3', 'false')

import app  # noqa: E402
import page_start_passes  # noqa: E402
import wrapper_presets  # noqa: E402

SOURCES = Path(os.environ.get('MUSICFORGE_SOURCES_DIR') or REPO / 'lilypond-data')
NONEXISTENT_INCLUDE = Path(tempfile.gettempdir()) / 'lane-a-measure-does-not-exist.ily'
# Default --scratch: fixed (not mkdtemp) so --resume and --phase report find
# the previous run's results without an argument.
DEFAULT_SCRATCH = Path(tempfile.gettempdir()) / 'musicforge-page-start-measure'

LAST_THING = ('Last Thing I Needed - Ly Core - E.ly', 'e')


def wrapper_key(filename_key):
    """generate_wrapper_content's target_key is a bare LilyPond pitch (mode
    comes from the Core file itself) — 'a', not 'am'. wrapper_presets.
    core_filename_key normalizes to 'am'/'efm' for minor keys (matches the
    filename label), so this strips the trailing minor 'm' for the wrapper
    call. Confirmed against test_page_start_compile.py's MULTI_PAGE fixture:
    'While My Guitar Gently Weeps - Ly Core - Am.ly' is compiled with key
    'a', not 'am'."""
    if filename_key and filename_key.endswith('m') and len(filename_key) > 1:
        return filename_key[:-1]
    return filename_key


class PassSpy:
    """Records (cmd, returncode) for every app.subprocess.run call made while
    active, without changing behavior. app.subprocess is the real subprocess
    module object, so this patches it process-wide for the duration only."""

    def __init__(self):
        self.calls = []

    def __enter__(self):
        self._orig = app.subprocess.run

        def spy_run(cmd, **kwargs):
            result = self._orig(cmd, **kwargs)
            self.calls.append((list(cmd), result.returncode))
            return result

        app.subprocess.run = spy_run
        return self

    def __exit__(self, *exc):
        app.subprocess.run = self._orig
        return False


def make_sources_tree(root):
    root.mkdir(parents=True, exist_ok=True)
    for name in ('Core', 'Include'):
        link = root / name
        if not link.exists():
            link.symlink_to(SOURCES / name, target_is_directory=True)
    (root / 'Generated').mkdir(exist_ok=True)
    return root


def write_wrapper(tree, core, key, name):
    path = tree / 'Generated' / f'{name}.ly'
    path.write_text(app.generate_wrapper_content(core, key, 'treble'))
    return path


def clean_outputs(tree, name):
    """Remove every file this tool might have left for `name` in Generated/."""
    for p in (tree / 'Generated').glob(f'{name}*'):
        if p.suffix == '.ly':
            continue
        p.unlink()


def compile_full(tree, core, key, name):
    """Full compile_lilypond_with_page_starts run (real include). Returns
    (PageStartCompile, pass1_returncode_or_None, pass1_pages_or_None,
    shipped_locations_from_sidecar, pass1_nonzero_with_pdf)."""
    wrapper = write_wrapper(tree, core, key, name)
    out_dir = tree / 'Generated'
    with PassSpy() as spy:
        result = app.compile_lilypond_with_page_starts(wrapper, out_dir, name, tree, file_base=name)
    pass1_rc = spy.calls[0][1] if spy.calls else None
    # Pass one's PDF always stays at <out_base>.pdf regardless of later passes
    # (task-3-report.md), so this is pass one's own outcome, not the shipped
    # pass's.
    pass1_engraved = (out_dir / f'{name}.pdf').exists()
    pass1_nonzero_with_pdf = bool(pass1_rc not in (None, 0) and pass1_engraved)

    pass1_sidecar = out_dir / f'{name}.pass1.pagestarts'
    pass1_pages = None
    if pass1_sidecar.exists():
        try:
            pass1_pages = page_start_passes.parse_page_starts(pass1_sidecar.read_text()).pages
        except ValueError:
            pass1_pages = None

    shipped_sidecar = out_dir / f'{name}.pass{result.shipped_pass}.pagestarts'
    shipped_starts = ()
    if shipped_sidecar.exists():
        try:
            shipped_starts = page_start_passes.parse_page_starts(shipped_sidecar.read_text()).starts
        except ValueError:
            shipped_starts = ()

    return result, pass1_rc, pass1_pages, shipped_starts, pass1_nonzero_with_pdf


def compile_pass_one_alone(tree, core, key, name):
    """The without-include fallback path: today's exact pre-Lane-A compile,
    driven through the same helper so timing goes through identical code."""
    wrapper = write_wrapper(tree, core, key, name)
    out_dir = tree / 'Generated'
    return app.compile_lilypond_with_page_starts(
        wrapper, out_dir, name, tree, file_base=name, include_path=NONEXISTENT_INCLUDE)


def list_cores():
    return sorted(p.name for p in (SOURCES / 'Core').glob('*.ly'))


def run_convergence(args):
    tree = make_sources_tree(Path(args.scratch) / 'sources')
    results_path = Path(args.results_json)
    results_path.parent.mkdir(parents=True, exist_ok=True)
    if results_path.exists() and not args.resume:
        # The default --results-json is a fixed path (so --resume and --phase
        # report find it), which makes a second run silently truncate the
        # last corpus: refuse instead.
        print(f'{results_path} exists: pass --resume to continue it, or '
              f'--results-json for a new file', file=sys.stderr)
        sys.exit(1)

    done = set()
    if args.resume and results_path.exists():
        with open(results_path) as f:
            for line in f:
                line = line.strip()
                if line:
                    done.add(json.loads(line)['core'])

    all_cores = list_cores()
    rng = random.Random(args.seed)
    rng.shuffle(all_cores)
    sample = all_cores[:args.sample_size]

    print(f'{len(all_cores)} cores total; sampling {len(sample)} (seed={args.seed}); '
          f'{len(done)} already recorded (resume)', file=sys.stderr)

    mode = 'a' if args.resume else 'w'
    with open(results_path, mode) as out:
        for i, core in enumerate(sample):
            if core in done:
                continue
            key = wrapper_presets.core_filename_key(core)
            if key is None:
                row = {'core': core, 'skipped': 'no filename key'}
                out.write(json.dumps(row) + '\n')
                out.flush()
                print(f'[{i+1}/{len(sample)}] SKIP {core}: no filename key', file=sys.stderr)
                continue
            wkey = wrapper_key(key)

            name = f'm{i:04d}'
            t0 = time.monotonic()
            try:
                result, pass1_rc, pass1_pages, shipped_starts, pass1_nonzero_with_pdf = \
                    compile_full(tree, core, wkey, name)
            except Exception as e:  # a genuinely broken Core file; record and move on
                row = {'core': core, 'key': key, 'error': f'{type(e).__name__}: {e}'}
                out.write(json.dumps(row) + '\n')
                out.flush()
                print(f'[{i+1}/{len(sample)}] ERROR {core}: {e}', file=sys.stderr)
                clean_outputs(tree, name)
                continue
            wall_s = time.monotonic() - t0

            mid_bar = [loc for loc in shipped_starts if loc[1] != 0]
            row = {
                'core': core,
                'key': key,
                'name': name,
                'outcome': result.outcome,
                'passes': result.passes,
                'shipped_pass': result.shipped_pass,
                'pass1_pages': pass1_pages,
                'shipped_pages': result.pages,
                'pass1_returncode': pass1_rc,
                'pass1_nonzero_with_pdf': pass1_nonzero_with_pdf,
                'mid_bar_starts': mid_bar,
                'elapsed_ms': result.elapsed_ms,
                'detail': result.detail,
            }
            out.write(json.dumps(row) + '\n')
            out.flush()
            print(f'[{i+1}/{len(sample)}] {core} key={key} outcome={result.outcome} '
                  f'passes={result.passes} pass1_pages={pass1_pages} '
                  f'wall={wall_s:.1f}s', file=sys.stderr)
            clean_outputs(tree, name)

    summarize(results_path, args.min_multipage)


def summarize(results_path, min_multipage):
    rows = []
    with open(results_path) as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))

    skipped = [r for r in rows if 'skipped' in r]
    errored = [r for r in rows if 'error' in r]
    ok = [r for r in rows if 'outcome' in r]
    sampled_total = len(rows)

    # A chart with no PDF at all (pass one itself produced nothing) failed
    # for a reason unrelated to the two-pass feature — Task 3's helper
    # returns PAGE_START_NO_PDF and never learns a page count. Split these
    # out before the single/multi-page classification.
    no_pdf_at_all = [r for r in ok if r['outcome'] == 'no-pdf']
    classifiable = [r for r in ok if r['outcome'] != 'no-pdf']

    single_page = [r for r in classifiable if (r['pass1_pages'] or r['shipped_pages']) == 1]
    multi_page = [r for r in classifiable if (r['pass1_pages'] or r['shipped_pages'] or 0) > 1]

    corpus = multi_page
    if len(corpus) < min_multipage:
        print(f'WARNING: only {len(corpus)} multi-page charts found, below --min-multipage='
              f'{min_multipage}; convergence numbers below are under-sampled', file=sys.stderr)

    converged_1 = [r for r in corpus if r['outcome'] == 'converged' and r['passes'] == 1]
    converged_2 = [r for r in corpus if r['outcome'] == 'converged' and r['passes'] == 2]
    converged_3 = [r for r in corpus if r['outcome'] == 'converged' and r['passes'] == 3]
    converged_with_extras = [r for r in corpus if r['outcome'] == 'converged-with-extras']
    capped = [r for r in corpus if r['outcome'] == 'capped']
    fell_back = [r for r in corpus if r['outcome'] in ('fell-back', 'without-include', 'no-pdf')]
    known = (converged_1 + converged_2 + converged_3 + converged_with_extras
             + capped + fell_back)
    # No outcome may be silently dropped: anything not in a named bucket above
    # lands here, grouped by its own outcome string, so a future outcome the
    # tool doesn't yet know about still gets counted rather than vanishing.
    other_by_outcome = {}
    for r in corpus:
        if r in known:
            continue
        other_by_outcome.setdefault(r['outcome'], []).append(r)

    nonzero_with_pdf = [r for r in ok if r.get('pass1_nonzero_with_pdf')]
    mid_bar_charts = [r for r in corpus if r['mid_bar_starts']]

    print('\n=== Convergence summary ===')
    print(f'sampled: {sampled_total} cores ({len(skipped)} skipped for no filename key, '
          f'{len(errored)} errored, {len(no_pdf_at_all)} compiled with no PDF at all '
          f'(unrelated to this feature), {len(classifiable)} classifiable)')
    print(f'single-page: {len(single_page)}/{len(classifiable)} '
          f'({len(single_page)/len(classifiable)*100:.0f}%)' if classifiable else 'single-page: n/a')
    print(f'multi-page corpus: {len(corpus)} charts '
          f'(of {len(multi_page)} multi-page found in the sample)')
    print(f'  converged at pass 1 (page 2+ had no music system to force a clef onto): {len(converged_1)}')
    print(f'  converged at pass 2: {len(converged_2)}')
    print(f'  needed pass 3 (converged): {len(converged_3)}')
    print(f'  converged-with-extras (pruned or reverted a forced-but-not-a-start location, #650 item 3): '
          f'{len(converged_with_extras)}'
          + (f' -> {[r["core"] for r in converged_with_extras]}' if converged_with_extras else ''))
    print(f'  capped at pass 3: {len(capped)}')
    print(f'  fell back: {len(fell_back)}')
    for outcome_name, rows in other_by_outcome.items():
        print(f'  unknown outcome {outcome_name!r}: {len(rows)} -> {[r["core"] for r in rows]}')
    print(f'pass-one nonzero exit yet a PDF was made: {len(nonzero_with_pdf)}/{len(ok)}'
          + (f' -> {[r["core"] for r in nonzero_with_pdf]}' if nonzero_with_pdf else ''))
    print(f'mid-bar page starts (no forced clef/key on that page): '
          f'{len(mid_bar_charts)} charts -> {[r["core"] for r in mid_bar_charts]}')

    three_pagers = [r for r in corpus if r['pass1_pages'] == 3]
    print(f'\nverified 3-page charts in corpus: {len(three_pagers)}'
          + (f' -> first: {three_pagers[0]["core"]} (key {three_pagers[0]["key"]})' if three_pagers else ''))
    return three_pagers


def time_variant(fn, tree, core, key, name_prefix, runs):
    times_ms = []
    last_result = None
    for r in range(runs):
        name = f'{name_prefix}{r}'
        result = fn(tree, core, key, name)
        times_ms.append(result.elapsed_ms)
        last_result = result
        clean_outputs(tree, name)
    return times_ms, last_result


def run_timing(args):
    tree = make_sources_tree(Path(args.scratch) / 'sources')
    results_path = Path(args.results_json)

    three_pager = None
    if results_path.exists():
        candidates = summarize(results_path, args.min_multipage)
        if candidates:
            three_pager = (candidates[0]['core'], candidates[0]['key'])

    if args.core and args.key:
        three_pager = (args.core, args.key)

    if three_pager is None:
        print('No verified 3-page chart available. Run --phase convergence first, '
              'or pass --core/--key explicitly.', file=sys.stderr)
        sys.exit(1)

    core, filename_key = three_pager
    key = wrapper_key(filename_key)
    print(f'\n=== Timing: {core} (key {filename_key}, wrapper key {key}) ===')

    p1_times, p1_result = time_variant(compile_pass_one_alone, tree, core, key, 'timing3p1_', args.runs)
    print(f'pass-one-alone (ms): {p1_times} median={statistics.median(p1_times):.0f}')

    # compile_full returns a 4-tuple, not a bare PageStartCompile, so it is
    # timed directly here rather than through time_variant.
    full_times = []
    last_full = None
    for r in range(args.runs):
        name = f'timing3full_{r}'
        result, _rc, _pages, _starts, _nz = compile_full(tree, core, key, name)
        full_times.append(result.elapsed_ms)
        last_full = result
        clean_outputs(tree, name)
    print(f'full compile (ms): {full_times} median={statistics.median(full_times):.0f} '
          f'(passes={last_full.passes}, outcome={last_full.outcome})')

    print(f'\n=== Context: {LAST_THING[0]} (4 pages, key {LAST_THING[1]}) ===')
    lt_core, lt_key = LAST_THING
    lt_p1_times, _ = time_variant(compile_pass_one_alone, tree, lt_core, lt_key, 'timingltp1_', args.runs)
    print(f'pass-one-alone (ms): {lt_p1_times} median={statistics.median(lt_p1_times):.0f}')
    lt_full_times = []
    last_lt_full = None
    for r in range(args.runs):
        name = f'timingltfull_{r}'
        result, _rc, _pages, _starts, _nz = compile_full(tree, lt_core, lt_key, name)
        lt_full_times.append(result.elapsed_ms)
        last_lt_full = result
        clean_outputs(tree, name)
    print(f'full compile (ms): {lt_full_times} median={statistics.median(lt_full_times):.0f} '
          f'(passes={last_lt_full.passes}, outcome={last_lt_full.outcome})')


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                      formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--phase', choices=['convergence', 'timing', 'report'], required=True)
    parser.add_argument('--scratch', type=Path, default=DEFAULT_SCRATCH,
                         help='scratch dir for the sources symlink tree and Generated/ outputs '
                              f'(never lilypond-data itself); default {DEFAULT_SCRATCH}')
    parser.add_argument('--results-json', type=Path, default=None,
                         help='JSONL results file to write (convergence/timing) or read (report); '
                              'default <scratch>/results.jsonl')
    parser.add_argument('--sample-size', type=int, default=45)
    parser.add_argument('--min-multipage', type=int, default=20)
    parser.add_argument('--seed', type=int, default=42)
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--runs', type=int, default=3, help='timing repeats per variant')
    parser.add_argument('--core', help='override: explicit Core filename for --phase timing')
    parser.add_argument('--key', help='override: explicit LilyPond key for --phase timing')
    args = parser.parse_args()
    if args.results_json is None:
        args.results_json = args.scratch / 'results.jsonl'

    if not (SOURCES / 'Core').is_dir():
        print(f'No Core/ under {SOURCES} ($MUSICFORGE_SOURCES_DIR)', file=sys.stderr)
        sys.exit(1)

    if args.phase == 'convergence':
        run_convergence(args)
    elif args.phase == 'timing':
        run_timing(args)
    elif args.phase == 'report':
        summarize(Path(args.results_json), args.min_multipage)


if __name__ == '__main__':
    main()
