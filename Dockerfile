# Jazz Picker - Production Dockerfile
# Serves catalog, S3 presigned URLs, and dynamic LilyPond PDF generation
FROM python:3.11-slim

# Set working directory
WORKDIR /app

# Install system dependencies: LilyPond + WeasyPrint runtime (pango, cairo, fontconfig)
RUN apt-get update && apt-get install -y \
    --no-install-recommends \
    curl \
    libpango-1.0-0 \
    libpangocairo-1.0-0 \
    libcairo2 \
    libgdk-pixbuf-2.0-0 \
    libffi-dev \
    fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && curl -L https://gitlab.com/lilypond/lilypond/-/releases/v2.26.0/downloads/lilypond-2.26.0-linux-x86_64.tar.gz | tar xz -C /opt \
    && ln -s /opt/lilypond-2.26.0/bin/lilypond /usr/local/bin/lilypond

# Copy requirements first (for better caching)
COPY requirements.txt .

# Install Python dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY app.py .
COPY db.py .
COPY chart_ids.py .
COPY utc_stamp.py .
COPY format_registry.py .
COPY crop_detector.py .
# chart_to_lilypond.py is the barstock PARSER (parse_chart); the LilyPond
# render half moved to attic/ on 2026-08-07 and is not shipped. chord_converter
# is no longer copied — nothing in the image imports it now that the renderer is
# gone (its one live consumer, tools/docx_to_barstock_qa.py, runs on a laptop).
COPY chart_to_lilypond.py .
COPY barstock_corpus.py .
COPY chart_to_html.py .
COPY chart_to_pdf.py .
COPY transpose_chart.py .
COPY pdf_filename.py .
COPY band_ops.py .
# The catalog sync (chart-options registry reader, publishedSongs row sync, catalogMeta doc), imported by app.py and tools/sync_catalog.py.
COPY catalog_sync.py .
COPY jazz_slug.py .
COPY drive_oauth.py .
# Per-process cap on native PDF work, imported by app.py and chart_to_pdf.py.
COPY pdf_concurrency.py .
# Deadlines on Firestore and S3 calls (#632), imported by app.py, band_ops.py
# and drive_oauth.py.
COPY outbound_timeouts.py .
# Server settings and the response-write deadline (#846), read by the CMD below.
COPY gunicorn.conf.py .
# Resolves the chart-sources root. In this image /app/lilypond-data has no .git
# (only the two Wrappers JSON files copied below), so it resolves to
# `lilypond-data` — unchanged behaviour. See lilypond_sources.py.
COPY lilypond_sources.py .
# Clef + key at the top of every page: the pass-decision module app.py imports,
# and the LilyPond include it hands to every compile via -dinclude-settings.
# app.py resolves the include as <app.py dir>/lilypond/page-start-clef-key.ily.
COPY page_start_passes.py .
# Diskless Core compile behind POST /api/v2/render/lilypond (bundle charts).
COPY render_lilypond.py .
COPY lilypond/page-start-clef-key.ily /app/lilypond/page-start-clef-key.ily

# Guard against "new local module, forgot to add a COPY line" (the exact
# failure that took prod down 2026-08-09: pdf_filename.py existed in the repo
# and app.py imported it, but no COPY line shipped it — gunicorn crash-looped
# on boot with ModuleNotFoundError). This statically parses app.py's imports
# and confirms every local (non-pip) name has a matching .py file right here,
# turning a missing COPY line into a build failure instead of a runtime one.
# It never executes app.py, so it needs no S3 credentials, catalog.db, or
# network access.
RUN python3 -c "import ast, sys, os, importlib.util; tree = ast.parse(open('app.py').read()); names = {n.name.split('.')[0] for node in ast.walk(tree) if isinstance(node, ast.Import) for n in node.names} | {node.module.split('.')[0] for node in ast.walk(tree) if isinstance(node, ast.ImportFrom) and node.module and node.level == 0}; missing = sorted(n for n in names if not os.path.exists(n + '.py') and importlib.util.find_spec(n) is None); sys.exit('Missing local modules referenced by app.py (add a COPY line): ' + ', '.join(missing)) if missing else print('OK: every app.py import resolves (installed package or local .py file)')"

# Note: Core + Include are downloaded from S3 at runtime (init_lilypond_sources)

# Copy custom charts Core files
COPY custom-charts/Core /app/custom-charts/Core

# Note: catalog.db will be downloaded from S3 on startup
# Per-song wrapper .ly files are generated dynamically at request time.
# But the chart-options registry JSON (options.json + choices.json) is static
# reference data — ship it with the image so /api/v2/chart-options-registry
# returns Eric's authoritative descriptions instead of the bundled fallback.
# Fixes #48.
COPY lilypond-data/Wrappers/options.json /app/lilypond-data/Wrappers/options.json
COPY lilypond-data/Wrappers/choices.json /app/lilypond-data/Wrappers/choices.json

# Create directories for generated files and cache
RUN mkdir -p /app/cache/pdfs /app/lilypond-data/Generated /app/custom-charts/Generated

# Expose Flask port
EXPOSE 5001

# Server settings, and the deadline on every response write (#846), live in
# gunicorn.conf.py.
CMD ["gunicorn", "-c", "gunicorn.conf.py", "app:app"]
