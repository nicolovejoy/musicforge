"""
Generate a PDF from a songwriter chord chart using WeasyPrint.

HTML -> WeasyPrint -> PDF bytes. The caller stores them.
"""

import pdf_concurrency

from chart_to_lilypond import parse_chart
from chart_to_html import chart_to_html

try:
    import weasyprint
    WEASYPRINT_AVAILABLE = True
except ImportError:
    weasyprint = None
    WEASYPRINT_AVAILABLE = False


def chart_content_to_pdf_bytes(content, created_at=None, updated_at=None):
    """
    Convert raw chart text to PDF bytes (no upload).
    Useful for the save-to-catalog flow where we handle S3 separately.

    Returns:
        (pdf_bytes, parsed_chart, error) tuple
    """
    if not WEASYPRINT_AVAILABLE:
        return None, None, 'WeasyPrint not installed'

    parsed = parse_chart(content)
    html = chart_to_html(parsed, created_at=created_at, updated_at=updated_at)

    try:
        with pdf_concurrency.NATIVE_PDF_SEMAPHORE:
            pdf_bytes = weasyprint.HTML(string=html).write_pdf()
        return pdf_bytes, parsed, None
    except Exception as e:
        return None, parsed, f'PDF generation failed: {e}'
