"""
Song format registry — single source of truth for format capabilities.

Each song has a format that describes what it is. Format determines capabilities;
rendering and caching are infrastructure concerns handled uniformly by the
generate endpoint.

TypeScript mirror: frontend/src/types/songFormat.ts (keep in sync manually).
"""

SONG_FORMATS = {
    'standard':   {'transposable': True,  'hasParams': True,  'editable': False, 'userOwned': False},
    'custom':     {'transposable': True,  'hasParams': True,  'editable': False, 'userOwned': True},
    'barstock':   {'transposable': True,  'hasParams': False, 'editable': True,  'userOwned': True},
    'pdf-upload': {'transposable': False, 'hasParams': False, 'editable': False, 'userOwned': True},
}

# Map legacy source values to format names
SOURCE_TO_FORMAT = {
    'standard': 'standard',
    'custom': 'custom',
    'weasyprint': 'barstock',
}


def get_capabilities(fmt):
    """Return capabilities dict for a format. Falls back to standard."""
    return SONG_FORMATS.get(fmt, SONG_FORMATS['standard'])


def is_user_owned(fmt):
    """Whether songs of this format belong to a specific user."""
    return get_capabilities(fmt).get('userOwned', False)


def is_transposable(fmt):
    """Whether songs of this format support transposition."""
    return get_capabilities(fmt).get('transposable', False)


def is_editable(fmt):
    """Whether songs of this format can be edited in the songwriter."""
    return get_capabilities(fmt).get('editable', False)


def has_params(fmt):
    """Whether songs of this format support wrapper parameters."""
    return get_capabilities(fmt).get('hasParams', False)
