"""Pytest configuration and fixtures.

Handles the weasyprint import issue on machines without its system C library
dependencies (libgobject-2.0, etc.). The issue: app.py imports chart_to_pdf,
which tries to import weasyprint. On macOS without the GTK stack, the import
fails with OSError ("cannot load library 'libgobject-2.0-0'"). The
except ImportError in chart_to_pdf.py doesn't catch OSError, so the failure
propagates. This conftest proactively mocks weasyprint at pytest startup time,
before test collection, so app.py can import cleanly.
"""
import sys
from unittest.mock import MagicMock

# Check if weasyprint's C libraries are available; if not (OSError on load),
# mock it before anything else imports it.
if 'weasyprint' not in sys.modules:
    try:
        import weasyprint  # noqa: F401
    except (ImportError, OSError):
        # OSError = system libs missing (libgobject-2.0, etc.)
        # ImportError = package not installed
        sys.modules['weasyprint'] = MagicMock()
