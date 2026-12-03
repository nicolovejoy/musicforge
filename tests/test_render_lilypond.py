"""POST /api/v2/render/lilypond — diskless Core compile (bundle redesign, Task 8).

The compile tests build a throwaway sources root under tmp_path (Core/ and
Generated/ empty, Include/ a symlink to the pinned checkout's Include/) so no
test ever writes into a lilypond-data directory. Set MF_LILYPOND_DATA_DIR to
point at a different checkout when the worktree's submodule is not initialised.
"""
import os
import shutil
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = ''

import app as app_module  # noqa: E402
from render_lilypond import (  # noqa: E402
    RENDER_TIMEOUT_ERROR, allowed_render_uids, extract_refrain_key, render_core_to_pdf_bytes,
)

ALLOWED_UID = 'allowed-uid'

PINNED = Path(os.environ.get('MF_LILYPOND_DATA_DIR') or Path(__file__).parent.parent / 'lilypond-data')
CORE = PINNED / 'Core' / '502 Blues - Ly Core - Am.ly'
needs_lilypond = pytest.mark.skipif(
    shutil.which('lilypond') is None or not CORE.exists(),
    reason='lilypond + lilypond-data needed')


@pytest.fixture
def sources_root(tmp_path):
    root = tmp_path / 'sources'
    (root / 'Core').mkdir(parents=True)
    (root / 'Generated').mkdir()
    (root / 'Include').symlink_to((PINNED / 'Include').resolve(), target_is_directory=True)
    return root


def _render(src, root, **kw):
    args = dict(concert_key='c', clef='treble', octave_offset=0, instrument='Standard Key', params=None)
    args.update(kw)
    return render_core_to_pdf_bytes(
        src, lilypond_data_dir=root,
        generate_wrapper_content=app_module.generate_wrapper_content,
        semaphore=app_module.pdf_concurrency.NATIVE_PDF_SEMAPHORE, **args)


def _leftovers(root):
    return sorted(p.name for d in ('Core', 'Generated') for p in (root / d).iterdir())


# --- pure helpers ---------------------------------------------------------

def test_allowed_render_uids():
    fallback = {'x', 'y'}
    assert allowed_render_uids(None, fallback) == frozenset({'x', 'y'})
    assert allowed_render_uids('', fallback) == frozenset({'x', 'y'})
    assert allowed_render_uids('  ,  ', fallback) == frozenset({'x', 'y'})
    assert allowed_render_uids('a, b ,,c', fallback) == frozenset({'a', 'b', 'c'})
    assert isinstance(allowed_render_uids('a', fallback), frozenset)


def test_extract_refrain_key_defaults_to_c():
    assert extract_refrain_key('headerTitle = "x"') == 'c'
    assert extract_refrain_key('refrainKey = ef') == 'ef'


def test_extract_refrain_key_caps_length():
    assert extract_refrain_key('refrainKey = ' + 'x' * 5000) == 'c'
    assert extract_refrain_key('refrainKey = abcdefgh\n') == 'abcdefgh'
    assert extract_refrain_key('refrainKey = abcdefghi\n') == 'c'


def test_module_valid_keys_match_app():
    import render_lilypond
    assert render_lilypond.VALID_KEYS == frozenset(app_module.VALID_KEYS)


def _capture_wrapper(monkeypatch, sources_root, src, **kw):
    """Run a render with LilyPond stubbed; return the wrapper's arguments."""
    import render_lilypond
    captured = {}

    def fake_wrapper(core_file, target_key, clef, **wkw):
        captured.update(key=target_key, **wkw)
        return app_module.generate_wrapper_content(core_file, target_key, clef, **wkw)

    def fake_run(cmd, cwd, **_):
        captured['wrapper_text'] = (Path(cwd) / cmd[-1]).read_text()
        (Path(cwd) / (cmd[cmd.index('-o') + 1] + '.pdf')).write_bytes(b'%PDF-fake')
        return MagicMock(stderr='', returncode=0)

    monkeypatch.setattr(render_lilypond.subprocess, 'run', fake_run)
    args = dict(concert_key=None, clef='treble', octave_offset=0, instrument='Standard Key', params=None)
    args.update(kw)
    pdf, err = render_core_to_pdf_bytes(
        src, lilypond_data_dir=sources_root, generate_wrapper_content=fake_wrapper,
        semaphore=app_module.pdf_concurrency.NATIVE_PDF_SEMAPHORE, **args)
    assert err is None and pdf == b'%PDF-fake'
    return captured


def test_refrain_key_outside_valid_keys_falls_back_to_c(sources_root, monkeypatch):
    for src in ('refrainKey = zz\n', 'refrainKey = ' + 'q' * 5000 + '\n', 'refrainKey = abc\n'):
        captured = _capture_wrapper(monkeypatch, sources_root, src)
        assert captured['key'] == 'c'
        assert 'whatKey = c\n' in captured['wrapper_text']
    assert _capture_wrapper(monkeypatch, sources_root, 'refrainKey = bf\n')['key'] == 'bf'
    # An explicit concert_key still wins.
    assert _capture_wrapper(monkeypatch, sources_root, 'refrainKey = zz\n', concert_key='ef')['key'] == 'ef'
    assert _leftovers(sources_root) == []


def test_transpose_key_failure_is_caught_and_cleaned_up(sources_root):
    def boom(key, instrument):
        raise RuntimeError('/secret/server/path exploded')

    pdf, err = render_core_to_pdf_bytes(
        'refrainKey = c\n', concert_key='c', clef='treble', octave_offset=0, instrument='Bb', params=None,
        lilypond_data_dir=sources_root, generate_wrapper_content=app_module.generate_wrapper_content,
        semaphore=app_module.pdf_concurrency.NATIVE_PDF_SEMAPHORE, transpose_key=boom)
    assert pdf is None and err == 'Rendering failed.'
    assert _leftovers(sources_root) == []


def test_unexpected_error_hides_details(sources_root, capsys):
    def bad_wrapper(*a, **k):
        raise OSError('/app/lilypond-data/Generated: permission denied')

    pdf, err = render_core_to_pdf_bytes(
        'refrainKey = c\n', concert_key='c', clef='treble', octave_offset=0, instrument='Standard Key',
        params=None, lilypond_data_dir=sources_root, generate_wrapper_content=bad_wrapper,
        semaphore=app_module.pdf_concurrency.NATIVE_PDF_SEMAPHORE)
    assert pdf is None and err == 'Rendering failed.'
    assert '/app/lilypond-data' not in err
    assert 'permission denied' in capsys.readouterr().err  # logged server-side


def test_escape_render_params():
    out = app_module._escape_render_params(
        {'lyricsLanguage': 'en" \\nothing #(system "x")', 'useSimpleChords': True,
         'singerPreset': 'Rosemary "Clooney"'})
    assert out['lyricsLanguage'] == 'en\\" \\\\nothing #(system \\"x\\")'
    assert out['useSimpleChords'] is True
    assert out['singerPreset'] == 'Rosemary "Clooney"'  # the wrapper escapes this one itself


def test_route_escapes_string_params_in_wrapper(sources_root, monkeypatch):
    import render_lilypond
    written = {}

    def fake_run(cmd, cwd, **_):
        written['text'] = (Path(cwd) / cmd[-1]).read_text()
        (Path(cwd) / (cmd[cmd.index('-o') + 1] + '.pdf')).write_bytes(b'%PDF-fake')
        return MagicMock(stderr='', returncode=0)

    monkeypatch.setattr(render_lilypond.subprocess, 'run', fake_run)
    monkeypatch.setattr(app_module, 'LILYPOND_DATA_DIR', sources_root)
    r = _post({'ly_source': 'refrainKey = c\n', 'params': {'lyricsLanguage': 'x" #(system "id") "'}})
    assert r.status_code == 200
    assert 'lyricsLanguage = "x\\" #(system \\"id\\") \\""\n' in written['text']


# --- compile --------------------------------------------------------------

@needs_lilypond
def test_renders_pinned_core_in_a_new_key(sources_root):
    pdf, err = _render(CORE.read_text(), sources_root, concert_key='c')
    assert err is None and pdf[:4] == b'%PDF'
    assert _leftovers(sources_root) == []


@needs_lilypond
def test_missing_refrainKey_renders_in_c(sources_root):
    src = CORE.read_text().replace('refrainKey = a', '')
    pdf, err = _render(src, sources_root, concert_key=None)
    assert err is None and pdf[:4] == b'%PDF'


@needs_lilypond
def test_bass_clef_octave_and_bb_instrument_render(sources_root):
    seen = []

    def transpose(key, instrument):
        seen.append((key, instrument))
        return app_module.concert_to_written(key, instrument)

    pdf, err = render_core_to_pdf_bytes(
        CORE.read_text(), concert_key='ef', clef='bass', octave_offset=-1, instrument='Bb',
        params=None, lilypond_data_dir=sources_root,
        generate_wrapper_content=app_module.generate_wrapper_content,
        semaphore=app_module.pdf_concurrency.NATIVE_PDF_SEMAPHORE, transpose_key=transpose)
    assert err is None and pdf[:4] == b'%PDF'
    assert seen == [('ef', 'Bb')]


@needs_lilypond
def test_lilypond_error_is_reported_and_cleaned_up(sources_root):
    pdf, err = _render('\\include "../Include/no-such-file.ily"\n', sources_root)
    assert pdf is None and err
    assert _leftovers(sources_root) == []


def test_wrapper_receives_rendition(sources_root, monkeypatch):
    """The wrapper carries key/clef/octave/instrument/params, and the Core is
    written under a request-scoped name; LilyPond itself is stubbed."""
    captured = {}

    def fake_wrapper(core_file, target_key, clef, instrument='', octave_offset=0, source='standard', params=None):
        captured.update(core_file=core_file, key=target_key, clef=clef, instrument=instrument,
                        octave=octave_offset, source=source, params=params)
        return '% wrapper'

    def fake_run(cmd, cwd, **kw):
        out = Path(cwd) / (cmd[cmd.index('-o') + 1] + '.pdf')
        captured['core_exists'] = (Path(cwd) / 'Core' / captured['core_file']).exists()
        out.write_bytes(b'%PDF-fake')
        return MagicMock(stderr='', returncode=0)

    import render_lilypond
    monkeypatch.setattr(render_lilypond.subprocess, 'run', fake_run)
    pdf, err = render_core_to_pdf_bytes(
        'refrainKey = g\n', concert_key=None, clef='bass', octave_offset=2, instrument='Eb',
        params={'useSimpleChords': True}, lilypond_data_dir=sources_root,
        generate_wrapper_content=fake_wrapper, semaphore=app_module.pdf_concurrency.NATIVE_PDF_SEMAPHORE,
        transpose_key=lambda k, i: f'{k}-{i}')
    assert err is None and pdf == b'%PDF-fake'
    assert captured['core_file'].startswith('_render-') and captured['core_file'].endswith(' - Ly Core - g.ly')
    assert captured['core_exists'] is True
    assert captured['key'] == 'g-Eb'
    assert (captured['clef'], captured['instrument'], captured['octave'], captured['source']) == ('bass', 'Eb', 2, 'standard')
    assert captured['params'] == {'useSimpleChords': True}
    assert _leftovers(sources_root) == []


def test_timeout_returns_timeout_error(sources_root, monkeypatch):
    import subprocess as sp
    import render_lilypond

    def fake_run(cmd, cwd, **kw):
        raise sp.TimeoutExpired(cmd, kw.get('timeout'))

    monkeypatch.setattr(render_lilypond.subprocess, 'run', fake_run)
    pdf, err = _render('refrainKey = c\n', sources_root)
    assert pdf is None and err == RENDER_TIMEOUT_ERROR
    assert _leftovers(sources_root) == []


# --- validation helper ----------------------------------------------------

def test_validate_render_request():
    v = app_module.validate_render_request
    args, err = v({'ly_source': 'x', 'concert_key': 'eb'})
    assert err and 'concert_key' in err  # API form is 'ef'
    args, err = v({'ly_source': 'x'})
    assert err is None
    assert args == {'ly_source': 'x', 'concert_key': None, 'clef': 'treble', 'octave_offset': 0,
                    'base_octave': 0, 'instrument': 'Standard Key', 'params': {}}
    args, err = v({'ly_source': 'x', 'concert_key': 'ef', 'clef': 'bass', 'octave_offset': -2,
                   'instrument': 'Bb', 'params': {'useSimpleChords': True}})
    assert err is None and args['concert_key'] == 'ef' and args['octave_offset'] == -2
    for bad in [None, {}, {'ly_source': ''}, {'ly_source': '   '}, {'ly_source': 3},
                {'ly_source': 'x', 'clef': 'alto'}, {'ly_source': 'x', 'octave_offset': 5},
                {'ly_source': 'x', 'octave_offset': 'up'}, {'ly_source': 'x', 'octave_offset': True},
                {'ly_source': 'x', 'instrument': 7}, {'ly_source': 'x', 'concert_key': 'Eb'},
                {'ly_source': 'x', 'params': []}, {'ly_source': 'x', 'params': {'nope': True}},
                {'ly_source': 'x', 'params': {'useSimpleChords': 'yes'}}]:
        _, err = v(bad)
        assert err, bad


def test_validate_render_request_accepts_a_layout_param():
    """#987: the layout variables are accepted render params."""
    args, err = app_module.validate_render_request(
        {'ly_source': 'x', 'params': {'noSectionBreaks': True}})
    assert err is None and args['params'] == {'noSectionBreaks': True}


def test_validate_render_request_base_octave():
    """#684: the catalog base octave the client looked up, -2..2, default 0."""
    v = app_module.validate_render_request
    args, err = v({'ly_source': 'x'})
    assert err is None and args['base_octave'] == 0
    for ok in (-2, -1, 0, 1, 2):
        args, err = v({'ly_source': 'x', 'base_octave': ok})
        assert err is None and args['base_octave'] == ok
        # A separate field: the user's octave is untouched by it.
        assert args['octave_offset'] == 0
    for bad in (3, -3, 10, 'up', '1', 1.0, 1.5, True, False, None, [1]):
        _, err = v({'ly_source': 'x', 'base_octave': bad})
        assert err and 'base_octave' in err, bad


# --- route ----------------------------------------------------------------

def _post(body, uid=ALLOWED_UID, token=True):
    client = app_module.app.test_client()
    mock_auth = MagicMock()
    mock_auth.verify_id_token.return_value = {'uid': uid}
    headers = {'Authorization': 'Bearer t'} if token else {}
    with patch.object(app_module, 'firebase_credentials_valid', True), \
         patch.object(app_module, 'firebase_auth', mock_auth), \
         patch.object(app_module, 'RENDER_LILYPOND_UIDS', frozenset({ALLOWED_UID})):
        return client.post('/api/v2/render/lilypond', json=body, headers=headers)


def test_route_requires_auth():
    assert _post({'ly_source': 'x'}, token=False).status_code == 401


def test_route_refuses_uid_not_in_allowlist(monkeypatch):
    called = []
    monkeypatch.setattr(app_module, 'render_core_to_pdf_bytes', lambda *a, **k: called.append(1))
    # Checked before validation: an empty body from a non-allowed uid is 403, not 400.
    for body in ({'ly_source': 'x'}, {}):
        r = _post(body, uid='someone-else')
        assert r.status_code == 403
        assert r.get_json() == {'error': 'LilyPond rendering is not enabled for this account yet.'}
    assert called == []


def test_app_allowlist_defaults_to_dashboard_uids():
    # The env var is unset in tests, so the module-level set is DASHBOARD_UIDS.
    if not (os.environ.get('RENDER_LILYPOND_UIDS') or '').strip():
        assert app_module.RENDER_LILYPOND_UIDS == frozenset(app_module.DASHBOARD_UIDS)


def test_route_validates():
    assert _post({}).status_code == 400
    assert _post({'ly_source': 'x', 'octave_offset': 5}).status_code == 400
    assert _post({'ly_source': 'x', 'clef': 'alto'}).status_code == 400


def test_route_maps_failures(monkeypatch):
    monkeypatch.setattr(app_module, 'render_core_to_pdf_bytes', lambda *a, **k: (None, 'error: boom'))
    r = _post({'ly_source': 'x'})
    assert r.status_code == 422 and r.get_json()['details'] == 'error: boom'
    monkeypatch.setattr(app_module, 'render_core_to_pdf_bytes', lambda *a, **k: (None, RENDER_TIMEOUT_ERROR))
    assert _post({'ly_source': 'x'}).status_code == 504


def test_route_returns_pdf_and_passes_rendition(monkeypatch):
    seen = {}

    def fake(src, **kw):
        seen.update(kw, src=src)
        return b'%PDF-ok', None

    monkeypatch.setattr(app_module, 'render_core_to_pdf_bytes', fake)
    r = _post({'ly_source': 'refrainKey = a', 'concert_key': 'ef', 'clef': 'bass', 'octave_offset': 1,
               'instrument': 'Bb'})
    assert r.status_code == 200 and r.mimetype == 'application/pdf' and r.data == b'%PDF-ok'
    assert (seen['src'], seen['concert_key'], seen['clef'], seen['octave_offset'], seen['instrument']) == \
        ('refrainKey = a', 'ef', 'bass', 1, 'Bb')
    assert seen['lilypond_data_dir'] == app_module.LILYPOND_DATA_DIR
    # Bb/Eb transpose concert -> written; anything else stays concert.
    assert seen['transpose_key']('ef', 'Bb') == 'f'
    assert seen['transpose_key']('ef', 'Standard Key') == 'ef'


@needs_lilypond
def test_route_end_to_end(sources_root, monkeypatch):
    monkeypatch.setattr(app_module, 'LILYPOND_DATA_DIR', sources_root)
    r = _post({'ly_source': CORE.read_text(), 'concert_key': 'c'})
    assert r.status_code == 200 and r.data[:4] == b'%PDF'


def _post_capturing_octave(monkeypatch, body):
    seen = {}

    def fake(src, **kw):
        seen.update(kw)
        return b'%PDF-ok', None

    monkeypatch.setattr(app_module, 'render_core_to_pdf_bytes', fake)
    r = _post(body)
    assert r.status_code == 200
    return seen['octave_offset']


def test_route_adds_base_octave_for_treble(monkeypatch):
    """#684: the catalog path's rule (app._compute_lilypond_cache_target):
    the base octave is added on top of the user's octave for treble clef."""
    assert _post_capturing_octave(monkeypatch, {'ly_source': 'x', 'octave_offset': 1, 'base_octave': 1}) == 2
    assert _post_capturing_octave(monkeypatch, {'ly_source': 'x', 'base_octave': -1}) == -1
    assert _post_capturing_octave(monkeypatch, {'ly_source': 'x', 'clef': 'treble', 'octave_offset': -1,
                                                'base_octave': 1}) == 0
    # Absent: today's behaviour, the user's octave alone.
    assert _post_capturing_octave(monkeypatch, {'ly_source': 'x', 'octave_offset': 1}) == 1


def test_route_ignores_base_octave_for_bass(monkeypatch):
    assert _post_capturing_octave(monkeypatch, {'ly_source': 'x', 'clef': 'bass', 'octave_offset': 1,
                                                'base_octave': 1}) == 1
    assert _post_capturing_octave(monkeypatch, {'ly_source': 'x', 'clef': 'bass', 'base_octave': -1}) == 0


def test_route_rejects_bad_base_octave(monkeypatch):
    called = []
    monkeypatch.setattr(app_module, 'render_core_to_pdf_bytes', lambda *a, **k: called.append(1))
    for bad in (3, 'up', True):
        assert _post({'ly_source': 'x', 'base_octave': bad}).status_code == 400
    assert called == []


def test_route_writes_base_octave_into_wrapper(sources_root, monkeypatch):
    """End to end through the real wrapper (LilyPond stubbed): a +1 base octave
    on a treble render writes the same `whatKey` line the catalog wrapper has."""
    import render_lilypond
    written = []

    def fake_run(cmd, cwd, **_):
        written.append((Path(cwd) / cmd[-1]).read_text())
        (Path(cwd) / (cmd[cmd.index('-o') + 1] + '.pdf')).write_bytes(b'%PDF-fake')
        return MagicMock(stderr='', returncode=0)

    monkeypatch.setattr(render_lilypond.subprocess, 'run', fake_run)
    monkeypatch.setattr(app_module, 'LILYPOND_DATA_DIR', sources_root)
    assert _post({'ly_source': 'refrainKey = c\n', 'concert_key': 'c', 'base_octave': 1}).status_code == 200
    assert _post({'ly_source': 'refrainKey = c\n', 'concert_key': 'c'}).status_code == 200
    assert "whatKey = c'\n" in written[0]
    assert 'whatKey = c\n' in written[1]
    assert _leftovers(sources_root) == []


def test_route_names_a_hand_chosen_chord_set_in_the_subtitle(sources_root, monkeypatch):
    """#232: the ly_source route reads the default chord set from the Core's own
    Customizer list; a non-default one is named in the subtitle, the default is not."""
    import render_lilypond
    written = []

    def fake_run(cmd, cwd, **_):
        written.append((Path(cwd) / cmd[-1]).read_text())
        (Path(cwd) / (cmd[cmd.index('-o') + 1] + '.pdf')).write_bytes(b'%PDF-fake')
        return MagicMock(stderr='', returncode=0)

    monkeypatch.setattr(render_lilypond.subprocess, 'run', fake_run)
    monkeypatch.setattr(app_module, 'LILYPOND_DATA_DIR', sources_root)
    core = '%{\n"Customizer": { "choices": { "alternateChords": [ "hlrb", "billevans" ] } }\n%}\nrefrainKey = c\n'
    assert _post({'ly_source': core, 'params': {'alternateChords': 'billevans'}}).status_code == 200
    assert _post({'ly_source': core, 'params': {'alternateChords': 'hlrb'}}).status_code == 200
    assert 'subtitle = "Bill Evans Chords"\n' in written[0]
    assert 'subtitle = ""\n' in written[1]
    # The page-number line rides along (#1020), inert until Eric's guard.
    assert 'printPageNumbers = ##t\n' in written[0]
