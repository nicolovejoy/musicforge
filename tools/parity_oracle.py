#!/usr/bin/env python3
"""The server side of the browser-engraver parity run (render on device, #834, Task 1.6).

    python3 tools/parity_oracle.py --cases CASES.json --out DIR [--from-s3 | --compile] [--apply]
        [--catalog catalog.db] [--sources LILYPOND_DATA] [--limit N] [--missing-only] [--workers N]

CASES.json comes from frontend/scripts/lilypond-engine/parity-cases.mjs. For each case this
writes `<file_base>.pdf` + `<file_base>.json` into DIR, the pair tools/parity_compare.py reads:
  { file_base, oracle, backend: "ghostscript", pages, pageStarts: "<marker>", crop, includeVersion, coreModified, wrapper,
    [locations, passes, shippedPass, outcome, lilypondVersion, ms] (--compile only) }

DRY RUN BY DEFAULT: without --apply nothing is written; --from-s3 HEADs each object (read-only)
and lists what it would fetch, --compile lists what it would compile.

  --from-s3  GETs `generated/<file_base>.pdf` from the server's bucket (the prewarmed default
             keys) and takes crop, pageStarts, includeVersion and coreModified from its metadata.
             Read-only. An object that app.py's own _lilypond_cache_stale_reason calls stale for
             this catalog, or that has no pageStarts marker (it predates page starts, so its
             later pages lack the clef and key) or a transient one, is listed as a stale oracle
             and not fetched; a missing object is "no object". Both end as no-oracle in the compare.
  --compile  runs app.py's generate_wrapper_content + compile_lilypond_with_page_starts +
             detect_bounds in this process with the local `lilypond` (never the HTTP route,
             never on Fly). Wherever app.py runs: the laptop, or the mini.

Nothing is reimplemented: the request is parsed by app.py's _validate_generate_request and the
key, render octave, written key, bucket and expected metadata come from
_compute_lilypond_cache_target. The case's file_base must equal app.py's or the case is refused.

app.py is imported in a scratch work dir under DIR (`_work/`): USE_S3=false, a copy of the
catalog as its catalog.db, MUSICFORGE_SOURCES_DIR pointing at `_work/root` whose Core and
Include are symlinks to --sources (read-only; default MF_LILYPOND_DATA, else the main checkout's
lilypond-data) and whose Generated/ holds the compiles. Nothing is written outside DIR.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.dont_write_bytecode = True
REPO = Path(__file__).resolve().parent.parent
DEFAULT_SOURCES = os.environ.get('MF_LILYPOND_DATA', '/Users/nico/src/musicforge/lilypond-data')
DEFAULT_CATALOG = os.environ.get('MF_CATALOG_DB', '/Users/nico/src/musicforge/catalog.db')


# ---------------------------------------------------------------------------
# Pure helpers (no app.py import).
# ---------------------------------------------------------------------------

def request_body(case):
    """The POST /api/v2/generate body the client would send for this case."""
    return {
        'song': case['title'],
        'concert_key': case['concertKey'],
        'transposition': case.get('transposition', 'C'),
        'clef': case.get('clef', 'treble'),
        'octave_offset': case.get('octaveOffset', 0),
        'params': case.get('params') or {},
    }


def song_meta(case):
    """What _load_song_metadata returns for a standard catalog song, from the case."""
    return {
        'fmt': 'standard',
        'source': case.get('source', 'standard'),
        'core_files': [case['core']],
        'core_modified': case.get('coreModified'),
        'available_params': [],
        'available_options': None,
        'song_doc': {'songID': case.get('songId')},
    }


def parity_skip_reason(metadata):
    """Why an S3 object that the server would serve is still no oracle for parity, or None."""
    marker = metadata.get('pagestarts')
    if not marker:
        return 'no pageStarts marker (predates page starts)'
    if marker.endswith('-transient'):
        return f'transient page-start marker {marker!r}'
    return None


def sidecar_from_s3(file_base, metadata, pages, wrapper, last_modified=None):
    crop = None
    if metadata.get('crop'):
        try:
            crop = json.loads(metadata['crop'])
        except ValueError:
            crop = None
    return {
        'file_base': file_base,
        'oracle': 's3',
        'backend': 'ghostscript',
        'pages': pages,
        'pageStarts': metadata.get('pagestarts'),
        'crop': crop,
        'includeVersion': metadata.get('includeversion'),
        'coreModified': metadata.get('coremodified'),
        'wrapper': wrapper,
        's3LastModified': last_modified,
    }


# ---------------------------------------------------------------------------
# app.py, loaded in a scratch work dir.
# ---------------------------------------------------------------------------

def load_backend(out_dir, catalog, sources):
    work = (Path(out_dir) / '_work').absolute()
    root = work / 'root'
    (root / 'Generated').mkdir(parents=True, exist_ok=True)
    for name in ('Core', 'Include'):
        link = root / name
        target = Path(sources).absolute() / name
        if not target.is_dir():
            raise SystemExit(f'no {name}/ under {sources}')
        if link.is_symlink() or link.exists():
            if link.is_symlink() and Path(os.readlink(link)) == target:
                continue
            link.unlink()
        link.symlink_to(target, target_is_directory=True)
    shutil.copyfile(catalog, work / 'catalog.db')
    os.environ['USE_S3'] = 'false'
    os.environ['MUSICFORGE_SOURCES_DIR'] = str(root)
    for name in ('GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'PORT'):
        os.environ.pop(name, None)
    os.chdir(work)
    sys.path.insert(0, str(REPO))
    import app as backend  # noqa: E402  (validate_startup runs here, against the work dir)
    return backend


def server_target(backend, case):
    """(target, wrapper, error) as app.py computes them for this case."""
    with backend.app.app_context():
        args, error = backend._validate_generate_request(request_body(case))
        if error is not None:
            response, status = error
            return None, None, f'request rejected ({status}): {response.get_json()}'
        target = backend._compute_lilypond_cache_target(args, song_meta(case))
    if target is None:
        return None, None, 'no core file'
    if target['file_base'] != case['file_base']:
        return None, None, f"file_base mismatch: app.py {target['file_base']!r}, case {case['file_base']!r}"
    wrapper = backend.generate_wrapper_content(
        target['core_file'], target['written_key'], args['clef'], args['instrument_label'],
        target['render_octave'], target['source'], args['wrapper_params'])
    return target, wrapper, None


def lilypond_version():
    try:
        out = subprocess.run(['lilypond', '--version'], capture_output=True, text=True, timeout=30).stdout
        return out.splitlines()[0].strip() if out else None
    except (OSError, subprocess.SubprocessError):
        return None


def page_count(path):
    import fitz
    with fitz.open(str(path)) as doc:
        return doc.page_count


def from_s3(backend, cases, out_dir, apply):
    from outbound_timeouts import make_s3_client  # repo root is on sys.path (load_backend)
    from botocore.exceptions import ClientError
    s3 = make_s3_client()

    def one(case):
        target, wrapper, error = server_target(backend, case)
        if error:
            return {'file_base': case['file_base'], 'status': 'refused', 'reason': error}
        try:
            head = s3.head_object(Bucket=target['s3_bucket'], Key=target['s3_key'])
        except ClientError as e:
            code = e.response['Error']['Code']
            if code in ('404', 'NoSuchKey', 'NotFound'):
                return {'file_base': case['file_base'], 'status': 'no-object', 'reason': target['s3_key']}
            return {'file_base': case['file_base'], 'status': 'error', 'reason': f'HEAD {code}'}
        metadata = head.get('Metadata', {})
        stale = backend._lilypond_cache_stale_reason(target, metadata) or parity_skip_reason(metadata)
        if stale:
            return {'file_base': case['file_base'], 'status': 'stale', 'reason': stale}
        row = {'file_base': case['file_base'], 'status': 'fetch', 'key': target['s3_key'],
               'pageStarts': metadata.get('pagestarts')}
        if apply:
            pdf = Path(out_dir) / f"{case['file_base']}.pdf"
            s3.download_file(target['s3_bucket'], target['s3_key'], str(pdf))
            sidecar = sidecar_from_s3(case['file_base'], metadata, page_count(pdf), wrapper,
                                      head.get('LastModified').isoformat() if head.get('LastModified') else None)
            (Path(out_dir) / f"{case['file_base']}.json").write_text(json.dumps(sidecar, indent=1) + '\n')
            row['status'] = 'fetched'
        return row

    with ThreadPoolExecutor(max_workers=16) as pool:
        return list(pool.map(one, cases))


def compile_cases(backend, cases, out_dir, apply, workers=1):
    """Compile each case as app.py would, `workers` at a time (PyMuPDF work under one lock,
    as the server holds NATIVE_PDF_SEMAPHORE around crop detection)."""
    import threading
    version = lilypond_version()
    fitz_lock = threading.Lock()
    done = [0]

    def one(case):
        target, wrapper, error = server_target(backend, case)
        if error:
            return {'file_base': case['file_base'], 'status': 'refused', 'reason': error}
        if not apply:
            return {'file_base': case['file_base'], 'status': 'compile', 'written_key': target['written_key'],
                    'render_octave': target['render_octave']}
        base = f"{case['file_base']}-oracle"
        wrapper_path = backend.GENERATED_DIR / f'{base}.ly'
        wrapper_path.write_text(wrapper)
        started = time.monotonic()
        row = {'file_base': case['file_base']}
        try:
            compiled = backend.compile_lilypond_with_page_starts(
                wrapper_path, backend.GENERATED_DIR, base, backend.LILYPOND_DATA_DIR, file_base=case['file_base'])
            sidecar = {'file_base': case['file_base'], 'oracle': 'compile', 'backend': 'ghostscript', 'wrapper': wrapper,
                       'includeVersion': target['include_version'], 'coreModified': target['core_modified'],
                       'lilypondVersion': version, 'ms': int((time.monotonic() - started) * 1000)}
            if compiled.pdf_path is None:
                sidecar['error'] = {'kind': 'compile', 'message': compiled.stderr[-500:]}
                row.update(status='compile-failed', reason=compiled.outcome)
            else:
                pdf = Path(out_dir) / f"{case['file_base']}.pdf"
                shutil.copyfile(compiled.pdf_path, pdf)
                crop = None
                with fitz_lock:
                    if backend.CROP_DETECTION_AVAILABLE:
                        bounds = backend.detect_bounds(str(pdf))
                        crop = bounds.to_dict() if bounds else None
                    pages = page_count(pdf)
                sidecar.update(pages=pages, crop=crop, outcome=compiled.outcome,
                               pageStarts=backend._page_starts_marker(compiled.outcome, compiled.transient),
                               locations=[list(x) for x in compiled.locations], passes=compiled.passes,
                               shippedPass=compiled.shipped_pass)
                row.update(status='compiled', outcome=compiled.outcome, passes=compiled.passes,
                           ms=sidecar['ms'])
            (Path(out_dir) / f"{case['file_base']}.json").write_text(json.dumps(sidecar, indent=1) + '\n')
        except subprocess.TimeoutExpired:
            row.update(status='compile-failed', reason='pass one timed out')
        finally:
            backend._cleanup_compile_artifacts(base)
        with fitz_lock:
            done[0] += 1
            print(f"{done[0]}/{len(cases)} {row['status']} {case['file_base']} "
                  f"{row.get('outcome', row.get('reason', ''))} {row.get('ms', '')}", flush=True)
        return row

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        return list(pool.map(one, cases)), version


def main(argv=None):
    parser = argparse.ArgumentParser(description='Oracle PDFs for the browser-engraver parity run.')
    parser.add_argument('--cases', required=True)
    parser.add_argument('--out', required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--from-s3', action='store_true')
    mode.add_argument('--compile', action='store_true')
    parser.add_argument('--apply', action='store_true', help='write the PDFs and sidecars (default: dry run)')
    parser.add_argument('--catalog', default=DEFAULT_CATALOG)
    parser.add_argument('--sources', default=DEFAULT_SOURCES)
    parser.add_argument('--limit', type=int)
    parser.add_argument('--missing-only', action='store_true',
                        help='skip cases that already have a PDF in --out (fill in after --from-s3)')
    parser.add_argument('--workers', type=int, default=1, help='--compile: parallel compiles (default 1)')
    args = parser.parse_args(argv)

    data = json.loads(Path(args.cases).read_text())
    cases = data['cases'] if isinstance(data, dict) else data
    if args.limit:
        cases = cases[:args.limit]
    out_dir = Path(args.out).absolute()
    out_dir.mkdir(parents=True, exist_ok=True)
    if args.missing_only:
        cases = [case for case in cases if not (out_dir / f"{case['file_base']}.pdf").exists()]
    cases_path = Path(args.cases).absolute()
    backend = load_backend(out_dir, Path(args.catalog).absolute(), Path(args.sources).absolute())

    version = None
    if args.from_s3:
        rows = from_s3(backend, cases, out_dir, args.apply)
    else:
        rows, version = compile_cases(backend, cases, out_dir, args.apply, args.workers)

    counts = {}
    for row in rows:
        counts[row['status']] = counts.get(row['status'], 0) + 1
    reasons = {}
    for row in rows:
        if row['status'] == 'stale':
            key = row['reason'].split(' ')[0] if not row['reason'].startswith('no pageStarts') else 'no pageStarts marker'
            reasons[key] = reasons.get(key, 0) + 1
    for row in rows:
        if row['status'] in ('refused', 'error'):
            print(f"{row['status']:10s} {row['file_base']}: {row['reason']}")
    summary = {'mode': 's3' if args.from_s3 else 'compile', 'apply': args.apply, 'cases': len(rows),
               'counts': counts, 'staleReasons': reasons, 'lilypondVersion': version, 'casesFile': str(cases_path)}
    print(json.dumps(summary, indent=1))
    if args.apply:
        (out_dir / f"oracle-index-{summary['mode']}.json").write_text(json.dumps({'summary': summary, 'rows': rows}, indent=1) + '\n')
    else:
        print('dry run: no PDFs or sidecars written (pass --apply)')
    return 1 if counts.get('refused') or counts.get('error') else 0


if __name__ == '__main__':
    sys.exit(main())
