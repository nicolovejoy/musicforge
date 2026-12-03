"""One stored form for a UTC timestamp string, shared by app.py and build_catalog.py (#882).

`iso_utc_ms` writes what JS `Date.toISOString()` writes ('2026-11-06T17:00:00.000Z'),
so stamps from the catalog build, the catalog sync, a publish and a client sort
correctly as plain strings. `parse_iso_utc` reads any ISO 8601 string back.
"""
from datetime import datetime, timezone


def iso_utc_ms(dt):
    """`dt` (timezone-aware) as UTC with milliseconds and a trailing Z."""
    dt = dt.astimezone(timezone.utc)
    return dt.strftime('%Y-%m-%dT%H:%M:%S.') + f'{dt.microsecond // 1000:03d}Z'


def parse_iso_utc(value):
    """An ISO 8601 string as an aware datetime, or None when it is not one.

    Accepts a trailing Z (Python 3.10's fromisoformat does not) and reads a
    naive time as UTC.
    """
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith('Z'):
        text = text[:-1] + '+00:00'
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
