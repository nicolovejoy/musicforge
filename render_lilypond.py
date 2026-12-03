"""Diskless compile of a client-supplied LilyPond Core file (bundle redesign).

`POST /api/v2/render/lilypond` hands the Core file of a Drive-held `lilypond`
chart (one of Eric's `Core/<Title> - Ly Core - <Key>.ly` files, carried in a
bundle) to `render_core_to_pdf_bytes`, which compiles it against the server's
own pinned `Include/` and returns PDF bytes. Nothing is written to S3 or
Firestore; the request-scoped Core, wrapper, PDF and MIDI are deleted before
the call returns.

The rendition (key, clef, octave, instrument, params) is carried through the
generated wrapper.

The Core is written into `<sources root>/Core/` so Eric's `\\include
"../Include/lead-sheets.ily"` resolves against the server's Include/, and the
wrapper into `<sources root>/Generated/`, where it includes `../Core/<file>`
exactly as catalog renders do (source='standard').
"""

import re
import subprocess
import sys
import traceback
import uuid
from pathlib import Path

# At most 8 word characters, and nothing word-like after: a longer token is
# not a key, so it falls back to 'c' (it also lands in a temp filename).
REFRAIN_KEY_RE = re.compile(r'refrainKey\s*=\s*(\w{1,8})(?!\w)')

# Same set as app.VALID_KEYS (a test pins the two together). A refrainKey
# outside it never reaches the wrapper's `whatKey = ...` line.
VALID_KEYS = frozenset({'c', 'cs', 'df', 'd', 'ds', 'ef', 'e', 'f', 'fs', 'gf', 'g', 'gs',
                        'af', 'a', 'as', 'bf', 'b'})

# Returned instead of the exception text for unexpected failures (disk,
# encoding, wrapper generation): str(e) can carry server paths.
RENDER_FAILED_ERROR = 'Rendering failed.'

# Returned as the error string when LilyPond runs past its timeout, so the
# route can answer 504 instead of 422.
RENDER_TIMEOUT_ERROR = 'LilyPond compilation timed out'

TEMP_PREFIX = '_render-'


def allowed_render_uids(env_value, fallback) -> frozenset:
    """UIDs allowed to use the render route.

    `env_value` is RENDER_LILYPOND_UIDS (comma-separated, whitespace
    tolerated); unset, empty or only separators -> `fallback`. LilyPond source
    can run Scheme, so the route stays allowlisted until a sandbox is ruled.
    """
    uids = frozenset(part.strip() for part in (env_value or '').split(',') if part.strip())
    return uids or frozenset(fallback)


def extract_refrain_key(ly_source: str) -> str:
    """The Core file's own key (`refrainKey = a`), or 'c' when it names none
    or the token is longer than 8 word characters."""
    match = REFRAIN_KEY_RE.search(ly_source or '')
    return match.group(1) if match else 'c'


def _error_summary(stderr: str) -> str:
    lines = [line.strip() for line in (stderr or '').split('\n') if 'error:' in line.lower()][:5]
    return '\n'.join(lines) if lines else 'Compilation failed'


def render_core_to_pdf_bytes(ly_source: str, *, concert_key, clef: str, octave_offset: int,
                             instrument: str, params, lilypond_data_dir: Path,
                             generate_wrapper_content, semaphore, timeout_s: int = 60,
                             transpose_key=None):
    """Compile one Core file in the requested rendition.

    Returns `(pdf_bytes, None)` on success or `(None, error_message)`;
    `error_message == RENDER_TIMEOUT_ERROR` when LilyPond timed out.

    `concert_key` is the API-form key ('ef'), or None for the Core's own
    `refrainKey`. `transpose_key(key, instrument) -> key`, when given, turns
    that concert key into the written key for a transposing instrument (the
    route passes app.concert_to_written for Bb/Eb); the wrapper's `instrument`
    argument alone does not transpose.
    """
    root = Path(lilypond_data_dir)
    request_id = uuid.uuid4().hex[:8]
    file_base = f'{TEMP_PREFIX}{request_id}'

    refrain_key = extract_refrain_key(ly_source)

    core_dir = root / 'Core'
    generated_dir = root / 'Generated'
    core_filename = f'{file_base} - Ly Core - {refrain_key}.ly'
    core_path = core_dir / core_filename
    wrapper_path = generated_dir / f'{file_base}.ly'
    outputs = [generated_dir / f'{file_base}.{ext}' for ext in ('pdf', 'midi', 'mid')]

    try:
        target_key = concert_key or (refrain_key if refrain_key in VALID_KEYS else 'c')
        if transpose_key is not None:
            target_key = transpose_key(target_key, instrument)

        # Catalog renders add a per-song base octave (`whatkey_octave`, treble
        # clef + standard source only; app._compute_lilypond_cache_target).
        # build_catalog.extract_whatkey_octave reads it from the `whatKey = c'`
        # line of Eric's static wrapper in Wrappers/, not from the Core file, so a
        # Core alone cannot carry it: 12 of 841 catalog songs are nonzero
        # (8 at +1, 4 at -1). #684: the client looks it up in its catalog by
        # chartId and sends it as `base_octave`; the route has already added it
        # into `octave_offset` here (treble only).
        core_dir.mkdir(parents=True, exist_ok=True)
        generated_dir.mkdir(parents=True, exist_ok=True)
        core_path.write_text(ly_source)
        wrapper_path.write_text(generate_wrapper_content(
            core_filename, target_key, clef, instrument=instrument,
            octave_offset=octave_offset, source='standard', params=params))

        with semaphore:
            result = subprocess.run(
                ['lilypond', '-dno-point-and-click',
                 '-o', f'Generated/{file_base}', f'Generated/{file_base}.ly'],
                cwd=str(root), capture_output=True, text=True, timeout=timeout_s)

        pdf_path = outputs[0]
        if not pdf_path.exists():
            return None, _error_summary(result.stderr)
        return pdf_path.read_bytes(), None
    except subprocess.TimeoutExpired:
        return None, RENDER_TIMEOUT_ERROR
    except Exception:  # disk, encoding, wrapper generation
        print(f'⚠️  render_lilypond {file_base} failed:', file=sys.stderr)
        traceback.print_exc()
        return None, RENDER_FAILED_ERROR
    finally:
        for path in (core_path, wrapper_path, *outputs):
            path.unlink(missing_ok=True)
