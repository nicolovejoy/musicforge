"""Human-readable filenames for served/downloaded PDFs.

Mirrors frontend/src/utils/pdfFilenameLogic.ts: sanitize a title into a
filename by touching only the handful of characters filesystems actually
reject (`/ \\ : * ? " < > |` plus ASCII control characters), leaving
apostrophes, spaces, and accents alone — song identity is the title string
(CLAUDE.md), so the download name should read like the song.

Non-ASCII titles ("Água de Beber") need RFC 5987 `filename*=UTF-8''...`
extended notation: RFC 6266's plain `filename="..."` is Latin-1-only, and a
client that doesn't honor `filename*` needs an ASCII fallback rather than
mangled bytes — transliterated here the same way `_sort_key_title` (app.py)
already folds accents for sorting: NFD-decompose, then drop the combining
marks.
"""
import re
import unicodedata
from urllib.parse import quote

# Characters (or runs of them) that no common filesystem allows in a filename.
_RESERVED_CHARS = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')

# RFC 5987 attr-char set that must NOT be percent-encoded in filename*.
# (ALPHA / DIGIT are always left alone by urllib.parse.quote; this adds the
# rest of the permitted punctuation on top of quote's own unreserved set.)
_RFC5987_SAFE = "!#$&+-.^_`|~"


def sanitize_filename_part(text, fallback='Chart'):
    """Sanitize one filename component (no extension).

    Reserved characters become a single '-'; existing dashes are left alone.
    Falls back to `fallback` if the input is empty or sanitizes away to
    nothing (e.g. a title that was pure punctuation).
    """
    cleaned = _RESERVED_CHARS.sub('-', text or '')
    cleaned = re.sub(r'-{2,}', '-', cleaned)  # collapse doubled separators
    cleaned = cleaned.strip()
    cleaned = re.sub(r'^-+|-+$', '', cleaned)  # drop dangling edge dashes
    return cleaned or fallback


def _ascii_fallback(text):
    """Best-effort ASCII transliteration for the legacy `filename=` param."""
    stripped = unicodedata.normalize('NFD', text).encode('ascii', 'ignore').decode()
    stripped = stripped.replace('"', "'").replace('\\', '')
    return stripped or 'Chart'


def content_disposition(title, ext='pdf', disposition='inline', fallback='Chart'):
    """Build a full Content-Disposition header value for a PDF named after
    `title` — safe to hand straight to S3's `ResponseContentDisposition`
    presign param, or set directly on a proxied response's
    Content-Disposition header.

    Carries both a Latin-1-safe `filename=` fallback (ASCII-transliterated)
    and an RFC 5987 `filename*=UTF-8''...` for the exact title, so accented
    titles ('Água de Beber') survive on clients that honor the extended form
    and degrade gracefully (readable, just accent-stripped) on those that
    don't.
    """
    safe_title = sanitize_filename_part(title, fallback)
    ascii_name = _ascii_fallback(safe_title)
    encoded = quote(f'{safe_title}.{ext}', safe=_RFC5987_SAFE)
    return (
        f'{disposition}; filename="{ascii_name}.{ext}"; '
        f"filename*=UTF-8''{encoded}"
    )
