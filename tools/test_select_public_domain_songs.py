"""Selection is a mechanical review aid; fixtures never read the Core submodule."""
import csv
from dataclasses import replace
import io
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from tools.select_public_domain_songs import (
    classify_copyright,
    parse_headers,
    select_songs,
    write_tsv,
)


@pytest.mark.parametrize(('raw', 'years', 'bucket', 'candidate'), [
    ('© 1937 George Gershwin Music and Ira Gershwin Music', (1937,), 'post_cutoff', False),
    ('© 1958 Kudu Music', (1958,), 'post_cutoff', False),
    ('', (), 'no_year', False),
    (None, (), 'no_year', False),
    ('Traditional', (), 'no_year', False),
    ('© 1928 - 1933 by Mayfair Music Corp., 1619 Broadway, New York, N.Y.',
     (1928, 1933), 'ambiguous', False),
    ('© 1958 Editora Musical Arapuã, Sao Paulo, Brazil. © 1967 TRO-Hollis Music Inc., New York',
     (1958, 1967), 'ambiguous', False),
    ('© 1936, 1954 Bourne Co.', (1936, 1954), 'ambiguous', False),
    ('© 1949,1952 Prestige Music', (1949, 1952), 'ambiguous', False),
    ('1850, based on the “Bridal Chorus” from Lohengrin, by Richard Wagner', (1850,), 'pre_cutoff', True),
    ("© 1939 Robbins Music Corporation, based on Maurice Ravel's Pavane pour une infante défunte",
     (1939,), 'post_cutoff', False),
    ('© 1930', (1930,), 'pre_cutoff', True),
    ('© 1931', (1931,), 'post_cutoff', False),
    # A stray number outside 1700..current year is not a year: the real year decides.
    ('© 1925 Mills Music Inc., 1619 Broadway, New York, N.Y.', (1925,), 'pre_cutoff', True),
    ('© 1935 Mills Music Inc., 1619 Broadway, New York, N.Y.', (1935,), 'post_cutoff', False),
    ('Trad., catalog 0815', (), 'no_year', False),
    ('© 1925, catalog 0815', (1925,), 'pre_cutoff', True),
    ('© 1935, catalog 0815', (1935,), 'post_cutoff', False),
    ('Plate 1699', (), 'no_year', False),
    ('© 1700', (1700,), 'pre_cutoff', True),
    ('© 2026', (2026,), 'post_cutoff', False),
    ('© 2027', (), 'no_year', False),
    ('© 1928, 1930', (1928, 1930), 'ambiguous', True),
    ('© 1928, 1928', (1928,), 'pre_cutoff', True),
    ('© 9999', (), 'no_year', False),
    ('© 1928, 9999', (1928,), 'pre_cutoff', True),
    ('Reference 119300', (), 'no_year', False),
])
def test_classification(raw, years, bucket, candidate):
    result = classify_copyright(raw, current_year=2026)
    assert result.years == years
    assert result.bucket == bucket
    assert result.candidate is candidate
    if bucket in {'ambiguous', 'no_year'}:
        assert result.reason
    if bucket == 'ambiguous':
        for year in years:
            assert str(year) in result.reason


def test_stray_numbers_are_named_in_the_reason_for_review():
    result = classify_copyright('© 1925 Mills Music Inc., 1619 Broadway', current_year=2026)
    assert '1619' in result.reason


def test_yearless_notice_with_a_stray_number_is_never_a_candidate_at_a_moving_cutoff():
    assert classify_copyright('Trad., catalog 0815', current_year=2026, cutoff=1930).candidate is False


def test_cutoff_stays_fixed_in_future_runs():
    assert classify_copyright('© 1931', current_year=2040).candidate is False


def test_extracts_actual_fields_without_comments_or_dates_from_other_fields():
    source = r'''
% headerTitle = "Commented title"
%{
headerCopyright = "© 1800"
%}
headerTitle = "A \"Quoted\" Song"
headerComposer = "Composer (1800–1850)"
headerPoet = "Poet (1850–1900)"
headerCopyright = "© 1937, 100% retained" % comment
'''
    headers = parse_headers(source)
    assert headers == {
        'headerTitle': r'A \"Quoted\" Song',
        'headerComposer': 'Composer (1800–1850)',
        'headerPoet': 'Poet (1850–1900)',
        'headerCopyright': '© 1937, 100% retained',
    }
    assert classify_copyright(headers['headerCopyright'], current_year=2026).years == (1937,)


def source(title='Song', copyright='© 1930', composer='Composer', poet='Poet'):
    text = f'headerTitle = "{title}"\nheaderComposer = "{composer}"\nheaderPoet = "{poet}"\n'
    return text if copyright is None else text + f'headerCopyright = "{copyright}"\n'


def test_groups_variants_with_stable_representative_and_excludes_delegate():
    rows = select_songs({
        'Core/Song - G.ly': source(composer='Later'),
        'Core/Song - C.ly': source(composer='First'),
        'Core/Song - both.ly': '%% included by major and minor key versions\nrefrainLyrics = {}',
    }, current_year=2026)
    assert len(rows) == 1
    row = rows[0]
    assert row.title == 'Song'
    assert row.source_paths == ('Core/Song - C.ly', 'Core/Song - G.ly')
    assert row.composer == 'First'
    assert row.poet == 'Poet'
    assert row.raw_copyright == '© 1930'
    assert row.years == (1930,)
    assert row.bucket == 'pre_cutoff'
    assert row.candidate is True


def test_missing_copyright_is_distinct_from_titleless_delegate():
    rows = select_songs({'song.ly': source(copyright=None), 'delegate.ly': 'refrainLyrics = {}'}, current_year=2026)
    assert len(rows) == 1
    assert rows[0].bucket == 'no_year'
    assert rows[0].candidate is False
    assert '(missing field)' in rows[0].reason


@pytest.mark.parametrize('other', ['© 1931', '', '© 1928, 1930'])
def test_disagreeing_file_classifications_are_excluded_even_if_all_numbers_are_old(other):
    rows = select_songs({'a.ly': source(copyright='© 1930'), 'b.ly': source(copyright=other)}, current_year=2026)
    row = rows[0]
    assert row.bucket == 'ambiguous'
    assert row.candidate is False
    for path in ('a.ly', 'b.ly'):
        assert path in row.reason
        assert path in row.raw_copyright
    assert '1930' in row.reason
    assert other in row.raw_copyright


def test_same_bucket_preserves_all_years_and_differing_raw_notices():
    row = select_songs({'b.ly': source(copyright='© 1925'), 'a.ly': source(copyright='© 1930')}, current_year=2026)[0]
    assert row.bucket == 'pre_cutoff'
    assert row.years == (1930, 1925)
    assert row.candidate is True
    assert row.raw_copyright == 'a.ly: © 1930\nb.ly: © 1925'


def test_all_ambiguous_variants_can_be_candidates_when_every_number_clears_cutoff():
    row = select_songs({'a.ly': source(copyright='© 1925, 1928'), 'b.ly': source(copyright='© 1925, 1928')}, current_year=2026)[0]
    assert row.bucket == 'ambiguous'
    assert row.candidate is True
    assert '1925' in row.reason and '1928' in row.reason


def test_tsv_round_trip_keeps_commas_quotes_tabs_newlines_and_notice():
    row = select_songs({'a.ly': source(copyright='© 1925, 1928'), 'b.ly': source(copyright='© 1920, 1928')}, current_year=2026)[0]
    row = replace(row, title='A, \"quoted\" title\twith tab', composer='Composer, Jr.')
    output = io.StringIO(newline='')
    write_tsv([row], output)
    output.seek(0)
    note = output.readline()
    assert 'not a legal determination' in note
    assert 'human review' in note
    result = list(csv.DictReader(output, delimiter='\t'))
    assert len(result) == 1
    assert result[0]['title'] == row.title
    assert result[0]['composer'] == 'Composer, Jr.'
    assert result[0]['raw_copyright'] == row.raw_copyright
    assert result[0]['source_paths'] == 'a.ly, b.ly'
    assert result[0]['extracted_years'] == '1925, 1928, 1920'
    assert result[0]['candidate'] == 'yes'


def script_fixture(tmp_path):
    repo = tmp_path / 'repo'
    (repo / 'tools').mkdir(parents=True)
    script = repo / 'tools' / 'select_public_domain_songs.py'
    shutil.copyfile(Path(__file__).with_name(script.name), script)
    core = repo / 'lilypond-data' / 'Core'
    core.mkdir(parents=True)
    (core / 'song.ly').write_text(source(), encoding='utf-8')
    (core / 'delegate.ly').write_text('refrainLyrics = {}', encoding='utf-8')
    return repo, script, core


def test_cli_uses_script_relative_defaults_and_scans_only_core(tmp_path):
    repo, script, core = script_fixture(tmp_path)
    (core.parent / 'Include').mkdir()
    (core.parent / 'Include' / 'not-a-song.ly').write_text(source('Infrastructure'), encoding='utf-8')
    before = {path: path.read_bytes() for path in core.rglob('*') if path.is_file()}
    result = subprocess.run([sys.executable, str(script)], cwd=tmp_path, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert 'pre_cutoff: 1' in result.stdout
    assert 'candidates: 1' in result.stdout
    assert 'skipped (no headerTitle): 1' in result.stdout
    report = repo / 'build' / 'public-domain-candidates.tsv'
    with report.open(encoding='utf-8', newline='') as handle:
        next(handle)
        rows = list(csv.DictReader(handle, delimiter='\t'))
    assert [row['title'] for row in rows] == ['Song']
    assert rows[0]['source_paths'] == 'lilypond-data/Core/song.ly'
    assert {path: path.read_bytes() for path in before} == before


def test_cli_accepts_custom_input_and_output(tmp_path):
    repo, script, _ = script_fixture(tmp_path)
    custom = tmp_path / 'fixture-core'
    custom.mkdir()
    (custom / 'other.ly').write_text(source('Other', '© 1931'), encoding='utf-8')
    result = subprocess.run([sys.executable, str(script), '--core-dir', str(custom), '--output', 'build/custom.tsv'],
                            cwd=repo, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert 'post_cutoff: 1' in result.stdout
    assert 'candidates: 0' in result.stdout
    assert (repo / 'build/custom.tsv').exists()


def test_cli_refuses_output_inside_sources(tmp_path):
    _, script, core = script_fixture(tmp_path)
    result = subprocess.run([sys.executable, str(script), '--output', str(core / 'report.tsv')],
                            cwd=tmp_path, capture_output=True, text=True)
    assert result.returncode != 0
    assert not (core / 'report.tsv').exists()


def test_cli_missing_core_is_error_not_empty_success(tmp_path):
    repo, script, _ = script_fixture(tmp_path)
    result = subprocess.run([sys.executable, str(script), '--core-dir', str(tmp_path / 'missing')],
                            cwd=tmp_path, capture_output=True, text=True)
    assert result.returncode != 0
    assert not (repo / 'build/public-domain-candidates.tsv').exists()
