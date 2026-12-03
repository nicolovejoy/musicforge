"""Tests for tools/parity_compare.py, the browser-engraver parity compare (render on device, #834).

Synthetic PDFs drawn with PyMuPDF stand in for the oracle (server) and ours (browser) outputs:
identical pairs pass; a page fewer fails on pages; a crop 1.5 pt off fails on crop; a shifted
block fails on raster; a browser engrave that threw while the oracle has a PDF is its own class.
"""
import json
import sys
from pathlib import Path

import fitz
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import parity_compare  # noqa: E402

A4 = (595.28, 841.89)
CROP = {'top': 24.0, 'bottom': 8.0, 'left': 14.0, 'right': 22.0}


def draw_pdf(path, pages=1, shift=0.0, size=A4):
    """A page with a staff-like block of lines and one solid box; `shift` moves the box right."""
    doc = fitz.open()
    for _ in range(pages):
        page = doc.new_page(width=size[0], height=size[1])
        for y in range(100, 300, 8):
            page.draw_line((60, y), (530, y), width=1)
        page.draw_rect(fitz.Rect(200 + shift, 400, 300 + shift, 500), fill=(0, 0, 0), width=0)
    doc.save(str(path))
    doc.close()


def write_case(directory, file_base, pages=1, shift=0.0, crop=CROP, sidecar=None, pdf=True):
    directory.mkdir(parents=True, exist_ok=True)
    if pdf:
        draw_pdf(directory / f'{file_base}.pdf', pages=pages, shift=shift)
    data = {'pages': pages, 'crop': crop}
    data.update(sidecar or {})
    (directory / f'{file_base}.json').write_text(json.dumps(data))


@pytest.fixture
def dirs(tmp_path):
    return tmp_path / 'oracle', tmp_path / 'ours'


def run(dirs, file_base='song-c-C-treble-0', threshold=0.0011):
    oracle, ours = dirs
    return parity_compare.compare_case(file_base, oracle, ours, raster_fraction=threshold)


def test_identical_pdfs_pass(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0', sidecar={'pageStarts': 'v1:single-page'})
    write_case(ours, 'song-c-C-treble-0', sidecar={'outcome': 'single-page', 'pageStarts': []})
    row = run(dirs)
    assert row['status'] == 'pass', row
    assert row['failures'] == []
    assert row['worstRaster'] == 0.0


def test_one_page_fewer_fails_on_pages(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0', pages=2)
    write_case(ours, 'song-c-C-treble-0', pages=1)
    row = run(dirs)
    assert row['status'] == 'fail'
    assert 'pages' in row['failures']


def test_crop_off_by_one_and_a_half_points_fails_on_crop(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', crop={**CROP, 'left': CROP['left'] + 1.5})
    # A different ink box, so neither the rasteriser nor the edge-pixel rule excuses it.
    draw_pdf_with_edge_mark(ours / 'song-c-C-treble-0.pdf')
    row = run(dirs)
    assert 'crop' in row['failures']


def test_crop_within_one_point_passes(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', crop={**CROP, 'top': CROP['top'] + 1.0})
    assert run(dirs)['status'] == 'pass'


def test_raster_difference_above_threshold_fails_on_raster(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', shift=12.0)
    row = run(dirs)
    assert 'raster' in row['failures']
    assert row['worstRaster'] > 0.0011
    # The same pair passes under a looser recorded threshold.
    assert 'raster' not in run(dirs, threshold=0.01)['failures']


def test_browser_failed_while_oracle_has_a_pdf_is_its_own_class(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', pdf=False,
               sidecar={'error': {'kind': 'compile', 'message': 'LilyPond exited with code 1'}})
    row = run(dirs)
    assert row['status'] == 'fail'
    assert row['failures'] == ['browser-failed']
    assert row['errorKind'] == 'compile'


def test_no_oracle_is_skipped_not_failed(dirs):
    _oracle, ours = dirs
    write_case(ours, 'song-c-C-treble-0')
    assert run(dirs)['status'] == 'no-oracle'


def test_page_start_outcome_and_wrapper_are_compared(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0', sidecar={'pageStarts': 'v1:converged', 'wrapper': 'A'})
    write_case(ours, 'song-c-C-treble-0', sidecar={'outcome': 'fell-back', 'pageStarts': [], 'wrapper': 'B'})
    assert set(run(dirs)['failures']) == {'pageStarts', 'wrapper'}


def test_main_exits_one_on_any_failure_and_writes_the_report(dirs, tmp_path):
    oracle, ours = dirs
    write_case(oracle, 'good-c-C-treble-0')
    write_case(ours, 'good-c-C-treble-0')
    write_case(oracle, 'bad-c-C-treble-0', pages=2)
    write_case(ours, 'bad-c-C-treble-0', pages=1)
    report = tmp_path / 'report.json'
    code = parity_compare.main(['--oracle', str(oracle), '--ours', str(ours), '--report', str(report)])
    assert code == 1
    data = json.loads(report.read_text())
    assert data['summary']['pass'] == 1
    assert data['summary']['fail'] == 1
    assert data['summary']['failuresByClass']['pages'] == 1
    write_case(ours, 'bad-c-C-treble-0', pages=2)
    assert parity_compare.main(['--oracle', str(oracle), '--ours', str(ours), '--report', str(report)]) == 0


def test_size_over_two_percent_is_informational_against_ghostscript_and_fails_against_cairo(dirs, tmp_path):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0', sidecar={'backend': 'ghostscript'})
    write_case(ours, 'song-c-C-treble-0')
    # Pad our PDF by 10% so its bytes differ while the pages stay identical.
    pdf = ours / 'song-c-C-treble-0.pdf'
    pdf.write_bytes(pdf.read_bytes() + b'%' + b' ' * int(pdf.stat().st_size * 0.1) + b'\n')
    row = run(dirs)
    assert row['status'] == 'pass', row
    assert row['sizeOff'] is True
    assert row['oracleBackend'] == 'ghostscript'
    write_case(oracle, 'song-c-C-treble-0', sidecar={'backend': 'cairo'})
    assert run(dirs)['failures'] == ['size']


def test_s3_and_compile_oracles_count_as_ghostscript():
    assert parity_compare.oracle_backend({'oracle': 's3'}) == 'ghostscript'
    assert parity_compare.oracle_backend({'oracle': 'compile'}) == 'ghostscript'
    assert parity_compare.oracle_backend({}) == 'cairo'


def test_crop_passes_when_the_server_rule_on_our_pdf_gives_the_oracle_crop(dirs, tmp_path):
    oracle, ours = dirs
    write_case(ours, 'song-c-C-treble-0')
    server_crop = parity_compare.server_crop_of(ours / 'song-c-C-treble-0.pdf')
    browser_crop = {**server_crop, 'left': server_crop['left'] + 2.0}
    write_case(ours, 'song-c-C-treble-0', crop=browser_crop)
    write_case(oracle, 'song-c-C-treble-0', crop=server_crop)
    row = run(dirs)
    assert row['status'] == 'pass', row
    assert row['cropRule'] == 'rasteriser'
    # When the server rule on our PDF does not give the oracle crop either, crop fails.
    write_case(oracle, 'song-c-C-treble-0', crop={**server_crop, 'left': server_crop['left'] + 8.0})
    row = run(dirs)
    assert row['failures'] == ['crop']
    assert row['cropRule'] == 'fail'


def draw_pdf_with_edge_mark(path):
    """The standard page plus a mark further left, so page 1's ink box differs."""
    draw_pdf(path)
    doc = fitz.open(str(path))
    doc[0].draw_rect(fitz.Rect(30, 600, 40, 610), fill=(0, 0, 0), width=0)
    doc.saveIncr()
    doc.close()


def test_crop_four_points_off_with_the_same_ink_box_passes_as_edge_pixel(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', crop={**CROP, 'left': CROP['left'] - 4.0, 'bottom': CROP['bottom'] + 2.0})
    row = run(dirs)
    assert row['status'] == 'pass', row
    assert row['cropRule'] == 'edge-pixel'


def test_crop_six_points_off_with_the_same_ink_box_fails(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', crop={**CROP, 'left': CROP['left'] - 6.0})
    row = run(dirs)
    assert row['failures'] == ['crop']
    assert row['cropRule'] == 'fail'


def test_crop_four_points_off_with_a_different_ink_box_fails(dirs):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0')
    write_case(ours, 'song-c-C-treble-0', crop={**CROP, 'left': CROP['left'] + 4.0})
    draw_pdf_with_edge_mark(ours / 'song-c-C-treble-0.pdf')
    row = run(dirs)
    assert 'crop' in row['failures']
    assert row['cropRule'] == 'fail'


def write_threshold(tmp_path, known_ids, classes=('browser-failed',)):
    path = tmp_path / 'threshold.json'
    path.write_text(json.dumps({'rasterFraction': 0.0011, 'knownEngineFailures': [
        {'id': known, 'reason': 'engine bug', 'issue': None, 'classes': list(classes)} for known in known_ids]}))
    return path


def browser_failure(oracle, ours, file_base):
    write_case(oracle, file_base)
    write_case(ours, file_base, pdf=False, sidecar={'error': {'kind': 'crash', 'message': 'unreachable'}})


def test_a_listed_engine_failure_is_known_and_does_not_fail_the_run(dirs, tmp_path):
    oracle, ours = dirs
    browser_failure(oracle, ours, 'hebrew-b-C-treble-0')
    write_case(oracle, 'good-c-C-treble-0')
    write_case(ours, 'good-c-C-treble-0')
    report = tmp_path / 'report.json'
    args = ['--oracle', str(oracle), '--ours', str(ours), '--report', str(report),
            '--threshold', str(write_threshold(tmp_path, ['hebrew-b-C-treble-0']))]
    assert parity_compare.main(args) == 0
    data = json.loads(report.read_text())
    row = next(r for r in data['rows'] if r['id'] == 'hebrew-b-C-treble-0')
    assert row['status'] == 'known'
    assert data['summary']['known'] == 1
    assert data['summary']['fail'] == 0


def test_an_unlisted_browser_failure_still_fails_the_run(dirs, tmp_path):
    oracle, ours = dirs
    browser_failure(oracle, ours, 'hebrew-b-C-treble-0')
    args = ['--oracle', str(oracle), '--ours', str(ours), '--report', str(tmp_path / 'r.json'),
            '--threshold', str(write_threshold(tmp_path, ['someone-else-c-C-treble-0']))]
    assert parity_compare.main(args) == 1


def test_a_listed_case_that_passes_is_reported_as_now_passing(dirs, tmp_path):
    oracle, ours = dirs
    write_case(oracle, 'hebrew-b-C-treble-0')
    write_case(ours, 'hebrew-b-C-treble-0')
    report = tmp_path / 'report.json'
    args = ['--oracle', str(oracle), '--ours', str(ours), '--report', str(report),
            '--threshold', str(write_threshold(tmp_path, ['hebrew-b-C-treble-0']))]
    assert parity_compare.main(args) == 0
    data = json.loads(report.read_text())
    assert data['rows'][0]['status'] == 'pass'
    assert data['rows'][0]['known'] == 'now passes'
    assert data['summary']['knownNowPasses'] == ['hebrew-b-C-treble-0']


def test_main_exits_two_when_nothing_was_compared(dirs, tmp_path, capsys):
    _oracle, ours = dirs
    write_case(ours, 'a-c-C-treble-0')
    write_case(ours, 'b-c-C-treble-0')
    (tmp_path / 'oracle').mkdir()
    report = tmp_path / 'report.json'
    assert parity_compare.main(['--oracle', str(tmp_path / 'oracle'), '--ours', str(ours), '--report', str(report)]) == 2
    out = capsys.readouterr().out
    assert 'nothing compared' in out
    assert '2 no-oracle' in out


def test_a_listed_id_failing_on_a_class_it_is_not_listed_for_is_a_fail(dirs, tmp_path):
    oracle, ours = dirs
    write_case(oracle, 'hebrew-b-C-treble-0', pages=2)
    write_case(ours, 'hebrew-b-C-treble-0', pages=1)
    report = tmp_path / 'report.json'
    args = ['--oracle', str(oracle), '--ours', str(ours), '--report', str(report),
            '--threshold', str(write_threshold(tmp_path, ['hebrew-b-C-treble-0']))]
    assert parity_compare.main(args) == 1
    data = json.loads(report.read_text())
    assert data['rows'][0]['status'] == 'fail'
    assert 'pages' in data['rows'][0]['failures']
    assert data['summary']['known'] == 0


def test_a_listed_id_is_excused_only_when_its_failing_classes_are_a_subset(dirs, tmp_path):
    oracle, ours = dirs
    write_case(oracle, 'song-c-C-treble-0', pages=2)
    write_case(ours, 'song-c-C-treble-0', pages=1)
    _fraction, known = parity_compare.load_threshold(
        write_threshold(tmp_path, ['song-c-C-treble-0'], classes=['pages', 'size', 'raster']))
    row = parity_compare.apply_known([run(dirs)], known)[0]
    assert set(row['failures']) == {'pages', 'size'}
    assert row['status'] == 'known'


def test_a_listed_entry_without_classes_excuses_nothing(dirs, tmp_path):
    oracle, ours = dirs
    browser_failure(oracle, ours, 'hebrew-b-C-treble-0')
    path = tmp_path / 'threshold.json'
    path.write_text(json.dumps({'knownEngineFailures': [{'id': 'hebrew-b-C-treble-0', 'issue': 878}]}))
    _fraction, known = parity_compare.load_threshold(path)
    row = parity_compare.apply_known([run(dirs, 'hebrew-b-C-treble-0')], known)[0]
    assert row['status'] == 'fail'


def test_load_threshold_parses_the_committed_threshold_file():
    fraction, known = parity_compare.load_threshold(parity_compare.DEFAULT_THRESHOLD_FILE)
    data = json.loads(parity_compare.DEFAULT_THRESHOLD_FILE.read_text())
    assert fraction == data['rasterFraction']
    assert 0 < fraction < 0.01
    hebrew = [entry for entry in known.values() if entry.get('issue') == 878]
    assert len(hebrew) == 1
    assert hebrew[0]['classes'] == ['browser-failed']
