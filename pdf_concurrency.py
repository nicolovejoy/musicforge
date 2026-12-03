"""One per-process cap on native PDF work (LilyPond, PyMuPDF, WeasyPrint).

gunicorn runs gthread workers (2 workers x 4 threads), so several request
threads in one process can reach native PDF code at once. Everything that
compiles, rasterises or renders a PDF takes NATIVE_PDF_SEMAPHORE first.

Callers use the module attribute (`pdf_concurrency.NATIVE_PDF_SEMAPHORE`), never a
`from` import, so a test can patch it in one place.
"""
import threading

# 1 per worker process x 2 gunicorn workers = 2 machine-wide, the old sync-worker
# cap: LilyPond takes a few hundred MB per compile on a 1 GB machine, and PyMuPDF
# (not thread-safe) and WeasyPrint (Pango/cairo, not documented thread-safe) must
# not run concurrently inside one process.
MAX_CONCURRENT_NATIVE_PDF_WORK = 1
NATIVE_PDF_SEMAPHORE = threading.BoundedSemaphore(MAX_CONCURRENT_NATIVE_PDF_WORK)
