#!/usr/bin/env python3
"""
Jazz Picker - A web interface for browsing Eric's lilypond lead sheets.
"""

from flask import Flask, Response, jsonify, request, send_from_directory, make_response, g
from flask_cors import CORS
import subprocess
import os
import sys
import socket
from pathlib import Path
from functools import partial, wraps
from botocore.exceptions import ClientError
import hashlib
import threading
import time
from typing import NamedTuple, Optional

import unicodedata
import db  # SQLite database module
import pdf_concurrency  # per-process cap on LilyPond / PyMuPDF / WeasyPrint work
from format_registry import SOURCE_TO_FORMAT
from pdf_filename import content_disposition
import json
import uuid
import re as re_module
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from urllib.parse import quote as url_quote

# Firebase Admin SDK (optional - for token verification and Firestore)
try:
    import firebase_admin
    from firebase_admin import auth as firebase_auth
    from firebase_admin import firestore as firebase_firestore
    FIREBASE_AVAILABLE = True
except ImportError:
    firebase_admin = None
    firebase_auth = None
    firebase_firestore = None
    FIREBASE_AVAILABLE = False
    print("⚠️  firebase-admin not installed - token verification disabled")

# Stable references to the token-verification exception classes, captured at
# import time. verify_firebase_token/require_firebase_auth must not do
# `except firebase_auth.InvalidIdTokenError` — tests (and any future code)
# that swap out the module-level `firebase_auth` for a mock would replace
# these attributes too, and `except <MagicMock attribute>` raises TypeError
# ("catching classes that do not inherit from BaseException") instead of
# matching, turning an invalid-token 401 into a 500.
_FirebaseInvalidIdTokenError = firebase_auth.InvalidIdTokenError if firebase_auth else Exception
_FirebaseExpiredIdTokenError = firebase_auth.ExpiredIdTokenError if firebase_auth else Exception
# Same reason: the admin render switch looks its target up with get_user.
_FirebaseUserNotFoundError = firebase_auth.UserNotFoundError if firebase_auth else LookupError

# Barstock chart parser (songwriter metadata path, app.py:2303).
# `chart_to_lilypond` and `generate_core_file` used to be imported here too and
# were never called; both now live in attic/chart_to_lilypond_render.py.
from chart_to_lilypond import parse_chart

# Cross-user band operations (#427) — evict / transfer / disband run here
# because they write data the caller does not own
from band_ops import (BandOpError, evict_member, transfer_ownership, disband_band,
                      lookup_band, join_band, leave_band, create_band, unshare_preview)
import catalog_sync
from catalog_sync import (WRAPPERS_PATH, _FALLBACK_CHART_OPTIONS_REGISTRY, _enrich_registry,
                          load_chart_options_registry, registry_toggle_params,
                          firestore_song_from_catalog, synced_first_published)
from drive_oauth import register_drive_oauth_routes
from chart_ids import mint_owned_chart_id
from barstock_corpus import mint_song_id, write_barstock_corpus
from utc_stamp import iso_utc_ms, parse_iso_utc
from outbound_timeouts import (FIRESTORE_READ, FIRESTORE_STREAM, FIRESTORE_WRITE,
                               OUTBOUND_TIMEOUT_ERRORS, make_s3_client, outbound_timeout_cause)

# Where Eric's Core/Include land at runtime, and where LilyPond compiles from.
# Production resolves to plain `lilypond-data` exactly as before; a laptop, where
# that path is the git submodule, resolves to an ignored scratch dir instead.
from lilypond_sources import (
    PINNED_SOURCES_DIR, LOCAL_SOURCES_DIR,
    etag_marker_path, is_git_checkout, resolve_sources_root, seed_sources_root,
)

# Clef + key signature at the top of every page (Lane A): the pure pass
# decisions; the subprocess loop is compile_lilypond_with_page_starts below.
import page_start_passes
from render_lilypond import render_core_to_pdf_bytes, RENDER_TIMEOUT_ERROR, allowed_render_uids

# WeasyPrint PDF generation for songwriter chord charts (no notation)
from chart_to_pdf import chart_content_to_pdf_bytes, WEASYPRINT_AVAILABLE

# BarStock chord transposition (Python port of frontend transposeContent)
from transpose_chart import (
    transpose_content, lily_to_display, display_to_lily,
    normalize_lily_key, normalize_concert_key,
)

# Crop detector is optional - may not be available in all environments
# Note: This try/except may be cruft now that Dockerfile includes crop_detector.py
# Kept for defensive coding in case of future deployment issues
try:
    from crop_detector import detect_bounds
    CROP_DETECTION_AVAILABLE = True
except ImportError:
    detect_bounds = None
    CROP_DETECTION_AVAILABLE = False
    print("⚠️  crop_detector not available - crop detection disabled")

app = Flask(__name__)
# Largest legitimate request body is a songwriter chart (tens of KB of text);
# cap well above that so oversized uploads get a 413 instead of hitting S3/Firestore.
app.config['MAX_CONTENT_LENGTH'] = 2 * 1024 * 1024

# Enable CORS for frontend domains
CORS(app, resources={r"/*": {"origins": "*"}})

# Constants for validation
MAX_LIMIT = 200

# Database
DB_FILE = 'catalog.db'
S3_DB_KEY = 'catalog.db'

CACHE_DIR = Path('cache/pdfs')

# S3 Configuration
S3_BUCKET = os.getenv('S3_BUCKET_NAME', 'musicforge-pdfs')
S3_CUSTOM_BUCKET = os.getenv('S3_CUSTOM_BUCKET_NAME', 'musicforge-custom-pdfs')
S3_REGION = os.getenv('S3_REGION', 'us-east-1')
USE_S3 = os.getenv('USE_S3', 'true').lower() == 'true'

# Custom charts directory
CUSTOM_CHARTS_DIR = Path('custom-charts')

# Initialize S3 client if enabled
s3_client = None
if USE_S3:
    try:
        s3_client = make_s3_client(region_name=S3_REGION)
        print(f"✅ S3 client initialized (bucket: {S3_BUCKET}, region: {S3_REGION})")
    except Exception as e:
        print(f"⚠️  Warning: Could not initialize S3 client: {e}")
        print("   PDFs will be served from local cache/Dropbox only")
        s3_client = None

# Create cache directory on startup
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def log_generate(**fields):
    """Emit one structured log line per /generate request for cache hit-rate analysis.

    Grep on Fly with: `fly logs -a musicforge-api | grep '^GENERATE_LOG '`.
    Feeds future pre-warm tooling — see docs/archive.md.
    """
    print(f"GENERATE_LOG {json.dumps(fields, default=str, sort_keys=True)}", flush=True)


def log_event(event, level='info', **fields):
    """Emit a structured EVENT line for ad-hoc signals (Stage 4+).

    Grep on Fly with: `fly logs -a musicforge-api | grep '^EVENT polarity_normalized'`.
    Each event gets a stable name so counts feed dashboards and cleanup triggers
    (e.g. polarity_normalized hits 0 → delete the showLyrics normalizer).
    """
    payload = {'event': event, 'level': level, **fields}
    print(f"EVENT {event} {json.dumps(payload, default=str, sort_keys=True)}", flush=True)


@app.after_request
def _log_generate_request(response):
    if request.path != '/api/v2/generate' or request.method != 'POST':
        return response
    try:
        body = request.get_json(silent=True) or {}
        data = response.get_json(silent=True) or {}
        fields = dict(
            title=body.get('song'),
            key=(body.get('concert_key') or '').lower(),
            transposition=body.get('transposition'),
            clef=body.get('clef'),
            octave=data.get('octave_offset'),
            cached=data.get('cached'),
            ms=data.get('generation_time_ms'),
            status=response.status_code,
        )
        # Without the body, every failure looks the same in the logs: a bare
        # status code. That is how the concurrent-compile race hid — the losing
        # worker returned 500 "LilyPond compilation failed" with no reason
        # recorded anywhere, indistinguishable from a 400 or a timeout.
        # Values are truncated so the line stays one greppable JSON record.
        if response.status_code >= 400:
            error = data.get('error')
            details = data.get('details')
            if error:
                fields['error'] = str(error)[:200]
            if details:
                fields['details'] = str(details)[:500]
            if not error and not details:
                fields['error'] = (response.get_data(as_text=True) or '')[:200]
        log_generate(**fields)
    except Exception:
        pass  # never let logging break the response
    return response


# Firebase Admin initialization (optional - for token verification)
# Note: Token verification requires GOOGLE_APPLICATION_CREDENTIALS env var to be set
# On Fly.io without GCP credentials, we skip Firebase entirely to avoid repeated errors
FIREBASE_PROJECT_ID = os.getenv('FIREBASE_PROJECT_ID', 'jazz-picker')
GOOGLE_CREDS_PATH = os.getenv('GOOGLE_APPLICATION_CREDENTIALS', '')
firebase_app = None
firebase_credentials_valid = False  # Track if we can actually verify tokens

# Only initialize Firebase if credentials are explicitly configured
# Support GOOGLE_CREDENTIALS_JSON env var (for Fly.io where we can't mount files)
GOOGLE_CREDS_JSON = os.getenv('GOOGLE_CREDENTIALS_JSON', '')
if FIREBASE_AVAILABLE and GOOGLE_CREDS_JSON and not GOOGLE_CREDS_PATH:
    import tempfile
    try:
        # Write JSON to temp file and point GOOGLE_APPLICATION_CREDENTIALS at it
        creds_file = tempfile.NamedTemporaryFile(mode='w', suffix='.json', delete=False)
        creds_file.write(GOOGLE_CREDS_JSON)
        creds_file.close()
        os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = creds_file.name
        GOOGLE_CREDS_PATH = creds_file.name
    except Exception as e:
        print(f"⚠️  Failed to write credentials from GOOGLE_CREDENTIALS_JSON: {e}")

if FIREBASE_AVAILABLE and GOOGLE_CREDS_PATH:
    try:
        firebase_app = firebase_admin.initialize_app(options={
            'projectId': FIREBASE_PROJECT_ID
        })
        firebase_credentials_valid = True
        print(f"✅ Firebase Admin initialized (project: {FIREBASE_PROJECT_ID})")
    except Exception as e:
        print(f"⚠️  Firebase Admin init failed: {e}")
        print("   Token verification disabled")
elif FIREBASE_AVAILABLE:
    print("ℹ️  Firebase Admin available but GOOGLE_APPLICATION_CREDENTIALS not set - token verification disabled")

# Firestore client (for publishedSongs collection)
firestore_db = None
if firebase_app and firebase_firestore:
    try:
        firestore_db = firebase_firestore.client()
        print(f"✅ Firestore client initialized")
    except Exception as e:
        print(f"⚠️  Firestore client init failed: {e}")

# Basic Auth Configuration
BASIC_AUTH_USERNAME = os.getenv('BASIC_AUTH_USERNAME', 'admin')
BASIC_AUTH_PASSWORD = os.getenv('BASIC_AUTH_PASSWORD', 'changeme')
REQUIRE_AUTH = os.getenv('REQUIRE_AUTH', 'false').lower() == 'true'


def check_auth(username, password):
    """Check if username/password combination is valid."""
    return username == BASIC_AUTH_USERNAME and password == BASIC_AUTH_PASSWORD


def authenticate():
    """Send 401 response that enables basic auth."""
    return jsonify({'error': 'Authentication required'}), 401, {
        'WWW-Authenticate': 'Basic realm="Jazz Picker API"'
    }


def requires_auth(f):
    """Decorator to require basic auth for a route."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if not REQUIRE_AUTH:
            return f(*args, **kwargs)
        auth = request.authorization
        if not auth or not check_auth(auth.username, auth.password):
            return authenticate()
        return f(*args, **kwargs)
    return decorated


def verify_firebase_token(f):
    """
    Decorator to verify Firebase ID tokens (optional auth).

    - If valid token: sets g.firebase_uid and g.firebase_user
    - If no/invalid token: g.firebase_uid = None (allows unauthenticated)
    - Never blocks requests (iOS compatibility)
    - Skips verification entirely if credentials aren't configured
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        g.firebase_uid = None
        g.firebase_user = None

        # Skip if Firebase credentials aren't available (avoids repeated failures)
        if not firebase_credentials_valid:
            return f(*args, **kwargs)

        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            return f(*args, **kwargs)

        token = auth_header[7:]  # Strip "Bearer "

        try:
            decoded = firebase_auth.verify_id_token(token)
            g.firebase_uid = decoded['uid']
            g.firebase_user = decoded  # Contains email, name, etc.
        except _FirebaseInvalidIdTokenError:
            print("⚠️  Invalid Firebase token")
        except _FirebaseExpiredIdTokenError:
            print("⚠️  Expired Firebase token")
        except Exception as e:
            print(f"⚠️  Token verification failed: {e}")

        return f(*args, **kwargs)
    return decorated


def require_firebase_auth(f):
    """
    Hard-auth sibling of verify_firebase_token: same token handling, but a
    missing or invalid token is a 401 instead of a pass-through. Used by the
    band endpoints (#427), which act on OTHER users' data and must know who
    is asking. Keep verify_firebase_token for the optional-auth routes.
    """
    @wraps(f)
    @verify_firebase_token
    def decorated(*args, **kwargs):
        if not g.firebase_uid:
            return jsonify({'error': 'Authentication required'}), 401
        return f(*args, **kwargs)
    return decorated


# Drive OAuth routes need the hard Firebase-auth decorator above. The lambda
# resolves the module global at request time so tests and startup can replace a
# missing Firestore client without rebuilding the blueprint.
register_drive_oauth_routes(app, require_firebase_auth, lambda: firestore_db)


# Error Handlers
@app.errorhandler(404)
def not_found(error):
    """Handle 404 errors."""
    return jsonify({
        'error': 'Not found',
        'message': 'The requested resource does not exist',
        'status': 404
    }), 404


@app.errorhandler(500)
def internal_error(error):
    """Handle 500 errors."""
    return jsonify({
        'error': 'Internal server error',
        'message': 'An unexpected error occurred',
        'status': 500
    }), 500


@app.errorhandler(400)
def bad_request(error):
    """Handle 400 errors."""
    return jsonify({
        'error': 'Bad request',
        'message': str(error),
        'status': 400
    }), 400


def upstream_timeout(error):
    """A Firestore or S3 deadline fired (#632): answer 504, never hang."""
    print(f"⚠️  Upstream timeout on {request.method} {request.path}: {type(error).__name__}: {error}")
    return jsonify({
        'error': 'Upstream timeout',
        'message': 'A storage call took too long. Try again.',
        'status': 504
    }), 504


for _timeout_error in OUTBOUND_TIMEOUT_ERRORS:
    app.register_error_handler(_timeout_error, upstream_timeout)


def init_sources_root():
    """Make sure the resolved sources root exists and has something to compile.

    A no-op in production, where the sources root IS lilypond-data. Locally the
    root is the ignored scratch dir, so on first use Core/ and Include/ are
    copied out of the submodule pin — that is what makes an offline (or
    USE_S3=false) run work before init_lilypond_sources() has fetched anything.
    Only missing subdirectories are seeded, so an already-synced scratch dir is
    never reverted to the pin.
    """
    try:
        seeded = seed_sources_root(LILYPOND_DATA_DIR, pinned_dir=PINNED_SOURCES_DIR)
    except OSError as e:
        print(f"⚠️  Could not prepare chart sources dir {LILYPOND_DATA_DIR}: {e}")
        return
    if seeded:
        print(f"📁 Seeded {'/'.join(seeded)} into {LILYPOND_DATA_DIR} from the lilypond-data pin")


def init_lilypond_sources():
    """Download Core/Include from S3 if newer version available."""
    if not USE_S3 or not s3_client:
        return

    tarball_key = 'lilypond-sources.tar.gz'
    local_marker = etag_marker_path(LILYPOND_DATA_DIR)

    try:
        response = s3_client.head_object(Bucket=S3_BUCKET, Key=tarball_key)
        s3_etag = response.get('ETag', '').strip('"')

        # Skip if we already have this version
        if local_marker.exists() and local_marker.read_text().strip() == s3_etag:
            print("Core/Include up to date")
            return

        print("Downloading Core/Include from S3...")
        s3_client.download_file(S3_BUCKET, tarball_key, '/tmp/lilypond-sources.tar.gz')

        # Extract over existing directories
        import tarfile
        with tarfile.open('/tmp/lilypond-sources.tar.gz', 'r:gz') as tar:
            tar.extractall(path=str(LILYPOND_DATA_DIR))

        # Write ETag marker
        local_marker.write_text(s3_etag)
        print("Core/Include updated from S3")

    except ClientError as e:
        if e.response['Error']['Code'] == '404':
            print("lilypond-sources.tar.gz not found in S3, using local files")
        else:
            print(f"Could not download Core/Include from S3: {e}")
    except Exception as e:
        print(f"Could not download Core/Include from S3: {e}")


def init_catalog_db():
    """Initialize the catalog database, downloading from S3 if needed."""
    db_path = Path(DB_FILE)
    # ETag of the S3 object we last downloaded (#630). Comparing against a
    # hash of the local file's mtime could never match, so every worker boot
    # re-downloaded; a marker written after the download is the same pattern
    # init_lilypond_sources() uses for Core/Include.
    etag_marker = Path(f"{DB_FILE}.etag")

    # Try to download from S3 if enabled and file doesn't exist or is old
    if USE_S3 and s3_client:
        try:
            # Check if S3 has a newer version
            response = s3_client.head_object(Bucket=S3_BUCKET, Key=S3_DB_KEY)
            s3_etag = response.get('ETag', '').strip('"')

            # Download if local doesn't exist or it isn't the version S3 has
            should_download = not db_path.exists()
            if db_path.exists() and s3_etag:
                local_etag = etag_marker.read_text().strip() if etag_marker.exists() else None
                should_download = local_etag != s3_etag

            if should_download:
                print(f"⬇️  Downloading catalog.db from S3...")
                s3_client.download_file(S3_BUCKET, S3_DB_KEY, DB_FILE)
                if s3_etag:
                    etag_marker.write_text(s3_etag)
                print(f"✅ Downloaded catalog.db from S3")
            else:
                print("catalog.db up to date")

        except ClientError as e:
            if e.response['Error']['Code'] == '404':
                print(f"⚠️  catalog.db not found in S3, using local file")
            else:
                print(f"⚠️  Could not check S3 for catalog.db: {e}")

    # Initialize the database
    try:
        song_count = db.init_db(db_path)
        print(f"✅ Loaded catalog database ({song_count} songs)")

    except FileNotFoundError:
        print("❌ catalog.db not found locally or on S3.")
        raise


def add_cache_headers(response, max_age=300, etag=None):
    """Add caching headers to a response."""
    # Add Cache-Control header
    response.headers['Cache-Control'] = f'public, max-age={max_age}'

    # Add ETag if provided
    if etag:
        response.headers['ETag'] = f'"{etag}"'

    return response


def check_etag(etag):
    """Check if client's ETag matches current catalog ETag."""
    if not etag:
        return False

    client_etag = request.headers.get('If-None-Match', '').strip('"')
    return client_etag == etag


def get_local_ip():
    """Get the local IP address of this machine."""
    try:
        # Create a socket to determine the local IP
        # This doesn't actually connect, just determines what IP would be used
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "localhost"


@app.route('/')
def index():
    """API root - provides information about available endpoints."""
    total_songs = db.get_total_songs()

    return jsonify({
        'name': 'Jazz Picker API',
        'version': '2.0',
        'description': 'Browse and search Eric\'s jazz lead sheet collection',
        'catalog': {
            'total_songs': total_songs,
        },
        'endpoints': {
            'health': '/health',
            'songs_v2': '/api/v2/songs?limit=20&offset=0&q=',
            'cached_keys': '/api/v2/songs/{title}/cached',
            'generate': '/api/v2/generate',
        },
        'frontend': 'https://musicforge.org'
    })


@app.route('/health')
def health():
    """Health check endpoint for deployment platforms."""
    total_songs = db.get_total_songs()
    metadata = db.get_metadata()
    built_at = metadata.get('built_at')
    age_hours = None
    if built_at:
        built_dt = datetime.fromisoformat(built_at).replace(tzinfo=timezone.utc)
        age_hours = round((datetime.now(timezone.utc) - built_dt).total_seconds() / 3600, 1)

    return jsonify({
        'status': 'healthy',
        'total_songs': total_songs,
        'catalog_built_at': built_at,
        'catalog_age_hours': age_hours,
        's3_enabled': USE_S3,
        's3_configured': s3_client is not None
    }), 200


@app.route('/api/health')
def api_health():
    """Ecosystem monitoring endpoint (prompt-lab health convention).

    Reached from the web app as https://www.musicforge.org/api/health — Vercel
    rewrites /api/* to this backend, so a monitor pointed there fails when the
    backend is down, unlike a homepage check.

    Shallow (default): 200 {"ok": true}, no I/O.
    Deep (?db=1): reads the catalog and 503s if it's unreadable or empty.
    Unauthenticated by design — an auth-gated health check is useless to a monitor.
    """
    if request.args.get('db') not in ('1', 'true'):
        return jsonify({'ok': True}), 200

    try:
        total_songs = db.get_total_songs()
    except Exception as e:
        return jsonify({'ok': False, 'db': False, 'error': str(e)}), 503

    if not total_songs:
        return jsonify({'ok': False, 'db': False, 'totalSongs': 0}), 503

    return jsonify({'ok': True, 'db': True, 'totalSongs': total_songs}), 200


# ---------------------------------------------------------------------------
# Client error capture (#289)
#
# The web app's errorCapture.ts POSTs uncaught JS errors here; they land in
# Firestore `clientErrors` via the Admin SDK (firestore.rules gates reads to Nico +
# Eric's accounts; writes stay backend-only via the Admin SDK). Errors printed to stdout die
# with Fly's log retention; this is the durable copy Nico reads with
# tools/client_errors_report.py.
#
# Contract: this endpoint must NEVER become a problem itself.
#   - Auth optional (errors happen signed-out); a valid Firebase ID token
#     attaches a server-verified uid, and any client-claimed uid is recorded
#     separately as claimedUid.
#   - Every field validated + truncated server-side; oversized bodies dropped.
#   - Crude in-process rate limit (per-IP + global) so a looping client can't
#     turn it into a Firestore write amplifier. Per-process, resets on deploy —
#     that's fine, it's a fuse, not accounting.
#   - Always returns 204, even on internal failure or rejection: the client
#     reporter must never see an error from the error reporter.
# ---------------------------------------------------------------------------

CLIENT_ERROR_MAX_BODY_BYTES = 16 * 1024
CLIENT_ERROR_FIELD_LIMITS = {
    'message': 500,
    'stack': 4000,
    'source': 100,
    'url': 500,
    'userAgent': 300,
    'appVersion': 100,
    # Web build id (#547, 2026-09-16): `<sha7>@<UTC minute>` from
    # frontend/vite.config.ts's __BUILD_ID__ — see sanitize_telemetry_event's
    # matching 'build' entry below for the same field on the usage beacon.
    'build': 40,
    'clientTimestamp': 40,
    'uid': 128,
}
CLIENT_ERROR_RATE_PER_IP_PER_HOUR = 30
CLIENT_ERROR_RATE_GLOBAL_PER_HOUR = 500


def sanitize_client_error(payload):
    """Validate + truncate a client error body into a Firestore-safe dict.

    Returns None when the payload is not a dict or has no usable message.
    Only known string fields survive; everything is length-capped so a
    malicious body can't bloat the document.
    """
    if not isinstance(payload, dict):
        return None
    message = payload.get('message')
    if not isinstance(message, str) or not message.strip():
        return None
    out = {}
    for field, limit in CLIENT_ERROR_FIELD_LIMITS.items():
        value = payload.get(field)
        if isinstance(value, str) and value:
            out[field] = value[:limit]
    # The client-supplied uid is a claim, not an identity; rename so readers
    # can't mistake it for the token-verified uid attached below.
    if 'uid' in out:
        out['claimedUid'] = out.pop('uid')
    return out


class ClientErrorRateLimiter:
    """Sliding-window counter: N per IP per hour plus a global hourly cap.

    Thread-safe: gunicorn runs gthread workers, so allow() can be entered by
    several request threads at once. The whole prune/count/record sequence runs
    under one per-instance lock; without it, concurrent pruning raised KeyError
    or "dictionary changed size during iteration". Counts are per process (a
    fuse, not accounting).
    """

    def __init__(self, per_ip=CLIENT_ERROR_RATE_PER_IP_PER_HOUR,
                 global_cap=CLIENT_ERROR_RATE_GLOBAL_PER_HOUR,
                 window_seconds=3600):
        self.per_ip = per_ip
        self.global_cap = global_cap
        self.window = window_seconds
        self._hits = {}  # ip -> [timestamps]
        self._lock = threading.Lock()

    def allow(self, ip, now):
        with self._lock:
            cutoff = now - self.window
            # Prune (also drops empty IPs so the dict can't grow unbounded).
            for key in list(self._hits):
                kept = [t for t in self._hits[key] if t > cutoff]
                if kept:
                    self._hits[key] = kept
                else:
                    del self._hits[key]
            total = sum(len(v) for v in self._hits.values())
            if total >= self.global_cap:
                return False
            hits = self._hits.get(ip, [])
            if len(hits) >= self.per_ip:
                return False
            self._hits.setdefault(ip, []).append(now)
            return True


client_error_rate_limiter = ClientErrorRateLimiter()


@app.route('/api/client-errors', methods=['POST'])
@verify_firebase_token
def report_client_error():
    """Accept a client error report. Always 204 — see the block comment above."""
    try:
        if (request.content_length or 0) > CLIENT_ERROR_MAX_BODY_BYTES:
            return '', 204
        ip = request.headers.get('Fly-Client-IP') or request.remote_addr or 'unknown'
        if not client_error_rate_limiter.allow(ip, time.time()):
            return '', 204
        doc = sanitize_client_error(request.get_json(silent=True))
        if doc is None:
            return '', 204
        doc['platform'] = 'web'
        if g.firebase_uid:
            doc['uid'] = g.firebase_uid
        # Fly-log mirror (short-lived but useful when tailing live).
        print(f"CLIENT_ERROR [{doc.get('source', '?')}] {doc['message'][:200]}")
        if firestore_db:
            doc['receivedAt'] = firebase_firestore.SERVER_TIMESTAMP
            firestore_db.collection('clientErrors').add(doc, **FIRESTORE_WRITE)
    except Exception as e:
        # Never let the error reporter error. 204 regardless.
        try:
            print(f"⚠️  client-errors endpoint failed: {e}")
        except Exception:
            pass
    return '', 204


# ---------------------------------------------------------------------------
# Usage beacon. Same never-fail contract as /api/client-errors
# above: optional auth, whitelist + truncate, rate-limited, always 204.
# Dashboard reads live in the web app's /dashboard route (rules-gated).
# ---------------------------------------------------------------------------

TELEMETRY_EVENT_WHITELIST = {
    'page_view', 'song_open', 'band_join', 'landing_view', 'join_cta',
    # Groove Sync: the headline feature had no usage
    # signal at all. groove_lead fires only when a session is CREATED, not on
    # every song change within an existing session — see GrooveSyncContext.
    'groove_lead', 'groove_follow',
    # Any authenticated app mount. Distinguishes "joined the band once" from
    # "actually came back and used it", which public page views cannot.
    'app_open',
    # PDF load visibility (#363, 2026-08-31): trackPdfLoadFailed/
    # trackPdfLoadRetried (frontend/src/services/telemetry.ts) already reached
    # GA4; these route the same failures through the owner dashboard so a
    # chart that silently wouldn't open during a session shows up somewhere someone is
    # actually watching. pdf_load_retried is captured for completeness even
    # though the dashboard panel only reads pdf_load_failed for now.
    'pdf_load_failed', 'pdf_load_retried',
    # Success-path timing (2026-09-03, docs/archive.md): one
    # row per chart that DID open, carrying our own `cached` flag and
    # generation_time_ms back from the client alongside its generate /
    # download / render wall times, so a slow follower load can be read as
    # compile vs. link vs. old-iPad render instead of argued about.
    'pdf_load_ok',
    # Sign-in completed (#815): trackSigninDone (frontend/src/services/
    # telemetry.ts) already reached GA4; this routes it to the owner
    # dashboard, whose newcomers list reads `provider` off the row. The row
    # joins to a person's page views through the verified uid every beacon
    # gets below, so it carries no identity of its own.
    'signin_done',
    # Render-on-device crumbs (#911): the owner dashboard's view of the
    # browser engraver. engrave_fallback = the device held something it could
    # have engraved from and the server drew the chart instead (`reason`);
    # bundle_import_done / bundle_import_failed = one row per bundle import.
    'engrave_fallback', 'bundle_import_done', 'bundle_import_failed',
    # Device library crumbs: library_fill = one row per first fill or update
    # that did something (never a no-op update check); library_skipped = a
    # pass that gave up, with its error `message`.
    'library_fill', 'library_skipped',
    # Held copy refresh: one row per finished pass, also one that wrote
    # nothing. Counts and the reason it stopped early; nothing names a chart.
    'held_copy_refresh',
}
TELEMETRY_MAX_BODY_BYTES = 8 * 1024
TELEMETRY_FIELD_LIMITS = {
    'anonId': 64,
    # Web build id (#547, 2026-09-16): every web beacon carries __BUILD_ID__
    # (frontend/vite.config.ts / usageBeacon.ts) — `<sha7>@<UTC minute>` — so
    # a beacon with neither uid nor name (a rehearsal blackout, an
    # unauthenticated device) can still be pinned to a build. The retired iOS app
    # got this for free from the User-Agent (MusicForge/<n>); this is web's
    # equivalent, sent as a regular string field through the same
    # whitelist+truncate path. Not identity: same value for every visitor of
    # one deploy.
    'build': 40,
    'path': 300,
    'songTitle': 200,
    'concertKey': 16,
    'instrumentId': 32,
    'format': 32,
    'bandCode': 64,
    'groupId': 64,
    # Multi-leader Groove Sync (2026-08-31): groove_lead/groove_follow carry
    # the leader's uid so concurrent sessions in one group stay attributable.
    'leaderId': 64,
    # PDF load visibility (#363, 2026-08-31). `stage`/`kind` are short fixed
    # vocabularies ('generate'/'download'/'render', 'http'/'network'/
    # 'timeout'). `status`/`ms`/`attempt` are numeric-ish but the client sends
    # them pre-stringified (see usageBeacon's `Record<string, string>` field
    # type) so they flow through this same string whitelist+truncate path —
    # no new value-type branch needed here.
    'stage': 16,
    'kind': 16,
    'status': 8,
    'ms': 8,
    'attempt': 8,
    # pdf_load_ok (2026-09-03). `source` is 'tap'/'prefetch'/'follow'/'switch';
    # `cached` is 'true'/'false'; the *Ms fields are stringified ints like
    # `ms` above. Same string-only path — the client stringifies.
    'source': 16,
    'cached': 8,
    'serverMs': 8,
    'generateMs': 8,
    'downloadMs': 8,
    'renderMs': 8,
    # signin_done (#815). A short fixed vocabulary, checked against
    # TELEMETRY_SIGNIN_PROVIDERS after the truncate.
    'provider': 32,
    # engrave_fallback (#911). `reason` is a short fixed vocabulary (engine
    # error kind, 'sick-score', 'engine-down', 'no-include', 'not-mirrored');
    # `exitCode` is stringified; `logTail` is the trimmed engine log (chart
    # text, not identity); `includeVersion`/`engineBuild` pin the inputs.
    'reason': 16,
    'exitCode': 8,
    'logTail': 300,
    'includeVersion': 64,
    'engineBuild': 32,
    # bundle_import_done / bundle_import_failed (#911). `release` is the
    # bundle tag (catalog content); counts are client-stringified ints;
    # `errorKind` is a short error class. `ms` is reused for the duration.
    'release': 32,
    'added': 8,
    'revised': 8,
    'skipped': 8,
    'errorKind': 32,
    # library_fill / library_skipped. `mode` is 'fill' or 'update'; the counts
    # are client-stringified ints; `includeFetched` is 'true' or absent;
    # `includeVersion` and `ms` are reused above. `message` is an error text,
    # one line, cut by the client and again here.
    'mode': 8,
    'fetched': 8,
    'changed': 8,
    'restamped': 8,
    'removed': 8,
    'missing': 8,
    'includeFetched': 8,
    'message': 160,
    # held_copy_refresh. Seven client-stringified counts (`changed` is reused
    # above) and `stopped`, a short fixed vocabulary ('gate', 'refused',
    # 'throttled', 'aborted'), absent when the pass ran to its end.
    'refreshed': 8,
    'failed': 8,
    'edited': 8,
    'untagged': 8,
    'notReady': 8,
    'open': 8,
    'stopped': 16,
}
# The one non-string value type: flags a row carries only when true, stored
# as the boolean True (sanitize_telemetry_event drops any other value).
# `engravedHere` (render on device, Task 3.5): this pdf_load_ok chart was
# engraved in the browser, not compiled by the server.
TELEMETRY_TRUE_FLAGS = ('engravedHere',)
# The frontend's SignInProvider type says 'email' (and GA4 queries key on
# it); the #815 brief said 'password'. Both are accepted.
TELEMETRY_SIGNIN_PROVIDERS = {'apple', 'google', 'email', 'password'}
TELEMETRY_PLATFORMS = {'web', 'ios'}
# Pageviews + song opens are far chattier than crash reports; at a shared venue all devices
# share one NAT'd hotspot IP, so per_ip is effectively a whole-venue budget: 6000/hr
# ≈ 100 beacons/min for everyone combined; global_cap stays the real fuse.
telemetry_rate_limiter = ClientErrorRateLimiter(per_ip=6000, global_cap=20000)

# Anonymous band lookup (#440): the first unauthenticated route that runs a
# Firestore query per request. The endpoint stays unauthenticated by design
# (docs/decisions.md, 2026-09-06) — join codes are an address, not a secret.
# Since #420 a new band's code is derived from its name (4 to 6 characters,
# band_ops.band_code_base), so codes are guessable by design; only bands
# created before #420 keep the ~10^9 three-word slug space. This is a
# cost/availability guard, not a data-leak fix: 60/hr per IP is far above any
# human join flow (one code typed) and slows, but does not prevent, someone
# walking the short-code space.
band_lookup_rate_limiter = ClientErrorRateLimiter(per_ip=60, global_cap=2000)


def sanitize_telemetry_event(payload):
    """Whitelist + truncate a beacon body. None = drop (no usable event)."""
    if not isinstance(payload, dict):
        return None
    event = payload.get('event')
    if event not in TELEMETRY_EVENT_WHITELIST:
        return None
    out = {'event': event}
    for field, limit in TELEMETRY_FIELD_LIMITS.items():
        value = payload.get(field)
        if isinstance(value, str) and value:
            out[field] = value[:limit]
    # Present-when-true flags: only the JSON boolean `true` survives, stored
    # as a boolean. Anything else (a string, a number, false) is dropped.
    for field in TELEMETRY_TRUE_FLAGS:
        if payload.get(field) is True:
            out[field] = True
    # A provider outside the vocabulary is dropped; the row is still stored.
    if out.get('provider') not in TELEMETRY_SIGNIN_PROVIDERS:
        out.pop('provider', None)
    platform = payload.get('platform')
    out['platform'] = platform if platform in TELEMETRY_PLATFORMS else 'web'
    return out


@app.route('/api/v2/telemetry', methods=['POST'])
@verify_firebase_token
def record_telemetry():
    """Accept one usage beacon. Always 204 — the beacon must never be a problem."""
    try:
        if (request.content_length or 0) > TELEMETRY_MAX_BODY_BYTES:
            return '', 204
        ip = request.headers.get('Fly-Client-IP') or request.remote_addr or 'unknown'
        if not telemetry_rate_limiter.allow(ip, time.time()):
            return '', 204
        doc = sanitize_telemetry_event(request.get_json(silent=True))
        if doc is None:
            return '', 204
        # UA comes from the request header — server-observed, not client-claimed.
        ua = request.headers.get('User-Agent')
        if ua:
            doc['userAgent'] = ua[:300]
        if g.firebase_uid:
            doc['uid'] = g.firebase_uid
        if firestore_db:
            doc['receivedAt'] = firebase_firestore.SERVER_TIMESTAMP
            firestore_db.collection('telemetry').add(doc, **FIRESTORE_WRITE)
    except Exception as e:
        # Never let the beacon endpoint error. 204 regardless.
        try:
            print(f"TELEMETRY_ERROR {e}")
        except Exception:
            pass
    return '', 204


# Same UID allowlist as firestore.rules telemetry/clientErrors reads. Names are
# joined from Firebase Auth, with a Firestore users/{uid}.displayName fallback
# (below), only for this administrative dashboard response.
DASHBOARD_UIDS = {'KzlTHsP7Q9YPiRPv7QkgT30S03X2', 'g4BfZQppeWcV1rVyLvvDf5rXka52'}


def resolve_display_names(uids, auth_lookup, firestore_lookup):
    """uid -> display name, Firebase Auth first, Firestore second.

    Auth's display name is user-controlled and wins when present. Email/
    password accounts have no Auth display name at all (they show as
    'User xXjh8eJf' — the uid's own fallback rendering), so uids Auth
    couldn't name fall back to their Firestore `users/{uid}.displayName`.
    `firestore_lookup` is called with only the still-missing uids, so a
    request where Auth resolves everyone never touches Firestore.
    Pure aside from the two injected lookups — this is the whole reason it's
    split out of the route (no Firestore in the fake used by app.py's other
    tests, see fake_firestore.py's docstring).
    """
    names = dict(auth_lookup(uids))
    missing = [uid for uid in uids if uid not in names]
    if missing:
        names.update(firestore_lookup(missing))
    return names


def _auth_display_names(uids):
    if not uids:
        return {}
    names = {}
    result = firebase_auth.get_users([firebase_auth.UidIdentifier(uid) for uid in uids])
    for user in result.users:
        if isinstance(user.display_name, str) and user.display_name.strip():
            names[user.uid] = user.display_name.strip()[:60]
    return names


def _firestore_display_names(uids):
    if not uids or not firestore_db:
        return {}
    names = {}
    refs = [firestore_db.collection('users').document(uid) for uid in uids]
    # get_all batches the reads into one RPC instead of one read per uid.
    for snap in firestore_db.get_all(refs, **FIRESTORE_READ):
        if not snap.exists:
            continue
        name = (snap.to_dict() or {}).get('displayName')
        if isinstance(name, str) and name.strip():
            names[snap.id] = name.strip()[:60]
    return names


@app.route('/api/v2/dashboard/identities', methods=['POST'])
@require_firebase_auth
def dashboard_identities():
    if g.firebase_uid not in DASHBOARD_UIDS:
        return jsonify({'error': 'Forbidden'}), 403
    if (request.content_length or 0) > 16 * 1024:
        return jsonify({'error': 'Request too large'}), 413
    payload = request.get_json(silent=True)
    uids = payload.get('uids') if isinstance(payload, dict) else None
    if (not isinstance(uids, list) or len(uids) > 100
            or any(not isinstance(uid, str) or not uid or len(uid) > 128
                   or '/' in uid for uid in uids)):
        return jsonify({'error': 'Expected up to 100 valid UIDs'}), 400
    try:
        # Deduplicate per request only; no name cache or telemetry rewrite.
        names = resolve_display_names(list(set(uids)), _auth_display_names, _firestore_display_names)
    except Exception:
        return jsonify({'error': 'Profile lookup unavailable'}), 503
    response = jsonify({'names': names})
    response.headers['Cache-Control'] = 'private, no-store'
    return response


# Firestore document ids of the form __.*__ are reserved.
_RESERVED_DOC_ID_RE = re_module.compile(r'^__.*__$', re_module.DOTALL)


def _is_valid_doc_id(value):
    """A string Firestore accepts as a document id. Firestore refuses `.`,
    `..` and `__.*__`; surrounding whitespace is a paste slip, never part of
    a Firebase uid or an auto-generated doc id."""
    return (isinstance(value, str) and bool(value) and len(value) <= 128 and '/' not in value
            and value not in ('.', '..') and not _RESERVED_DOC_ID_RE.match(value)
            and value == value.strip())


@app.route('/api/v2/admin/render-on-device', methods=['POST'])
@require_firebase_auth
def admin_render_on_device():
    """The render-on-device switch (Task 2.8): one user at a time, set by an
    admin, never by the user. Writes renderFlags/<uid> (the client reads it;
    rules forbid client writes) and an auditLog row in one batch.
    tools/set_render_switch.py is the caller."""
    if g.firebase_uid not in DASHBOARD_UIDS:
        return jsonify({'error': 'Forbidden'}), 403
    payload = request.get_json(silent=True)
    uid = payload.get('uid') if isinstance(payload, dict) else None
    on = payload.get('on') if isinstance(payload, dict) else None
    if not _is_valid_doc_id(uid):
        return jsonify({'error': 'uid must be a valid user id'}), 400
    if not isinstance(on, bool):
        return jsonify({'error': 'on must be true or false'}), 400
    # A uid no account has is a typo: the flag would sit there for nobody.
    try:
        firebase_auth.get_user(uid)
    except _FirebaseUserNotFoundError:
        return jsonify({'error': 'No user with that uid'}), 404
    except Exception:
        return jsonify({'error': 'User lookup unavailable'}), 503
    if not firestore_db:
        return jsonify({'error': 'Firestore unavailable'}), 503
    batch = firestore_db.batch()
    batch.set(firestore_db.collection('renderFlags').document(uid), {
        'renderOnDevice': on, 'setBy': g.firebase_uid, 'setAt': firebase_firestore.SERVER_TIMESTAMP,
    })
    # Same row shape as band_ops' audit entries, without a groupId: no band
    # member can read it (the auditLog read rule needs one).
    batch.set(firestore_db.collection('auditLog').document(), {
        'action': 'render-on-device', 'actorId': g.firebase_uid, 'targetId': uid,
        'timestamp': firebase_firestore.SERVER_TIMESTAMP, 'metadata': {'on': on},
    })
    batch.commit(**FIRESTORE_WRITE)
    response = jsonify({'uid': uid, 'renderOnDevice': on})
    response.headers['Cache-Control'] = 'private, no-store'
    return response


TITLE_KEYED_SKIPPED = 'skipped: another chart has this title'
TITLE_KEYED_NO_TITLE = 'skipped: the chart has no title'


@app.route('/api/v2/admin/unpublish', methods=['POST'])
@require_firebase_auth
def admin_unpublish():
    """Remove any published chart by its publishedSongs doc id (#912), not by
    title: titles are not unique per owner. Same cleanup as the owner's
    /api/v2/songwriter/unpublish, plus an auditLog row in one batch with the
    doc delete. The title-keyed steps (generated PDF, catalog.db row) are
    skipped when another published chart carries the same title.
    tools/admin_unpublish.py is the caller."""
    def reply(body, status=200):
        response = jsonify(body)
        response.headers['Cache-Control'] = 'private, no-store'
        return response, status

    if g.firebase_uid not in DASHBOARD_UIDS:
        return reply({'error': 'Forbidden'}, 403)
    payload = request.get_json(silent=True)
    song_id = payload.get('songId') if isinstance(payload, dict) else None
    if not _is_valid_doc_id(song_id):
        return reply({'error': 'songId must be a valid publishedSongs document id'}, 400)
    # Absent means a dry run: only an explicit JSON false deletes.
    dry_run = payload.get('dryRun', True)
    if not isinstance(dry_run, bool):
        return reply({'error': 'dryRun must be true or false'}, 400)
    if not firestore_db:
        return reply({'error': 'Firestore unavailable'}, 503)

    snap = firestore_db.collection('publishedSongs').document(song_id).get(**FIRESTORE_READ)
    if not snap.exists:
        return reply({'error': 'No published chart with that id'}, 404)
    song = snap.to_dict() or {}
    song['_id'] = song_id
    # Same refusals and messages as the owner route.
    if song.get('syncedFrom'):
        return reply({'error': 'Cannot unpublish catalog songs'}, 403)
    if song.get('derived'):
        return reply({'error': 'Cannot unpublish derived charts (regenerated by the conversion pipeline)'}, 403)

    title = song.get('title') if isinstance(song.get('title'), str) else ''
    if not title.strip():
        # A blank title would aim the PDF delete at generated/chart.pdf.
        skip_reason = TITLE_KEYED_NO_TITLE
    else:
        twins = firestore_db.collection('publishedSongs').where('title', '==', title) \
            .limit(2).stream(**FIRESTORE_STREAM)
        skip_reason = TITLE_KEYED_SKIPPED if any(doc.id != song_id for doc in twins) else None
    summary = {'songId': song_id, 'title': song.get('title'), 'ownerId': song.get('ownerId'),
               'format': song.get('format')}

    if dry_run:
        return reply({'dryRun': True, **summary, 's3SourceKey': song.get('s3SourceKey'),
                      'titleKeyedCleanup': skip_reason or 'would run'})

    # Same row shape as the render-switch row: no groupId, so no band member
    # can read it.
    audit_row = {
        'action': 'admin-unpublish', 'actorId': g.firebase_uid, 'targetId': song_id,
        'timestamp': firebase_firestore.SERVER_TIMESTAMP,
        'metadata': {'title': song.get('title'), 'ownerId': song.get('ownerId'), 'format': song.get('format')},
    }
    _unpublish_published_song(song, title, audit_row=audit_row, title_keyed=skip_reason is None)
    return reply({'dryRun': False, **summary, 's3SourceKey': song.get('s3SourceKey'),
                  'titleKeyedCleanup': skip_reason or 'ran'})


LIBRARY_RELEASE_TAG_RE = re_module.compile(r'^bundle-[1-9][0-9]{0,5}$')
LIBRARY_ZIP_URL_TTL = 600


@app.route('/api/v2/library/releases/<tag>/zip', methods=['GET'])
@require_firebase_auth
def library_release_zip(tag):
    """Presigned GET for Eric's library release zip (bundles/<tag>.musicforge.zip).
    The browser fetches the bytes from S3 directly; the server only signs."""
    if not LIBRARY_RELEASE_TAG_RE.fullmatch(tag):
        return jsonify({'code': 'bad-tag'}), 400
    key = f'bundles/{tag}.musicforge.zip'
    try:
        s3_client.head_object(Bucket=S3_BUCKET, Key=key)
        url = s3_client.generate_presigned_url(
            'get_object',
            Params={'Bucket': S3_BUCKET, 'Key': key},
            ExpiresIn=LIBRARY_ZIP_URL_TTL,
        )
    except ClientError as e:
        code = str(e.response.get('Error', {}).get('Code', ''))
        if code in ('404', 'NoSuchKey', 'NotFound'):
            return jsonify({'code': 'not-found'}), 404
        print(f"library_release_zip: s3 error for {tag}: {code}")
        return jsonify({'code': 's3'}), 502
    except Exception as e:
        print(f"library_release_zip: s3 failure for {tag}: {type(e).__name__}")
        return jsonify({'code': 's3'}), 502
    return jsonify({'url': url, 'expiresIn': LIBRARY_ZIP_URL_TTL}), 200


@app.route('/api/v2/chart-options-registry')
def chart_options_registry():
    """Static reference data: options + choices the ChartOptionsModal renders.

    Reads from the lilypond-data submodule when available. Falls back to a
    bundled fixture for environments still pinned to the pre-overhaul commit.
    No auth — registry is non-sensitive reference data.
    """
    payload, fallback_reason = load_chart_options_registry()
    if fallback_reason:
        log_event('registry_fallback', level='warning', reason=fallback_reason)
    response = jsonify(_enrich_registry(payload))
    response.cache_control.max_age = 3600
    response.cache_control.public = True
    return response


def catalog_row_from_published_song(d):
    """Map one publishedSongs doc (as a dict) to one /api/v2/catalog row.

    The shared contract fixture tests/fixtures/catalog-row-contract.json pins this
    mapping (test_catalog_row_contract.py here; the web's publishedSongToSummary reads
    the same file). Deleted together with the route.
    """
    song_fmt = d.get('format', 'standard')
    song_dict = {
        'title': d.get('title'),
        'work_title': d.get('workTitle'),
        'title_qualifier': d.get('titleQualifier'),
        'default_key': normalize_lily_key(d.get('defaultKey', 'c')),
        'whatkey_octave': d.get('whatkeyOctave', 0),
        'composer': d.get('composer'),
        'low_note_midi': d.get('lowNoteMidi'),
        'high_note_midi': d.get('highNoteMidi'),
        'score_id': d.get('scoreId'),
        'part_name': d.get('partName'),
        'tempo_style': d.get('tempoStyle'),
        'tempo_source': d.get('tempoSource'),
        'tempo_bpm': d.get('tempoBpm'),
        'tempo_note_value': d.get('tempoNoteValue'),
        'time_signature': d.get('timeSignature'),
        'available_params': d.get('availableParams', []),
        'available_options': d.get('availableOptions'),
        'presets': d.get('presets', []),
        'has_lyrics': d.get('hasLyrics', True),
        'song_id': d.get('songID'),
        'core_modified': d.get('coreModified'),
        'public': bool(d.get('public', False)),
        'format': song_fmt,
        'owner_id': d.get('ownerId'),
    }
    if d.get('chartId'):
        song_dict['chart_id'] = d['chartId']
    if d.get('chartSha256'):
        song_dict['chart_sha256'] = d['chartSha256']
    if d.get('firstPublishedAt'):
        song_dict['first_published_at'] = d['firstPublishedAt']
    if song_fmt == 'barstock':
        song_dict['chart_content'] = d.get('chartContent', '')
        updated = d.get('updatedAt')
        if updated:
            song_dict['updated_at'] = updated.isoformat() if hasattr(updated, 'isoformat') else str(updated)
    return song_dict


@app.route('/api/v2/catalog')
@requires_auth
@verify_firebase_token
def get_catalog():
    """
    Get full catalog of song titles (lightweight, for navigation).
    Returns all songs sorted alphabetically - just titles and default keys.
    Also includes providers with includeVersion for cache invalidation.
    """
    if firestore_db:
        # Query Firestore for all public songs
        docs = firestore_db.collection('publishedSongs') \
            .where('audiences', 'array_contains', 'public').stream(**FIRESTORE_STREAM)

        songs = [catalog_row_from_published_song(doc.to_dict()) for doc in docs]
        songs.sort(key=_sort_key_title)
    else:
        # Fallback to catalog.db if Firestore unavailable
        songs = db.get_all_songs()
        for s in songs:
            s['format'] = SOURCE_TO_FORMAT.get(s.pop('source', 'standard'), 'standard')
            s.pop('core_files', None)
            # Same tolerant read as the Firestore branch above (#240).
            s['default_key'] = normalize_lily_key(s.get('default_key') or 'c')
            for k in ('chart_id', 'chart_sha256'):
                if not s.get(k):
                    s.pop(k, None)
            # #882: the Core's first commit is this row's stamp; absent when unknown.
            first_committed = s.pop('first_committed_at', None)
            if first_committed:
                s['first_published_at'] = first_committed
        songs.sort(key=_sort_key_title)

    providers = db.get_providers()

    response = make_response(jsonify({
        'songs': songs,
        'total': len(songs),
        'providers': providers
    }))

    response.headers['Cache-Control'] = 'private, no-cache'
    return response


def search_firestore_songs(query=''):
    """Search Firestore publishedSongs that aren't synced from catalog.db.

    Returns songs published via songwriter (syncedFrom is None) that have
    public audience. Filters by case-insensitive title match if query given.
    """
    if not firestore_db:
        return []

    # Query all public, non-synced songs (songwriter-published)
    docs = firestore_db.collection('publishedSongs') \
        .where('audiences', 'array_contains', 'public') \
        .stream(**FIRESTORE_STREAM)

    songs = []
    query_lower = query.lower() if query else ''
    for doc in docs:
        d = doc.to_dict()
        # Skip catalog-synced docs (already in SQLite)
        if d.get('syncedFrom'):
            continue
        title = d.get('title', '')
        # Apply search filter
        if query_lower and query_lower not in title.lower():
            continue
        songs.append({
            'title': title,
            'work_title': d.get('workTitle'),
            'title_qualifier': d.get('titleQualifier'),
            'default_key': normalize_lily_key(d.get('defaultKey', 'c')),
            'composer': d.get('composer'),
            **({'chart_id': d['chartId']} if d.get('chartId') else {}),
        })
    return songs


@app.route('/api/v2/songs')
@requires_auth
@verify_firebase_token
def get_songs_v2():
    """API v2: Get paginated, slim song list (SQLite + Firestore merged)."""
    # Query parameters with validation
    try:
        limit = int(request.args.get('limit', 50))
        offset = int(request.args.get('offset', 0))
    except ValueError:
        return jsonify({'error': 'Invalid limit or offset parameter'}), 400

    # Validate limit
    if limit < 1 or limit > MAX_LIMIT:
        return jsonify({'error': f'Limit must be between 1 and {MAX_LIMIT}'}), 400

    # Validate offset
    if offset < 0:
        return jsonify({'error': 'Offset must be non-negative'}), 400

    query = request.args.get('q', '')

    # Query SQLite (no pagination yet — we need full merge first)
    sqlite_songs, _sqlite_total = db.search_songs(query, 10000, 0)

    # Query Firestore for songwriter-published songs
    firestore_songs = search_firestore_songs(query)

    # Merge: Firestore wins on duplicate titles
    songs_by_title = {}
    for s in sqlite_songs:
        songs_by_title[s['title']] = s
    for s in firestore_songs:
        songs_by_title[s['title']] = s

    # Sort alphabetically and paginate
    all_songs = sorted(songs_by_title.values(), key=lambda s: (s.get('title') or '').lower())
    total = len(all_songs)
    paginated = all_songs[offset:offset + limit]

    payload = {
        'songs': paginated,
        'total': total,
        'limit': limit,
        'offset': offset,
    }

    # ETag from the response content itself. The old module-level db_etag was
    # per-process: with multiple gunicorn workers, a songwriter save bumped one
    # worker's ETag and left the others stale.
    etag = hashlib.md5(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()

    # Check ETag - if client has current version, return 304
    if check_etag(etag):
        return make_response('', 304)

    # Add caching headers (5 minutes for song lists)
    return add_cache_headers(make_response(jsonify(payload)), max_age=300, etag=etag)


# LilyPond generation constants
#
# LILYPOND_DATA_DIR is the *sources root*: what init_lilypond_sources() extracts
# Eric's Core/ + Include/ into, the cwd every LilyPond run uses, and the parent
# of Generated/. One decision point, lilypond_sources.resolve_sources_root():
# $MUSICFORGE_SOURCES_DIR wins; else, if ./lilypond-data is a git checkout (a
# `.git` entry — true for the submodule on a laptop, false in the Docker image,
# which only COPYs two Wrappers JSON files in), use the ignored scratch dir so
# a local run never overwrites Eric's tracked files; else behave as before.
# Production takes the last branch, so this stays Path('lilypond-data').
LILYPOND_DATA_DIR = resolve_sources_root(
    os.environ,
    pinned_dir=PINNED_SOURCES_DIR,
    scratch_dir=LOCAL_SOURCES_DIR,
    pinned_is_git_checkout=is_git_checkout(PINNED_SOURCES_DIR),
)
GENERATED_DIR = LILYPOND_DATA_DIR / 'Generated'  # Sibling of Core/ for correct relative paths
VALID_KEYS = {'c', 'cs', 'df', 'd', 'ds', 'ef', 'e', 'f', 'fs', 'gf', 'g', 'gs', 'af', 'a', 'as', 'bf', 'b'}
VALID_CLEFS = {'treble', 'bass'}
# The request's `clef` field may carry an octave displacement (#532:
# "Show melody an octave higher" sends treble_8). Validate base + optional
# suffix; downstream bass/treble branching keys on the base clef only.
CLEF_FIELD_RE = re_module.compile(r'^(treble|bass)(_8|_15|\^8|\^15)?$')


def base_clef(clef):
    """'treble_8' -> 'treble'; 'bass' -> 'bass'."""
    return clef.split('_')[0].split('^')[0]
VALID_TRANSPOSITIONS = {'C', 'Bb', 'Eb'}

# Pre-overhaul boolean wrapper params (legacy). Kept until Phase 5 cleanup so
# stale clients with the old TransposeModal continue to dispatch unchanged.
LEGACY_BOOL_PARAMS = {
    'showLyrics', 'withPianoAndBass', 'objectGenderMale', 'objectGenderFemale',
    'femaleSinger', 'maleSinger', 'useSimpleChords', 'useAlternateChords',
    'useFirehouseChords', 'useBillEvansChords', 'useNOJamChords', 'useNicoChords',
    'useDFBChords', 'useDFBVersion', 'noIntro',
}

# Post-overhaul Customizer toggles (Stage 4+). Default off, sent as #t when on.
#
# #616: the names are no longer hard-coded alone. The modal is fed by
# /api/v2/chart-options-registry, which reads Eric's Wrappers/options.json
# live, so a toggle he adds upstream appears in the dialog the moment his push
# deploys — and used to 400 with "Unknown param" the moment a user flipped it,
# because this set never heard about it. Deriving from the same file closes
# that gap: dialog, catalog available_params, render validation and cache key
# all learn a new toggle with no MusicForge change.
#
# The hard-coded names stay as an explicit floor, for two reasons: hideLyrics
# is not in options.json at all (it went universal in lilypond-data 92c357d3,
# guarded in Include/*.ily), and a missing or malformed options.json must not
# silently narrow the vocabulary of toggles fielded clients already send.
LEGACY_NEW_BOOL_PARAMS = {
    'hideLyrics', 'noIntro', 'withPianoAndBass', 'petulaLyrics',
}
_REGISTRY_PAYLOAD, _REGISTRY_FALLBACK_REASON = load_chart_options_registry()
if _REGISTRY_FALLBACK_REASON:
    # Logged once per process, at import. The endpoint logs its own per-request
    # registry_fallback; this one says the render allowlist fell back too.
    log_event('toggle_allowlist_fallback', level='warning',
              reason=_REGISTRY_FALLBACK_REASON, wrappers_dir=str(WRAPPERS_PATH))
REGISTRY_TOGGLE_PARAMS = registry_toggle_params(_REGISTRY_PAYLOAD)
NEW_BOOL_PARAMS = LEGACY_NEW_BOOL_PARAMS | REGISTRY_TOGGLE_PARAMS

# Post-overhaul Customizer choice options (string-valued, validated per-song
# against available_options.choices[name] when populated).
NEW_CHOICE_PARAMS = {'alternateChords', 'singerGender', 'lyricsLanguage'}

# Universal options available for every lead sheet, outside the Customizer
# system (Eric confirmed 2026-04-27).
UNIVERSAL_STRING_PARAMS = {'whatClef'}

# #265: label of the wrapper preset driving this render (e.g. "Rosemary
# Clooney Key (F)"), engraved into the PDF subtitle. Decided with Eric
# 2026-07-29: plain renders keep the blank subtitle from #228; preset-driven
# renders carry the preset's label in the title block instead. Kept separate
# from UNIVERSAL_STRING_PARAMS — it's engrave-only metadata consumed specially
# by generate_wrapper_content, not a Customizer-style render toggle every Core
# file reads.
SINGER_PRESET_PARAM = 'singerPreset'

# Universal boolean toggles available for every lead sheet. hideLyrics became
# universal in lilypond-data 92c357d3 — Eric moved the guard from per-song
# customizers into Include/*.ily, so every lead sheet now responds to it.
UNIVERSAL_BOOL_PARAMS = {'hideLyrics'}

# Per-user boolean render params. printNoteNames (#140 Part C) and
# multiMeasureChords (#524) are "always or never" settings, not per-song chart
# options. Include/*.ily guards make them universal. They are accepted render
# params (so clients can pass them from the user's profile and vary the
# render/cache key) but are deliberately NOT in UNIVERSAL_BOOL_PARAMS, so they
# never surface as toggles in the chart-options modal.
PERSONAL_BOOL_PARAMS = {'printNoteNames', 'multiMeasureChords'}

# Chart-layout boolean render params (#987): one setting (how a chart is laid
# out) in three names, read by Eric's Include files. Its own class because the
# names are accepted on every song (the Include files guard them, so a song
# need not declare them) and are not meant to be chart-options modal toggles.
# Below they are subtracted from this module's NEW_BOOL_PARAMS and
# REGISTRY_TOGGLE_PARAMS. That only keeps them out of those two sets. If Eric
# listed the names in Wrappers/options.json, the registry route and
# build_catalog.py's catalog rows would still pass them through as toggles,
# so the web modal filters them out itself.
LAYOUT_BOOL_PARAMS = {'noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'}

# String-valued wrapper parameters (must match build_catalog.py KNOWN_STRING_PARAMS).
# Legacy lyricsLanguage is also a NEW_CHOICE_PARAMS member — set union dedupes.
KNOWN_STRING_PARAMS = {'lyricsLanguage'} | NEW_CHOICE_PARAMS | UNIVERSAL_STRING_PARAMS | {SINGER_PRESET_PARAM}
# Strings win over a derived toggle of the same name: a mistyped options.json
# entry upstream must not be able to flip an established string param's JSON
# type out from under fielded clients.
NEW_BOOL_PARAMS -= KNOWN_STRING_PARAMS
REGISTRY_TOGGLE_PARAMS -= KNOWN_STRING_PARAMS
# Keeps the layout names out of these two sets only (see LAYOUT_BOOL_PARAMS).
NEW_BOOL_PARAMS -= LAYOUT_BOOL_PARAMS
REGISTRY_TOGGLE_PARAMS -= LAYOUT_BOOL_PARAMS
KNOWN_BOOL_PARAMS = LEGACY_BOOL_PARAMS | NEW_BOOL_PARAMS | PERSONAL_BOOL_PARAMS | LAYOUT_BOOL_PARAMS
ALL_KNOWN_PARAMS = KNOWN_STRING_PARAMS | KNOWN_BOOL_PARAMS

# Params accepted on EVERY song regardless of its per-song available_params,
# merged into the allowlist in _load_song_metadata so validation doesn't 400.
# Universal options + personal render preferences (#140 Part C, #524) + the
# singer-preset label (#265, any song with presets may send one) + the
# chart-layout variables (#987).
ALWAYS_ALLOWED_PARAMS = UNIVERSAL_STRING_PARAMS | UNIVERSAL_BOOL_PARAMS | PERSONAL_BOOL_PARAMS | LAYOUT_BOOL_PARAMS | {SINGER_PRESET_PARAM}


def partition_song_params(wrapper_params, available_params):
    """Split requested params into (kept, dropped, unknown) for one song.

    Three classes:
      kept    — declared by the song (available_params already unions
                ALWAYS_ALLOWED_PARAMS in _load_song_metadata)
      dropped — a real param in ALL_KNOWN_PARAMS that this song does not declare.
                Almost always an orphan: the user stored a choice back when the
                song offered it and Eric's catalog edit since removed it. The
                render simply ignores it instead of failing the request.
      unknown — not in the system vocabulary at all. The caller is confused
                (typo, stale build sending a retired name), so it still 400s.

    Pure. Order-independent — params_hash sorts keys, so the returned dict's
    insertion order does not affect cache identity.
    """
    kept, dropped, unknown = {}, [], []
    for name, value in (wrapper_params or {}).items():
        if name in available_params:
            kept[name] = value
        elif name in ALL_KNOWN_PARAMS:
            dropped.append(name)
        else:
            unknown.append(name)
    return kept, sorted(dropped), sorted(unknown)


# whatClef format: standard LilyPond clef name + optional octave displacement.
# Reference: lilypond.org/doc/v2.24/Documentation/notation/clef-styles
WHATCLEF_RE = re_module.compile(
    r'^(treble|bass|alto|tenor|soprano|mezzosoprano|baritone|percussion|tab)'
    r'(_8|_15|\^8|\^15)?$'
)

# Key list for transposition math (chromatic scale)
KEYS_CHROMATIC = ['c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b']

# Transposition intervals (semitones up from concert pitch to written pitch)
TRANSPOSITION_INTERVALS = {
    'C': 0,   # Concert pitch
    'Bb': 2,  # Up a major 2nd
    'Eb': 9,  # Up a major 6th
}

# Instrument definitions with written pitch ranges (MIDI note numbers)
# Range is None for instruments that don't need octave optimization
INSTRUMENTS = {
    'Trumpet':     {'transposition': 'Bb', 'clef': 'treble', 'range': (54, 84)},   # F#3-C6
    'Clarinet':    {'transposition': 'Bb', 'clef': 'treble', 'range': (52, 91)},   # E3-G6
    'Tenor Sax':   {'transposition': 'Bb', 'clef': 'treble', 'range': (58, 89)},   # Bb3-F6
    'Alto Sax':    {'transposition': 'Eb', 'clef': 'treble', 'range': (58, 89)},   # Bb3-F6
    'Soprano Sax': {'transposition': 'Bb', 'clef': 'treble', 'range': (58, 89)},   # Bb3-F6
    'Bari Sax':    {'transposition': 'Eb', 'clef': 'treble', 'range': (58, 89)},   # Bb3-F6
    'Trombone':    {'transposition': 'C',  'clef': 'bass',   'range': (40, 70)},   # E2-Bb4
    'Flute':       {'transposition': 'C',  'clef': 'treble', 'range': (60, 96)},   # C4-C7
    'Piano':       {'transposition': 'C',  'clef': 'treble', 'range': None},       # concert pitch — scoring against a treble "reading zone" pushed most of the catalog to +1 (#219)
    'Guitar':      {'transposition': 'C',  'clef': 'treble', 'range': None},
    'Bass':        {'transposition': 'C',  'clef': 'bass',   'range': None},
}


def get_key_offset(from_key, to_key):
    """
    Calculate semitone offset between two keys.
    Example: get_key_offset('c', 'ef') => 3
    """
    # Tolerant read (#240): either argument may arrive in chart form ('Eb') or
    # carry a mode ('efm') from a stored field. Unknown roots still yield 0.
    from_key = normalize_concert_key(from_key or '')
    to_key = normalize_concert_key(to_key or '')

    # Handle enharmonic equivalents
    enharmonic_map = {'df': 'cs', 'gf': 'fs', 'ds': 'ef', 'as': 'bf', 'gs': 'af'}
    from_normalized = enharmonic_map.get(from_key, from_key)
    to_normalized = enharmonic_map.get(to_key, to_key)

    try:
        from_index = KEYS_CHROMATIC.index(from_normalized)
        to_index = KEYS_CHROMATIC.index(to_normalized)
    except ValueError:
        return 0  # Unknown key

    # Signed offset: shortest interval matches LilyPond's \transpose direction
    offset = (to_index - from_index) % 12
    if offset > 6:
        offset -= 12
    return offset


def calculate_optimal_octave(song_title, concert_key, instrument_label):
    """
    Calculate the optimal octave offset for a song/key/instrument combination.

    Returns an integer from -2 to +2, or 0 if calculation isn't possible.
    """
    # Check if instrument needs octave optimization
    instrument = INSTRUMENTS.get(instrument_label)
    if not instrument or instrument['range'] is None:
        return 0

    # Get song's note range and default key
    song_low, song_high = db.get_song_note_range(song_title)
    if song_low is None or song_high is None:
        return 0

    default_key, _, _octave = db.get_song_default_key(song_title)

    # Calculate key offset (semitones from default to target concert key)
    key_offset = get_key_offset(default_key, concert_key)

    # Get instrument transposition offset
    trans_offset = TRANSPOSITION_INTERVALS.get(instrument['transposition'], 0)

    # Calculate written pitch range
    written_low = song_low + key_offset + trans_offset
    written_high = song_high + key_offset + trans_offset

    inst_low, inst_high = instrument['range']

    # Find best octave offset. Order encodes the tie policy: stay at 0 unless
    # a shift fits strictly better; on a genuine +N/-N tie prefer up
    # (feedback_octave_bias). The old ascending >= walk drifted to the highest
    # octave that merely tied (#219).
    best_offset = 0
    best_score = -1

    for octave in [0, 1, -1, 2, -2]:
        adj_low = written_low + (octave * 12)
        adj_high = written_high + (octave * 12)

        # Calculate overlap with instrument range
        overlap_low = max(adj_low, inst_low)
        overlap_high = min(adj_high, inst_high)

        if overlap_high >= overlap_low:
            overlap = overlap_high - overlap_low
            total = adj_high - adj_low
            score = overlap / total if total > 0 else 1.0
        else:
            score = 0

        if score > best_score:
            best_score = score
            best_offset = octave

    return best_offset


def concert_to_written(concert_key, transposition):
    """
    Convert concert key to written key for a given transposition.
    Example: concert_to_written('ef', 'Bb') => 'f'

    Spelling preference: KEYS_CHROMATIC stores some pitches as sharps ('cs',
    'fs') and others as flats ('ef', 'af', 'bf'). When the caller passes a
    flat-spelled key (Db, Gb, etc.) we honor that preference on output too —
    otherwise Db rendered through this function comes out as C#, which sets
    `whatKey = cs` in the wrapper and produces a sharp-spelled chart for a
    song the catalog defines as Db (#33: Body and Soul rendering as C#/D#m
    instead of Db/Ebm).
    """
    # Tolerant read (#240): accept chart form ('Eb') and moded values ('efm')
    # as well as API form. The flat-spelling preference below keys off the
    # normalized root, so 'Db' and 'df' now agree.
    key = normalize_concert_key(concert_key or '')

    # Handle enharmonic equivalents for lookup
    enharmonic_map = {'df': 'cs', 'gf': 'fs', 'ds': 'ef', 'as': 'bf', 'gs': 'af'}
    normalized = enharmonic_map.get(key, key)

    try:
        concert_index = KEYS_CHROMATIC.index(normalized)
    except ValueError:
        return concert_key  # Unknown key, return as-is

    interval = TRANSPOSITION_INTERVALS.get(transposition, 0)
    written_index = (concert_index + interval) % 12
    written = KEYS_CHROMATIC[written_index]

    # If the input was flat-spelled and the result lands on a sharp-spelled
    # enharmonic, map back to the flat. Sharp inputs (cs, fs) keep their sharp
    # spelling so e.g. F# major still renders as F# major.
    flat_inputs = {'c', 'df', 'ef', 'f', 'gf', 'af', 'bf'}
    sharp_to_flat = {'cs': 'df', 'fs': 'gf'}
    if key in flat_inputs and written in sharp_to_flat:
        return sharp_to_flat[written]

    return written


def _sort_key_title(s):
    """Sort key for titles. Folds quote look-alikes to a straight apostrophe
    (#251), strips diacritics, a leading parenthesized prefix, and leading
    articles ("the", "an", "a") so accented titles sort with their base
    letter, "(Je Suis) Seul ce Soir" sorts under S, and "The Sun Rises Every
    Day" sorts under S. Mirrors SortKeyUtils.swift / textNormalize.ts."""
    title = (s.get('title') or '').lower()
    title = title.translate(db.QUOTE_FOLD_MAP)
    title = unicodedata.normalize('NFD', title).encode('ascii', 'ignore').decode()
    if title.startswith('('):
        close = title.find(')')
        if close >= 0:
            title = title[close + 1:].lstrip()
    for article in ('the ', 'an ', 'a '):
        if title.startswith(article):
            return title[len(article):]
    return title


def slugify(text):
    """Convert text to a safe filename slug."""
    import re
    text = text.lower()
    text = re.sub(r'[^\w\s-]', '', text)
    text = re.sub(r'[\s_-]+', '-', text)
    return text.strip('-')


def params_hash(params):
    """
    Generate a short hash of wrapper parameters for cache key.
    Returns empty string if no params, otherwise returns 8-char hash.
    """
    if not params:
        return ""
    # Sort params for deterministic hashing
    sorted_params = json.dumps(params, sort_keys=True)
    return hashlib.md5(sorted_params.encode()).hexdigest()[:8]


def _escape_ly_string(value):
    """Escape a value for safe interpolation inside a LilyPond double-quoted
    string literal. LilyPond strings don't interpret control characters —
    only backslash and the closing quote itself need escaping."""
    return value.replace('\\', '\\\\').replace('"', '\\"')


# The chart-options param whose value is a chord set (#232).
CHORD_SET_PARAM = 'alternateChords'

# Between the preset label and the chord set in the subtitle. Eric's own
# wrapper subtitles join a key and a chord set this way ("Standard Key, Bill
# Evans Chords"), so a chart the app labels reads like one he labelled.
SUBTITLE_SEPARATOR = ', '

# A Core's Customizer block names a choice's values with its default first
# ("alternateChords": [ "hlrb", "oldreal", ... ]). Only the first value is read.
_CUSTOMIZER_CHOICE_RE = r'"{name}"\s*:\s*\[\s*"([^"]*)"'


def customizer_default_choice(core_text, option):
    """The first value the Core's Customizer block lists for `option`, which
    is that song's default; None when the Core has no Customizer entry for it.
    Twin: customizerDefaultChoice in frontend/src/engine/lilypond/subtitleLogic.ts."""
    text = core_text or ''
    start = text.find('"Customizer"')
    if start == -1:
        return None
    match = re_module.search(_CUSTOMIZER_CHOICE_RE.format(name=re_module.escape(option)), text[start:])
    return match.group(1) if match else None


def default_chord_set_for(available_options, read_core_text):
    """The song's default chord set: the first alternateChords value of the
    catalog row's Customizer list (`available_options`), else of the Core's
    own Customizer block (`read_core_text()`, called only then), else None.
    The device resolves it the same way (subtitleLogic.ts defaultChordSetFor),
    so a row with no list and a Drive-held Core agree. Twin cases:
    `defaultCases` in tests/fixtures/chart-subtitle-cases.json."""
    choices = available_options.get('choices') if isinstance(available_options, dict) else None
    values = choices.get(CHORD_SET_PARAM) if isinstance(choices, dict) else None
    if isinstance(values, list) and values and isinstance(values[0], str):
        return values[0]
    return customizer_default_choice(read_core_text() or '', CHORD_SET_PARAM)


def _key_pitch(key):
    """A key's pitch for comparing a preset with a render: lower case, minor
    mark dropped ('efm' -> 'ef'), as presetsLogic.ts stripMode."""
    k = (key or '').lower()
    return k[:-1] if len(k) > 1 and k.endswith('m') else k


def chord_set_labels(registry_payload):
    """{chord set value: display label} from a chart-options registry payload,
    the label Chart Options shows (`label`, else Eric's `description`). Pure."""
    labels = {}
    for choice in _enrich_registry(registry_payload or {}).get('choices', []):
        if choice.get('option') == CHORD_SET_PARAM and choice.get('name') and choice.get('label'):
            labels[choice['name']] = choice['label']
    return labels


def chart_subtitle(params, default_chord_set=None, presets=None, chord_labels=None,
                   concert_key=None, octave_offset=None):
    """The subtitle line for one render (#232, ruled 2026-11-22): the preset
    label, then the chord set; blank for a plain chart. Unescaped.

    - The preset label is `params['singerPreset']`, as the client engraves it.
    - The chord set (`params['alternateChords']`) is named only when it is not
      the song's default (`default_chord_set`, the first value of its Customizer
      list) and the current preset did not set it: a preset that sets
      alternateChords already says so in its label ("Standard Key, Bill Evans
      Chords"). The current preset is the one the label names: its subtitle
      starts the label, and its key (pitch) and octave are the render's
      (`concert_key`, `octave_offset`), as its chip label says. Chart Options
      seeds every choice with its default, so with no known default a chord
      set is never named (it may be the seeded default).
    - Its text is the registry's label for the value (`chord_labels`); a value
      with no label is not named, and neither is one whose label the preset
      label already contains (a route with no presets, such as ly_source).

    Pure. Twin: chartSubtitle in frontend/src/engine/lilypond/subtitleLogic.ts;
    both read tests/fixtures/chart-subtitle-cases.json.
    """
    params = params or {}
    preset = params.get(SINGER_PRESET_PARAM)
    preset = preset if isinstance(preset, str) and preset else ''
    chord = params.get(CHORD_SET_PARAM)
    chord = chord if isinstance(chord, str) and chord else ''
    parts = [preset] if preset else []
    if chord and default_chord_set and chord != default_chord_set:
        preset_sets_it = bool(preset) and concert_key is not None and any(
            isinstance(p, dict)
            and isinstance(p.get('subtitle'), str)
            and isinstance(p.get('options'), dict)
            and p['options'].get(CHORD_SET_PARAM) == chord
            and preset.startswith(f"{p['subtitle']} (")
            and isinstance(p.get('key'), str)
            and _key_pitch(p['key']) == _key_pitch(concert_key)
            and p.get('octave') == (octave_offset or 0)
            for p in (presets or [])
        )
        label = (chord_labels or {}).get(chord)
        if isinstance(label, str) and label and not preset_sets_it and label.lower() not in preset.lower():
            parts.append(label)
    return SUBTITLE_SEPARATOR.join(parts)


def legacy_subtitle(params):
    """The subtitle the wrapper wrote before #232 (the preset label alone,
    #265), unescaped. A cached PDF with no subtitle stamp was drawn with it."""
    preset = (params or {}).get(SINGER_PRESET_PARAM)
    return preset if isinstance(preset, str) and preset else ''


def subtitle_stamp(subtitle):
    """The S3 `subtitleHash` stamp for a subtitle: what tells a cached PDF's
    subtitle from today's without storing the text (S3 metadata is ASCII)."""
    return hashlib.md5((subtitle or '').encode('utf-8')).hexdigest()[:8]


# The server's chord-set labels: Eric's choices.json as the registry route
# serves it (read once at import, like the toggle allowlist above).
CHORD_SET_LABELS = chord_set_labels(_REGISTRY_PAYLOAD)

# The wrapper's page-number line (#1020, ruled 2026-11-22), before the Core
# include. Eric's Include/paperdef.ily and chordsonly-paperdef.ily read it
# since his 908da761 (2026-11-23): `print-page-number = #(if (defined?
# 'printPageNumbers) printPageNumbers inBook)`. A single chart gets his
# top-corner numbers on every page but the first, and a book (which does not
# set it) keeps `inBook`. An Include set from before that line ignores it and
# draws the chart exactly as before (checked with LilyPond 2.26.0).
# Twin: PAGE_NUMBERS_LINE in wrapperLogic.ts.
WRAPPER_PAGE_NUMBERS_LINE = 'printPageNumbers = ##t'

# The engraving date (#232, ruled 2026-11-22): the wrapper sets `now`, which
# Eric's Include/utilities.ily keeps since his 0b356b62 (2026-11-23):
# `now = #(if (defined? 'now) now "")`. His layouts print it in their existing
# `\now " " \headerCopyright` slot, so the copyright line reads
# "2026-11-23 © 1931 Bourne Co.". An Include set from before that line resets
# `now` to "" and draws the chart exactly as before (checked with 2.26.0).
# The day is the calendar day in America/Los_Angeles, as YYYY-MM-DD.
# Twin: engravingDate in wrapperLogic.ts; both read the engravingDateCases of
# tests/fixtures/chart-subtitle-cases.json.
ENGRAVING_DATE_FALLBACK_ZONE = timezone(timedelta(hours=-8), 'PST')


def _engraving_date_zone(load=ZoneInfo):
    """America/Los_Angeles, or PST all year when the zone cannot load (no tz
    database in the image; requirements.txt ships tzdata for this). The day
    then turns an hour late in summer, which beats refusing to boot; the
    fallback is logged as a warning so it does not pass unseen."""
    try:
        return load('America/Los_Angeles')
    except ZoneInfoNotFoundError as e:
        log_event('engraving_date_zone_fallback', level='warning', zone='America/Los_Angeles',
                  fallback='UTC-08:00', error=f'{type(e).__name__}: {e}')
        return ENGRAVING_DATE_FALLBACK_ZONE


ENGRAVING_DATE_ZONE = _engraving_date_zone()


def _engraving_clock():
    """The wall clock the engraving date reads (UTC); tests patch it."""
    return datetime.now(timezone.utc)


def engraving_date(at=None):
    """The engraving date for a compile at `at` (an aware datetime, default
    now): the calendar day in America/Los_Angeles, 'YYYY-MM-DD'."""
    at = _engraving_clock() if at is None else at
    if at.tzinfo is None:
        raise ValueError('engraving_date needs an aware datetime')
    return at.astimezone(ENGRAVING_DATE_ZONE).strftime('%Y-%m-%d')


def generate_wrapper_content(core_file, target_key, clef, instrument="", octave_offset=0, source='standard', params=None,
                             subtitle=None, engraved_on=None):
    """Generate LilyPond wrapper file content.

    Args:
        octave_offset: Integer from -2 to +2. Positive = up, negative = down.
                       LilyPond syntax: ' = up one octave, , = down one octave
        source: 'standard' or 'custom' - determines Core file path
        params: Dict of wrapper parameters (e.g., {'useSimpleChords': True})
        subtitle: The subtitle line, unescaped (chart_subtitle's result). None
                  writes the preset label alone, as before #232.
        engraved_on: The engraving date (engraving_date's result), written as
                  `now = "..."` after the page-number line (#232). None writes
                  no date line, so a caller that does not engrave a chart for
                  a person (tools, parity checks) keeps its wrapper as before.

    The wrapper asks for page numbers (`printPageNumbers = ##t`, #1020); see
    WRAPPER_PAGE_NUMBERS_LINE and ENGRAVING_DATE_ZONE for what Eric's Include
    files do with each line.
    """
    # bassKey is always the key without octave modifier
    bass_key = target_key.rstrip(',')

    # For bass clef, whatKey starts one octave down
    what_key = f"{target_key}," if base_clef(clef) == "bass" else target_key

    # Apply octave offset: ' = up, , = down
    if octave_offset > 0:
        what_key += "'" * octave_offset
    elif octave_offset < 0:
        what_key += "," * abs(octave_offset)

    # Core file path depends on source
    if source == 'custom':
        core_include = f'../../custom-charts/Core/{core_file}'
    else:
        core_include = f'../Core/{core_file}'

    # whatClef may be overridden by params (Stage 4 chart-options modal).
    # Eric's clarification: whatClef lives outside the Customizer system —
    # it's a universal option, not a per-song toggle/choice.
    what_clef = (params or {}).get('whatClef') or clef

    # #265: a preset-driven render carries its label here for the subtitle.
    # Popped out like whatClef so it isn't ALSO emitted as a generic
    # `singerPreset = "..."` LilyPond variable no Core file reads.
    singer_preset = (params or {}).get(SINGER_PRESET_PARAM)

    # Build parameter lines for LilyPond. whatClef/singerPreset are rendered
    # (or consumed) outside this loop so an override does not duplicate the
    # assignment.
    param_lines = ""
    if params:
        for param_name, param_value in sorted(params.items()):
            if param_name in ('whatClef', SINGER_PRESET_PARAM):
                continue
            if param_name in KNOWN_STRING_PARAMS:
                param_lines += f'{param_name} = "{param_value}"\n'
            else:
                ly_value = "##t" if param_value else "##f"
                param_lines += f'{param_name} = {ly_value}\n'

    # subtitle is blank for plain renders (#228) — Eric's Core files do
    # `headerSubtitle = \\subtitle`, so the variable must stay defined, but we
    # don't inject the instrument label (it printed a meaningless "Piano"
    # under the title on every concert-pitch chart). When a singer preset
    # drove this render, #265 puts that preset's label in the subtitle
    # instead, so the printed chart says whose key it is; #232 adds a
    # hand-chosen chord set after it (chart_subtitle, passed in as `subtitle`).
    if subtitle is None:
        subtitle = singer_preset or ""
    subtitle = _escape_ly_string(subtitle)
    date_line = f'now = "{_escape_ly_string(engraved_on)}"\n' if engraved_on is not None else ''

    return f'''%% -*- Mode: LilyPond -*-

\\version "2.24.0"

\\include "english.ly"

subtitle = "{subtitle}"
whatKey = {what_key}
bassKey = {bass_key}
whatClef = "{what_clef}"
{param_lines}{WRAPPER_PAGE_NUMBERS_LINE}
{date_line}
\\include "{core_include}"
'''


@app.route('/api/v2/cached-keys')
@requires_auth
@verify_firebase_token
def get_all_cached_keys():
    """
    Get all cached keys for all songs in a single request.

    Query params:
        transposition: C, Bb, or Eb (required)
        clef: treble or bass (default: treble)

    Returns:
    {
        "cached_keys": {
            "502-blues": ["a", "bf"],
            "autumn-leaves": ["g", "ef"],
            ...
        }
    }
    """
    # Get transposition from query params
    transposition = request.args.get('transposition', 'C')
    if transposition not in VALID_TRANSPOSITIONS:
        return jsonify({'error': f'Invalid transposition. Must be one of: {", ".join(VALID_TRANSPOSITIONS)}'}), 400

    clef = request.args.get('clef', 'treble')
    if not CLEF_FIELD_RE.match(clef):
        clef = 'treble'

    cached_keys = {}

    if s3_client:
        try:
            # List all generated PDFs
            paginator = s3_client.get_paginator('list_objects_v2')
            pages = paginator.paginate(Bucket=S3_BUCKET, Prefix='generated/')

            for page in pages:
                for obj in page.get('Contents', []):
                    # LilyPond generate writes
                    #   {slug}-{concert_key}-{transposition}-{clef}-{render_octave}[-{p_hash}].pdf
                    # (app.py _handle_lilypond_generate). The old rsplit('-', 3)
                    # parser assumed a 4-segment name and so matched NOTHING
                    # current — the octave/p_hash tail shifted every field, and the
                    # slug's own hyphens made a fixed split ambiguous anyway. The
                    # endpoint is live (old iOS builds' CachedKeysStore → BrowseView chips), so
                    # this was a silent-empty feature, not dead code (deep review
                    # 2026-07-12). Anchor on the transposition+clef pair instead:
                    # transposition tokens are uppercase (C/Bb/Eb) and slugs are
                    # lowercased, so the pair can't collide with slug words.
                    key = obj['Key']
                    if not key.endswith('.pdf'):
                        continue

                    filename = key.replace('generated/', '').replace('.pdf', '')
                    tokens = filename.split('-')

                    song_slug = concert_key = None
                    for i in range(2, len(tokens) - 1):
                        if (tokens[i] in VALID_TRANSPOSITIONS
                                and tokens[i + 1] in VALID_CLEFS
                                and tokens[i - 1] in VALID_KEYS):
                            song_slug = '-'.join(tokens[:i - 1])
                            concert_key = tokens[i - 1]
                            file_trans = tokens[i]
                            file_clef = tokens[i + 1]
                            break

                    if song_slug is None:
                        continue

                    # Filter by transposition and clef
                    if file_trans == transposition and file_clef == clef:
                        if song_slug not in cached_keys:
                            cached_keys[song_slug] = []
                        if concert_key not in cached_keys[song_slug]:
                            cached_keys[song_slug].append(concert_key)

        except ClientError as e:
            print(f"⚠️  Error listing cached keys: {e}")

    response = make_response(jsonify({
        'cached_keys': cached_keys,
        'transposition': transposition,
        'clef': clef
    }))

    # Cache for 5 minutes
    return add_cache_headers(response, max_age=300)


@app.route('/api/v2/songs/<path:song_title>/cached')
@requires_auth
@verify_firebase_token
def get_cached_keys(song_title):
    """
    Get list of cached concert keys for a song, filtered by transposition.

    Query params:
        transposition: C, Bb, or Eb (required)

    Returns:
    {
        "default_key": "g",              // Default concert key
        "cached_concert_keys": ["c", "g"]  // Concert keys cached for this transposition
    }
    """
    # Get transposition from query params
    transposition = request.args.get('transposition', 'C')
    if transposition not in VALID_TRANSPOSITIONS:
        return jsonify({'error': f'Invalid transposition. Must be one of: {", ".join(VALID_TRANSPOSITIONS)}'}), 400

    # Get clef based on transposition (bass clef for C+bass instruments handled by frontend)
    clef = request.args.get('clef', 'treble')
    if not CLEF_FIELD_RE.match(clef):
        clef = 'treble'

    # Get default key from database (tolerant read, #240)
    default_key, _, _octave = db.get_song_default_key(song_title)
    default_key = normalize_lily_key(default_key or 'c')

    # Verify song exists
    if not db.song_exists(song_title):
        return jsonify({'error': f'Song not found: {song_title}'}), 404

    cached_concert_keys = []

    # Check S3 for cached versions matching this transposition
    if s3_client:
        slug = slugify(song_title)
        prefix = f"generated/{slug}-"

        try:
            response = s3_client.list_objects_v2(
                Bucket=S3_BUCKET,
                Prefix=prefix
            )

            for obj in response.get('Contents', []):
                # Parse from filename: {slug}-{concert_key}-{transposition}-{clef}.pdf
                filename = obj['Key'].replace(prefix, '').replace('.pdf', '')
                parts = filename.split('-')
                # Expected: [concert_key, transposition, clef]
                if len(parts) >= 3:
                    file_concert_key = parts[0]
                    file_transposition = parts[1]
                    file_clef = parts[2]

                    # Filter by transposition and clef
                    if file_transposition == transposition and file_clef == clef:
                        cached_concert_keys.append(file_concert_key)

        except ClientError as e:
            print(f"⚠️  Error listing cached keys: {e}")

    return jsonify({
        'default_key': default_key,
        'cached_concert_keys': cached_concert_keys
    })


def _load_song_metadata(song_title):
    """Look up song format/files/params — Firestore first, catalog.db fallback.

    Returns a dict with keys: fmt, core_files, available_params, core_modified,
    source, song_doc. Returns None if the song is not found.
    """
    # Stage 4: detect title aliasing for observability. resolve_title's various
    # fallbacks (TITLE_RENAME_MAP, filename_title, LIKE-pattern variants) all
    # land here as a canonical title that differs from the request input.
    try:
        canonical = db.canonical_title(song_title)
        if canonical and canonical != song_title:
            log_event('title_alias_fired',
                      requested=song_title, resolved=canonical)
    except Exception:
        pass  # never block dispatch on instrumentation

    song_doc = get_published_song(song_title) if firestore_db else None
    if song_doc:
        fmt = song_doc.get('format', 'standard')
        core_files = song_doc.get('coreFiles') or []
        available_params = set(song_doc.get('availableParams') or [])
        available_options = song_doc.get('availableOptions') or None
        core_modified = song_doc.get('coreModified')
        source = 'custom' if fmt == 'custom' else 'standard'
    else:
        raw_source = db.get_song_source(song_title)
        fmt = SOURCE_TO_FORMAT.get(raw_source, 'standard')
        core_files = db.get_core_files(song_title)
        available_params = set(db.get_song_available_params(song_title))
        song_row = db.get_song_by_title(song_title) or {}
        available_options = song_row.get('available_options') or None
        core_modified = db.get_song_core_modified(song_title)
        source = 'custom' if raw_source == 'custom' else 'standard'

    if not core_files and fmt not in ('barstock', 'pdf-upload'):
        return None

    # Stage 4: merge new Customizer-block param names into the legacy
    # available_params set so per-song validation accepts them. Without this,
    # every Customizer-driven choice (singerGender, alternateChords, etc.)
    # would 400 on songs whose legacy extract_available_params() returned
    # empty — which is most of them post-overhaul.
    if isinstance(available_options, dict):
        available_params = set(available_params)
        available_params.update(available_options.get('toggles') or [])
        available_params.update((available_options.get('choices') or {}).keys())

    # whatClef is universal — every lead sheet accepts it (Eric 2026-04-27).
    # hideLyrics is universal post-92c357d3 (Include/*.ily guards).
    # printNoteNames and multiMeasureChords are personal params applied to every
    # render (#140 Part C, #524). See ALWAYS_ALLOWED_PARAMS.
    available_params = set(available_params) | ALWAYS_ALLOWED_PARAMS

    return {
        'fmt': fmt,
        'core_files': core_files,
        'available_params': available_params,
        'available_options': available_options,
        'core_modified': core_modified,
        'source': source,
        'song_doc': song_doc,
    }


def _compute_lilypond_cache_target(args, song_meta):
    """Compute the S3 cache key + expected metadata for a LilyPond generate request.

    Pure given args/song_meta and the current catalog.db state (via db.get_include_version
    / db.get_song_by_title) — no S3 calls, no compilation. Extracted out of
    _handle_lilypond_generate (#248) so the request handler and the local pre-warm CLI
    (tools/prewarm_pdfs.py) compute the exact same key/metadata from the exact same logic;
    a hand-duplicated key formula would risk the CLI uploading near-miss cache objects.

    Returns None if the song has no core file (caller returns 404).
    """
    song_title = args['song_title']
    concert_key = args['concert_key']
    transposition = args['transposition']
    clef = args['clef']
    instrument_label = args['instrument_label']
    octave_offset_provided = args['octave_offset_provided']
    octave_offset = args['octave_offset']
    wrapper_params = args['wrapper_params']

    fmt = song_meta['fmt']
    source = song_meta['source']
    core_modified = song_meta['core_modified']
    core_files = song_meta['core_files']
    core_file = core_files[0] if core_files else None

    if not core_file:
        return None

    s3_bucket = S3_CUSTOM_BUCKET if fmt == 'custom' else S3_BUCKET

    include_version = db.get_include_version('custom' if fmt == 'custom' else 'standard')

    if not octave_offset_provided and instrument_label:
        octave_offset = calculate_optimal_octave(song_title, concert_key, instrument_label)

    # Apply per-song base octave from static wrapper (treble clef only).
    # whatkey_octave captures whether the song's melody is in a higher octave
    # (e.g., c' vs c in the standard wrapper's whatKey). It goes into the
    # rendered wrapper and the cache key, but NOT into the response's
    # octave_offset: it's a render baseline, not a user-visible offset, and
    # old iOS builds adopt the response value verbatim (#219).
    render_octave = octave_offset
    if base_clef(clef) != 'bass' and source == 'standard':
        song_data = db.get_song_by_title(song_title)
        whatkey_octave = song_data.get('whatkey_octave', 0) if song_data else 0
        render_octave = octave_offset + whatkey_octave

    written_key = concert_to_written(concert_key, transposition)

    default_chord_set, presets = _subtitle_context(song_title, song_meta, wrapper_params, core_file, source)
    subtitle = chart_subtitle(wrapper_params, default_chord_set, presets, CHORD_SET_LABELS,
                              concert_key, octave_offset)

    slug = slugify(song_title)
    p_hash = params_hash(wrapper_params)
    if p_hash:
        file_base = f"{slug}-{concert_key}-{transposition}-{clef}-{render_octave}-{p_hash}"
    else:
        file_base = f"{slug}-{concert_key}-{transposition}-{clef}-{render_octave}"
    s3_key = f"generated/{file_base}.pdf"

    return {
        'song_title': song_title,
        'song_id': (song_meta.get('song_doc') or {}).get('songID'),
        'core_file': core_file,
        'source': source,
        'core_modified': core_modified,
        's3_bucket': s3_bucket,
        's3_key': s3_key,
        'include_version': include_version,
        'octave_offset': octave_offset,
        'render_octave': render_octave,
        'written_key': written_key,
        'file_base': file_base,
        'subtitle': subtitle,
        # _lilypond_cache_stale_reason compares these with a cached PDF (#232).
        'subtitle_hash': subtitle_stamp(subtitle),
        'legacy_subtitle_matches': subtitle == legacy_subtitle(wrapper_params),
        # The date a compile now would write (#232). Not in the S3 key: a
        # cached PDF keeps the day it was engraved (its `engravedOn` stamp).
        'engraved_on': engraving_date(),
    }


def _read_core_text(core_file, source):
    """The Core's text as the wrapper includes it ('' when it cannot be read)."""
    rel = f'../../custom-charts/Core/{core_file}' if source == 'custom' else f'../Core/{core_file}'
    try:
        return (GENERATED_DIR / rel).read_text(encoding='utf-8')
    except (OSError, UnicodeDecodeError):
        return ''


def _subtitle_context(song_title, song_meta, wrapper_params=None, core_file=None, source='standard'):
    """(default chord set, presets) for chart_subtitle: default_chord_set_for
    (the row's Customizer list, else the Core's, read only when the params
    carry a chord set), and the song's wrapper presets (Firestore doc first,
    catalog.db row otherwise). Either may be None/[] when the song does not
    say."""
    default_chord_set = None
    if CHORD_SET_PARAM in (wrapper_params or {}):
        default_chord_set = default_chord_set_for(
            song_meta.get('available_options'),
            lambda: _read_core_text(core_file, source) if core_file else '')
    song_doc = song_meta.get('song_doc')
    if song_doc:
        presets = song_doc.get('presets') or []
    else:
        song_row = db.get_song_by_title(song_title) or {}
        presets = song_row.get('presets') or []
    return default_chord_set, presets if isinstance(presets, list) else []


# S3 metadata `pageStarts` (read back lowercased as `pagestarts`) records how
# the page-start compile went, as `<version>:<token>` (#650). The token is the
# helper's outcome (converged, converged-with-extras, capped, single-page,
# fell-back, without-include) with `-transient` appended when the fallback came
# from something that may not recur. A PDF from before the feature carries no
# field at all and never reads as stale on its account (no whole-cache
# re-render through live traffic, controller 2026-09-26). A marker that IS
# present but has no version (written by #648 before #651) or another version
# is stale and recompiles once; the upload then writes the current version
# (ruled 2026-10-22, #650 item 2).
#
# PAGE_STARTS_MARKER_VERSION — bump it (v1 -> v2) when the include, the
# sidecar contract or the convergence rule changes in a way that every PDF
# cached under the old version must pick up. The cost is a compile storm:
# every cached object carrying the old version recompiles once on its next
# request (and the next prewarm walks them all), so prewarm on the mini
# first. Do not bump it for a change that only matters to new renders.
PAGE_STARTS_MARKER_VERSION = 'v1'
PAGE_STARTS_TRANSIENT_SUFFIX = '-transient'
PAGE_STARTS_TRANSIENT_STALE_REASON = 'page-starts-transient-fallback'
# `pageStartsAttempts` (read back `pagestartsattempts`): how many transient
# uploads in a row this cache entry has had; `pageStartsFirstAttempt`
# (`pagestartsfirstattempt`, UTC, PAGE_STARTS_TIME_FORMAT): when the first of
# them was uploaded. A transient entry is re-rendered only while the count is
# under the cap AND the first attempt is less than the window ago; after
# either, whichever comes first, its fallback is accepted as the
# deterministic outcome, so a chart whose later passes always time out stops
# recompiling up to three LilyPond passes on every request (#650 item 1,
# ruled 2026-10-22: 3 attempts or 24 hours).
PAGE_STARTS_MAX_TRANSIENT_ATTEMPTS = 3
PAGE_STARTS_TRANSIENT_WINDOW_S = 24 * 60 * 60
PAGE_STARTS_TIME_FORMAT = '%Y-%m-%dT%H:%M:%SZ'


def _page_starts_marker(outcome, transient):
    """The versioned `pageStarts` value for one upload."""
    token = f'{outcome}{PAGE_STARTS_TRANSIENT_SUFFIX}' if transient else outcome
    return f'{PAGE_STARTS_MARKER_VERSION}:{token}'


def _page_starts_marker_version(value):
    """The `<version>` of a pageStarts marker, '' for one without a version."""
    version, sep, _token = (value or '').partition(':')
    return version if sep else ''


def _page_starts_marker_is_transient(value):
    """True only for a current-version marker whose token says transient.
    The version check in _lilypond_cache_stale_reason runs first, so a marker
    of any other version never reaches here as a hit."""
    version, sep, token = (value or '').partition(':')
    return bool(sep) and version == PAGE_STARTS_MARKER_VERSION and token.endswith(PAGE_STARTS_TRANSIENT_SUFFIX)


def _page_starts_attempts(metadata):
    """Transient attempts recorded on a cached entry (lowercased S3 metadata).
    Missing or unparseable counts as 1: the entry itself was one attempt."""
    try:
        return max(1, int(metadata.get('pagestartsattempts', '')))
    except (TypeError, ValueError):
        return 1


def _page_starts_now():
    """Wall clock (epoch seconds) for the transient window; tests patch it."""
    return time.time()


def _page_starts_timestamp(now):
    """`now` (epoch seconds) as the UTC stamp written to pageStartsFirstAttempt."""
    return datetime.fromtimestamp(now, timezone.utc).strftime(PAGE_STARTS_TIME_FORMAT)


def _page_starts_first_attempt(metadata):
    """Epoch seconds of the entry's first transient attempt, or None when the
    stamp is missing or unreadable (an entry written before the stamp
    existed, #651): such an entry is governed by its attempt count alone
    until its next transient upload stamps a time."""
    value = metadata.get('pagestartsfirstattempt')
    if not value:
        return None
    try:
        return datetime.strptime(value, PAGE_STARTS_TIME_FORMAT).replace(
            tzinfo=timezone.utc).timestamp()
    except (TypeError, ValueError):
        return None


# Songs already reported as catalog entries without core_modified (#647), so
# the warning fires once per song per process, not on every cache hit.
_CORE_MODIFIED_MISSING_LOGGED = set()
_CORE_MODIFIED_MISSING_LOCK = threading.Lock()


def _log_core_modified_missing_once(song_id, song_title):
    key = song_id or song_title
    with _CORE_MODIFIED_MISSING_LOCK:
        if key in _CORE_MODIFIED_MISSING_LOGGED:
            return
        _CORE_MODIFIED_MISSING_LOGGED.add(key)
    log_event('catalog_core_modified_missing', level='warning', song_id=song_id, title=song_title)


def _lilypond_cache_stale_reason(target, metadata, now=None):
    """Pure apart from a one-shot log and the clock: compare cached S3 object
    metadata against an expected cache target.

    `target` is a _compute_lilypond_cache_target() result. `metadata` is S3's
    head_object 'Metadata' dict (S3 lowercases keys on read: includeversion,
    coremodified). `now` (epoch seconds) bounds the transient window and
    defaults to the wall clock. Returns a human-readable stale reason, or
    None when the cached object matches — a genuine hit. Shared by
    _handle_lilypond_generate's HEAD-check and tools/prewarm_pdfs.py's
    dry-run reporting (#248) so "is this a hit" means exactly the same thing
    in both places.
    """
    include_version = target['include_version']
    core_modified = target['core_modified']
    cached_include_version = metadata.get('includeversion')
    cached_core_modified = metadata.get('coremodified')

    if include_version and cached_include_version != include_version:
        return f"includeVersion {cached_include_version} != {include_version}"
    # A cached object with no stamp predates it and recompiles once (the upload
    # writes coreModified whenever the target has one). A catalog entry with no
    # core_modified is a catalog defect, not a cache one: serve the cache (#647).
    if core_modified and not cached_core_modified:
        return f"core_modified missing on cached object (catalog {core_modified})"
    if core_modified and cached_core_modified != core_modified:
        return f"core_modified {cached_core_modified} != {core_modified}"
    if not core_modified:
        _log_core_modified_missing_once(target.get('song_id'), target.get('song_title'))
    # The subtitle (#232). Only a PDF whose subtitle differs from today's
    # recompiles: its `subtitleHash` stamp is another subtitle's (a chord-set
    # label renamed, say), or it has no stamp and today's subtitle is not the
    # preset label alone it was drawn with (a hand-chosen chord set). Every
    # other cached PDF stays a hit, so the change brings no compile storm.
    if 'subtitle_hash' in target:
        cached_subtitle = metadata.get('subtitlehash')
        if cached_subtitle is None:
            if not target.get('legacy_subtitle_matches', True):
                return "subtitle changed (no subtitleHash on cached object)"
        elif cached_subtitle != target['subtitle_hash']:
            return f"subtitleHash {cached_subtitle} != {target['subtitle_hash']}"
    # The engraving date (#232). A PDF with no `engravedOn` stamp was drawn by a
    # wrapper that wrote no date and recompiles once. A stamped PDF is a hit
    # whatever its day: it shows when it was engraved, and the cache never goes
    # stale by the calendar. Whether the date printed is the Include set's
    # business: an older set ignores the line, and its includeVersion differs.
    if 'engraved_on' in target and not metadata.get('engravedon'):
        return "no engravedOn stamp on cached object (drawn before the engraving date)"
    # Page-start clef + key (Lane A). A MISSING pageStarts field is deliberately
    # NOT stale — every PDF cached before the feature lacks it, and re-staling
    # the whole cache through live traffic is ruled out (controller,
    # 2026-09-26). A marker of another version (or none) recompiles once
    # (#650 item 2); a current-version transient fallback is stale while it
    # has attempts and time left (#650 item 1).
    marker = metadata.get('pagestarts')
    if marker and _page_starts_marker_version(marker) != PAGE_STARTS_MARKER_VERSION:
        return f"pageStarts marker {marker!r} is not version {PAGE_STARTS_MARKER_VERSION}"
    if (_page_starts_marker_is_transient(marker)
            and _page_starts_attempts(metadata) < PAGE_STARTS_MAX_TRANSIENT_ATTEMPTS):
        first_attempt = _page_starts_first_attempt(metadata)
        if now is None:
            now = _page_starts_now()
        if first_attempt is None or now - first_attempt < PAGE_STARTS_TRANSIENT_WINDOW_S:
            return PAGE_STARTS_TRANSIENT_STALE_REASON
    return None


# Artifacts LilyPond (and we) can drop next to a `-o Generated/<base>` run.
# .ly is our wrapper; the rest are LilyPond outputs (.midi only when the Core
# defines a \midi block, .ps/.log/.png from alternate backends and failures).
_COMPILE_ARTIFACT_SUFFIXES = ('.ly', '.pdf', '.midi', '.mid', '.ps', '.log', '.png')


def _cleanup_compile_artifacts(compile_base, keep_suffixes=()):
    """Delete one request's LilyPond scratch files — and nothing else.

    Safety rests entirely on `compile_base` carrying a per-request uuid4 nonce
    (see _handle_lilypond_generate): every path removed here is an EXACT
    `<compile_base><suffix>` match, so a concurrent request compiling the same
    song — same file_base, different nonce — can never be touched. Matching by
    prefix would not be safe: file_base itself ends in an 8-hex params_hash, so
    one request's compile_base can in principle be a prefix of another's.

    `keep_suffixes` spares the local-fallback PDF, which is served off disk by
    /generated/<filename> when S3 is unavailable.
    """
    for suffix in _COMPILE_ARTIFACT_SUFFIXES + _PAGE_START_ARTIFACT_SUFFIXES:
        if suffix in keep_suffixes:
            continue
        (GENERATED_DIR / f'{compile_base}{suffix}').unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# Clef + key signature at the top of every page (Lane A).
#
# LilyPond only knows where each page starts after it has broken the pages,
# and can only force a clef/key at a page start it already knows. So a chart
# compiles once with lilypond/page-start-clef-key.ily loaded through a
# per-compile settings file (-dinclude-settings) that reports the page starts
# to a `.pagestarts` sidecar; a multi-page chart then recompiles with those
# locations, up to page_start_passes.MAX_PASSES. Pass one's PDF is pixel-
# identical to a compile without the include, and every later-pass failure
# ships the best PDF already produced, so nothing here can fail a request that
# would succeed without it.
#
# Pass N writes <out_base>.passN.pagestart-settings.ly and
# <out_base>.passN.pagestarts; pass one's LilyPond output keeps the plain
# <out_base> name (so today's PDF path is unchanged), later passes write
# <out_base>.passN.pdf so an earlier PDF survives as the fallback.
# ---------------------------------------------------------------------------

# Resolved next to app.py (the Dockerfile COPYs it to /app/lilypond/) and
# handed to LilyPond as an absolute path: LilyPond's cwd is the sources root.
PAGE_START_INCLUDE = Path(__file__).resolve().parent / 'lilypond' / 'page-start-clef-key.ily'

PAGE_START_FIRST_PASS_TIMEOUT_S = 60   # pass one: exactly today's limit
PAGE_START_TOTAL_BUDGET_S = 90         # passes two and three share what is left
PAGE_START_MIN_PASS_S = 5              # a later pass needs at least this much

PAGE_START_CONVERGED = 'converged'
# Every page start has its clef+key, but some forced location is not a page
# start (a clef+key mid-page) and no pass was left to prune it, or pruning
# moved a page start off the list (#650 item 3).
PAGE_START_CONVERGED_WITH_EXTRAS = 'converged-with-extras'
PAGE_START_CAPPED = 'capped'
PAGE_START_FELL_BACK = 'fell-back'
PAGE_START_SINGLE_PAGE = 'single-page'
PAGE_START_NO_PDF = 'no-pdf'
PAGE_START_WITHOUT_INCLUDE = 'without-include'  # pass one ran exactly as before Lane A

_PAGE_START_ARTIFACT_SUFFIXES = tuple(
    f'.pass{n}{suffix}'
    for n in range(1, page_start_passes.MAX_PASSES + 1)
    # .pagestarts.tmp: the include writes the report there and renames it
    # into place, so a write cut short leaves only the temp file (#650).
    for suffix in ('.pagestart-settings.ly', '.pagestarts', '.pagestarts.tmp')
) + tuple(
    f'.pass{n}{suffix}'
    for n in range(2, page_start_passes.MAX_PASSES + 1)
    for suffix in _COMPILE_ARTIFACT_SUFFIXES
)


class PageStartCompile(NamedTuple):
    """What compile_lilypond_with_page_starts ran and which PDF it chose.

    pdf_path      the PDF to ship, or None when pass one produced no PDF
    stderr        stderr of the pass that produced pdf_path (pass one's when None)
    passes        LilyPond invocations run
    outcome       one of the PAGE_START_* outcome strings
    shipped_pass  which pass produced pdf_path (1-based; 1 when None)
    pages         page count the shipped pass reported, None if unknown
    locations     page-start locations the shipped pass was given
    elapsed_ms    wall time of every pass together
    detail        why it fell back, '' otherwise
    transient     True when a fallback was caused by something that may not
                  recur (a later-pass timeout, budget skip, or unexpected
                  exception; a settings file that could not be written; a
                  pass that wrote a PDF but no sidecar); the handler marks
                  that upload stale so the next request re-renders it, up to
                  PAGE_STARTS_MAX_TRANSIENT_ATTEMPTS times or for
                  PAGE_STARTS_TRANSIENT_WINDOW_S after the first attempt,
                  whichever comes first
    """
    pdf_path: Optional[Path]
    stderr: str
    passes: int
    outcome: str
    shipped_pass: int
    pages: Optional[int]
    locations: tuple
    elapsed_ms: int
    detail: str = ''
    transient: bool = False


def _page_start_pass_files(out_dir, out_base, pass_number):
    """(-o target, pdf, settings file, sidecar) for one pass."""
    target = out_dir / (out_base if pass_number == 1 else f'{out_base}.pass{pass_number}')
    return (
        target,
        target.with_name(f'{target.name}.pdf'),
        out_dir / f'{out_base}.pass{pass_number}.pagestart-settings.ly',
        out_dir / f'{out_base}.pass{pass_number}.pagestarts',
    )


class _SettingsWriteError(Exception):
    """Writing a pass's settings file failed (the OSError is __cause__)."""


_SIDECAR_MISSING = 'sidecar missing'


def _read_page_starts(sidecar):
    """Parsed sidecar, or (None, reason) — never raises. A missing sidecar
    after a pass that wrote a PDF is the environment, not the chart (#650), so
    its reason is _SIDECAR_MISSING; a present-but-unparseable one is not."""
    try:
        return page_start_passes.parse_page_starts(sidecar.read_text()), ''
    except FileNotFoundError:
        return None, _SIDECAR_MISSING
    except (OSError, ValueError) as e:
        return None, f'sidecar unreadable ({e})'


def compile_lilypond_with_page_starts(wrapper_path, out_dir, out_base, cwd, *,
                                      file_base=None,
                                      include_path=None,
                                      first_pass_timeout=PAGE_START_FIRST_PASS_TIMEOUT_S,
                                      total_budget=PAGE_START_TOTAL_BUDGET_S,
                                      min_pass_time=PAGE_START_MIN_PASS_S):
    """Compile one wrapper with clef + key at every page start. Returns PageStartCompile.

    wrapper_path  the wrapper .ly (its relative \\include of ../Core resolves
                  from where it sits, as today)
    out_dir       where the per-pass PDFs, settings files and sidecars go
    out_base      name stem for everything written to out_dir
    cwd           LilyPond's working directory (the sources root in the app)
    file_base     label for the log lines (defaults to out_base)

    Pass one keeps today's contract exactly: timeout=first_pass_timeout, and
    subprocess.TimeoutExpired propagates to the caller. A missing pass-one PDF
    is retried once without the include; if that has no PDF either, the result
    is pdf_path=None with the retry's stderr. Everything after pass one
    degrades instead of failing: a timeout, missing PDF, or a budget of under
    min_pass_time seconds left ships the best earlier PDF; a nonzero exit that
    still wrote a PDF is only a warning; a missing/unparseable sidecar ships
    that pass's own PDF and stops — except on the pruning pass, where the
    pass before it (known to cover every page start) ships instead. See
    page_start_passes.next_action for which pass ships on convergence. If the include is missing or pass one's
    settings file cannot be written, pass one runs exactly as it did before
    this feature (no -dinclude-settings), once, with a warning.

    The caller holds NATIVE_PDF_SEMAPHORE; this function does not. It never
    deletes its own files — the caller cleans out_dir by out_base.
    """
    t0 = time.monotonic()
    label = file_base or out_base
    out_dir = Path(out_dir).absolute()
    wrapper_path = Path(wrapper_path).absolute()
    include_path = Path(include_path or PAGE_START_INCLUDE).absolute()

    def elapsed_ms():
        return int((time.monotonic() - t0) * 1000)

    def run_pass(pass_number, locations, timeout):
        target, pdf, settings, sidecar = _page_start_pass_files(out_dir, out_base, pass_number)
        # A stale sidecar or PDF would read as this pass's result.
        sidecar.unlink(missing_ok=True)
        sidecar.with_name(f'{sidecar.name}.tmp').unlink(missing_ok=True)
        pdf.unlink(missing_ok=True)
        try:
            settings.write_text(page_start_passes.render_settings(
                str(sidecar), locations, str(include_path)))
        except OSError as e:
            raise _SettingsWriteError(e) from e
        result = subprocess.run(
            ['lilypond', f'-dinclude-settings={settings}', '-o', str(target), str(wrapper_path)],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return result, pdf, sidecar

    def warn(message):
        print(f"⚠️  page-start {label}: {message}")

    def run_pass_one_without_include(why, transient=False):
        # Pass one gains no failure mode of its own: without the include (or
        # its settings file) it is exactly the pre-Lane-A compile, one pass.
        warn(f'{why}; compiling once without the page-start include')
        target, pdf, _settings, _sidecar = _page_start_pass_files(out_dir, out_base, 1)
        pdf.unlink(missing_ok=True)
        result = subprocess.run(
            ['lilypond', '-o', str(target), str(wrapper_path)],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=first_pass_timeout,
        )
        if not pdf.exists():
            return PageStartCompile(None, result.stderr, 1, PAGE_START_NO_PDF, 1, None, (),
                                    elapsed_ms(), why)
        return PageStartCompile(pdf, result.stderr, 1, PAGE_START_WITHOUT_INCLUDE, 1, None, (),
                                elapsed_ms(), why, transient=transient)

    # Pass one — TimeoutExpired propagates, as it always has. A missing include
    # is packaging (deterministic); a settings file that cannot be written is
    # the environment (disk, permissions), so that fallback is transient.
    if not include_path.is_file():
        return run_pass_one_without_include(f'include missing at {include_path}')
    try:
        result, pdf, sidecar = run_pass(1, (), first_pass_timeout)
    except _SettingsWriteError as e:
        return run_pass_one_without_include(f'could not write pass 1 settings ({e.__cause__})',
                                            transient=True)
    if not pdf.exists():
        # Rule the include out before failing the request: one more compile
        # exactly as before this feature. No PDF there either -> the caller's
        # existing 500, with that run's stderr.
        return run_pass_one_without_include('pass 1 with the page-start include wrote no PDF')

    shipped = dict(pass_number=1, pdf=pdf, stderr=result.stderr, locations=(), pages=None)
    passes = 1
    detail = ''

    starts, why = _read_page_starts(sidecar)
    if starts is None:
        detail = f'pass 1 {why}; shipping pass 1'
        warn(detail)
        return PageStartCompile(pdf, result.stderr, 1, PAGE_START_FELL_BACK, 1, None, (),
                                elapsed_ms(), detail, transient=(why == _SIDECAR_MISSING))
    shipped['pages'] = starts.pages
    multi_page = starts.pages > 1
    action = page_start_passes.next_action(1, (), starts)
    outcome = None
    transient = False
    # Set by a PRUNE: the pass that asked for it, which covered every page
    # start, and ships if the pruned pass cannot be trusted (#650 item 3).
    covered = None

    while action.kind in (page_start_passes.RECOMPILE, page_start_passes.PRUNE):
        if action.kind == page_start_passes.PRUNE:
            covered = shipped
        pass_number = passes + 1
        remaining = total_budget - (time.monotonic() - t0)
        if remaining < min_pass_time:
            detail = f'only {remaining:.1f}s of the {total_budget}s budget left for pass {pass_number}'
            transient = True
            break
        passes = pass_number
        try:
            result, pdf, sidecar = run_pass(pass_number, action.locations, remaining)
        except subprocess.TimeoutExpired:
            detail = f'pass {pass_number} timed out after {remaining:.1f}s'
            transient = True
            break
        except Exception as e:  # never let a later pass fail the request
            detail = f'pass {pass_number} raised {type(e).__name__}: {e}'
            transient = True
            break
        first_error = next((line.strip() for line in (result.stderr or '').splitlines()
                            if 'error:' in line.lower()), '')
        error_note = f' ({first_error[:200]})' if first_error else ''
        if not pdf.exists():
            detail = f'pass {pass_number} exited {result.returncode} with no PDF{error_note}'
            break
        if result.returncode != 0:
            # A PDF with a nonzero exit is what pass one ships today, too
            # (controller ruling): note it and let the sidecar decide.
            warn(f'pass {pass_number} exited {result.returncode} but wrote a PDF{error_note}')

        starts, why = _read_page_starts(sidecar)
        this_pass = dict(pass_number=pass_number, pdf=pdf, stderr=result.stderr,
                         locations=action.locations, pages=starts.pages if starts else None)
        if starts is None:
            # This pass wrote a PDF, so it is the best one so far even when
            # its sidecar is unusable (controller ruling) — unless an earlier
            # pass is known to cover every page start.
            if covered is None:
                shipped = this_pass
            detail = f'pass {pass_number} {why}'
            transient = why == _SIDECAR_MISSING
            break
        shipped = this_pass
        action = page_start_passes.next_action(pass_number, action.locations, starts,
                                               pruning=covered is not None)
    else:
        if action.kind == page_start_passes.CAPPED:
            outcome = PAGE_START_CAPPED
        elif action.kind == page_start_passes.REVERT:
            shipped = covered
            outcome = PAGE_START_CONVERGED_WITH_EXTRAS
        elif action.kind == page_start_passes.COVERED:
            outcome = PAGE_START_CONVERGED_WITH_EXTRAS
        elif multi_page:
            outcome = PAGE_START_CONVERGED
        else:
            outcome = PAGE_START_SINGLE_PAGE

    if outcome is None and covered is not None:
        # The optional pruning pass failed (timeout, budget, no PDF, bad or
        # missing sidecar). The pass that asked for it already covers every
        # page start and is final, so this is not a fallback and must not be
        # re-rendered as transient (#650 review).
        shipped = covered
        outcome = PAGE_START_CONVERGED_WITH_EXTRAS
        detail = (f'pruning pass {shipped["pass_number"] + 1} unusable ({detail}); '
                  f'shipping pass {shipped["pass_number"]}')
        transient = False
        warn(detail)
    elif outcome is None:
        outcome = PAGE_START_FELL_BACK
        detail = f'{detail}; shipping pass {shipped["pass_number"]}'
        warn(detail)

    total_ms = elapsed_ms()
    if multi_page:
        print(f"PAGE_START file_base={label} passes={passes} outcome={outcome} "
              f"shipped_pass={shipped['pass_number']} total_ms={total_ms}")

    return PageStartCompile(shipped['pdf'], shipped['stderr'], passes, outcome,
                            shipped['pass_number'], shipped['pages'],
                            tuple(shipped['locations']), total_ms, detail,
                            transient=(outcome == PAGE_START_FELL_BACK and transient))


def _handle_lilypond_generate(args, song_meta, start_time):
    """Handle POST /api/v2/generate for standard/custom (LilyPond) songs.

    Sub-paths: S3 cache hit, cache miss + S3 upload, cache miss + local fallback.
    The CacheStale trick raises a fake ClientError to jump from the hit branch into
    regeneration when the cached PDF's metadata is outdated. Preserve exactly.

    S3 metadata keys are title-cased on write (includeVersion, coreModified, crop)
    but S3 lowercases them on read (includeversion, coremodified, crop). Preserve.
    """
    song_title = args['song_title']
    concert_key = args['concert_key']
    transposition = args['transposition']
    clef = args['clef']
    instrument_label = args['instrument_label']
    wrapper_params = args['wrapper_params']

    target = _compute_lilypond_cache_target(args, song_meta)
    if target is None:
        return jsonify({'error': f'Song not found: {song_title}'}), 404

    core_file = target['core_file']
    source = target['source']
    core_modified = target['core_modified']
    s3_bucket = target['s3_bucket']
    s3_key = target['s3_key']
    include_version = target['include_version']
    octave_offset = target['octave_offset']
    render_octave = target['render_octave']
    written_key = target['written_key']
    file_base = target['file_base']

    # Transient page-start attempts already spent on this cache entry, and
    # when the first was uploaded (#650 item 1): carried forward only when the
    # entry is stale BECAUSE it was transient; any other stale reason starts
    # the count and the clock over.
    previous_transient_attempts = 0
    previous_first_attempt = None  # the stamp as stored, or None to stamp now

    if s3_client:
        try:
            head_response = s3_client.head_object(Bucket=s3_bucket, Key=s3_key)

            metadata = head_response.get('Metadata', {})
            stale_reason = _lilypond_cache_stale_reason(target, metadata)

            if stale_reason == PAGE_STARTS_TRANSIENT_STALE_REASON:
                previous_transient_attempts = _page_starts_attempts(metadata)
                if _page_starts_first_attempt(metadata) is not None:
                    previous_first_attempt = metadata['pagestartsfirstattempt']
            if stale_reason:
                print(f"🔄 Cache stale for {song_title}: {stale_reason}")
                raise ClientError({'Error': {'Code': 'CacheStale'}}, 'head_object')

            url = s3_client.generate_presigned_url(
                'get_object',
                Params={
                    'Bucket': s3_bucket,
                    'Key': s3_key,
                    'ResponseContentDisposition': content_disposition(song_title),
                },
                ExpiresIn=900
            )
            generation_time = int((time.time() - start_time) * 1000)

            crop = None
            if 'crop' in metadata:
                try:
                    crop = json.loads(metadata['crop'])
                except json.JSONDecodeError as e:
                    print(f"⚠️ Unparseable crop metadata on {s3_key}: {e}")

            response_data = {
                'url': url,
                'cached': True,
                'generation_time_ms': generation_time,
                'octave_offset': octave_offset,
                'includeVersion': include_version
            }
            if crop:
                response_data['crop'] = crop

            return jsonify(response_data)
        except ClientError as e:
            if e.response['Error']['Code'] not in ('404', 'CacheStale'):
                print(f"⚠️  S3 error checking cache: {e}")

    GENERATED_DIR.mkdir(parents=True, exist_ok=True)

    # String params are escaped for the wrapper's `name = "value"` lines. The
    # cache identity above is computed from the values as sent.
    wrapper_content = generate_wrapper_content(core_file, written_key, clef, instrument_label, render_octave, source,
                                               _escape_render_params(wrapper_params or {}),
                                               subtitle=target['subtitle'], engraved_on=target['engraved_on'])

    # file_base IS the cache identity (slug-key-transposition-clef-octave-hash)
    # and is therefore fully deterministic: two workers racing the same cache
    # miss compute the same string. Before the nonce, both wrote the same
    # Generated/<file_base>.ly and pointed two LilyPond processes at the same
    # output PDF; the winner uploaded and deleted, the loser found no PDF and
    # returned a bare 500 — and a half-written PDF could be uploaded and cached
    # permanently under a valid includeVersion. The nonce is LOCAL ONLY: s3_key
    # and every cache comparison still key off file_base.
    compile_base = f"{file_base}-{uuid.uuid4().hex[:8]}"
    wrapper_filename = f"{compile_base}.ly"
    wrapper_path = GENERATED_DIR / wrapper_filename
    pdf_path = GENERATED_DIR / f"{compile_base}.pdf"
    keep_pdf = False

    try:
        with open(wrapper_path, 'w') as f:
            f.write(wrapper_content)

        # LilyPond compile AND PyMuPDF crop detection share the native-PDF lock
        # (memory + PyMuPDF thread-safety). Cache lookup and S3 upload stay outside.
        with pdf_concurrency.NATIVE_PDF_SEMAPHORE:
            # One pass for a single-page chart; up to three for a multi-page
            # one, so clef + key show at every page top. Pass one is today's
            # compile (same 60s timeout, same failure response).
            compiled = compile_lilypond_with_page_starts(
                wrapper_path, GENERATED_DIR, compile_base, LILYPOND_DATA_DIR,
                file_base=file_base,
            )

            if compiled.pdf_path is None:
                stderr_lines = compiled.stderr.split('\n')
                error_summary = [line.strip() for line in stderr_lines if 'error:' in line.lower()][:5]
                error_text = '\n'.join(error_summary) if error_summary else compiled.stderr[:500]

                return jsonify({
                    'error': 'LilyPond compilation failed',
                    'details': error_text
                }), 500

            # A later pass won: move its PDF onto the pass-one name, so crop
            # detection, the S3 upload, the local-fallback URL and cleanup's
            # keep-the-.pdf rule all see one path, exactly as before.
            if compiled.shipped_pass != 1:
                os.replace(compiled.pdf_path, pdf_path)

            crop = None
            if CROP_DETECTION_AVAILABLE:
                try:
                    crop_bounds = detect_bounds(str(pdf_path))
                    if crop_bounds:
                        crop = crop_bounds.to_dict()
                except Exception as e:
                    print(f"⚠️  Crop detection failed: {e}")

        if s3_client:
            try:
                s3_metadata = {}
                if crop:
                    s3_metadata['crop'] = json.dumps(crop)
                if include_version:
                    s3_metadata['includeVersion'] = include_version
                if core_modified:
                    s3_metadata['coreModified'] = core_modified
                s3_metadata['subtitleHash'] = target['subtitle_hash']
                s3_metadata['engravedOn'] = target['engraved_on']
                s3_metadata['pageStarts'] = _page_starts_marker(compiled.outcome,
                                                                compiled.transient)
                if compiled.transient:
                    s3_metadata['pageStartsAttempts'] = str(previous_transient_attempts + 1)
                    s3_metadata['pageStartsFirstAttempt'] = (
                        previous_first_attempt or _page_starts_timestamp(_page_starts_now()))

                extra_args = {'ContentType': 'application/pdf'}
                if s3_metadata:
                    extra_args['Metadata'] = s3_metadata

                s3_client.upload_file(
                    str(pdf_path),
                    s3_bucket,
                    s3_key,
                    ExtraArgs=extra_args
                )

                url = s3_client.generate_presigned_url(
                    'get_object',
                    Params={
                        'Bucket': s3_bucket,
                        'Key': s3_key,
                        'ResponseContentDisposition': content_disposition(song_title),
                    },
                    ExpiresIn=900
                )

                # Scratch removal happens in the finally below, which covers
                # this path plus every failure and timeout path uniformly.
                generation_time = int((time.time() - start_time) * 1000)
                response_data = {
                    'url': url,
                    'cached': False,
                    'generation_time_ms': generation_time,
                    'octave_offset': octave_offset,
                    'includeVersion': include_version
                }
                if crop:
                    response_data['crop'] = crop

                return jsonify(response_data)
            except Exception as e:
                print(f"⚠️  Failed to upload to S3: {e}")

        # Local fallback: the response points at the PDF on disk, so it must
        # survive cleanup. Its name carries the nonce, so the URL is unique too.
        keep_pdf = True
        generation_time = int((time.time() - start_time) * 1000)
        response_data = {
            'url': f'/generated/{pdf_path.name}?title={url_quote(song_title, safe="")}',
            'cached': False,
            'generation_time_ms': generation_time,
            'octave_offset': octave_offset,
            'includeVersion': include_version,
            'note': 'Local file (S3 not available)'
        }
        if crop:
            response_data['crop'] = crop

        return jsonify(response_data)

    except subprocess.TimeoutExpired:
        # Only a pass-one timeout reaches here; later-pass timeouts fall back
        # inside compile_lilypond_with_page_starts.
        return jsonify({'error': 'LilyPond compilation timed out (60s limit)'}), 500
    except Exception as e:
        return jsonify({'error': f'Generation failed: {str(e)}'}), 500
    finally:
        _cleanup_compile_artifacts(
            compile_base,
            keep_suffixes=('.pdf',) if keep_pdf else (),
        )


def _handle_barstock_generate(song_title, concert_key, song_doc, start_time):
    """Handle POST /api/v2/generate for barstock songs.

    Two sub-paths: default key (serve pre-built PDF) and transposed key
    (cache-hit or generate via WeasyPrint). Returns a Flask response directly.
    """
    safe_title = re_module.sub(r'[^\w\s\-]', '', song_title).strip() or 'chart'

    # Firestore stores defaultKey in LilyPond format ('af'); lily_to_display
    # passes already-display values ('Ab') through unchanged (#217).
    # normalize_lily_key first (#240): barstock docs also hold chart form
    # ('Eb') and word forms ('F min'), which lily_to_display would otherwise
    # pass through unchanged and compare literally below.
    default_key_display = None
    if song_doc and song_doc.get('defaultKey'):
        default_key_display = lily_to_display(normalize_lily_key(song_doc['defaultKey']))
    if not default_key_display:
        default_key_display = lily_to_display(
            normalize_lily_key(db.get_song_default_key(song_title)[0] or 'c'))

    target_key_display = lily_to_display(normalize_lily_key(concert_key))
    needs_transpose = default_key_display.lower() != target_key_display.lower()

    if not needs_transpose:
        # Default key — serve the pre-built PDF
        wp_s3_key = f'generated/{safe_title}.pdf'
        if s3_client:
            try:
                url = s3_client.generate_presigned_url(
                    'get_object',
                    Params={
                        'Bucket': S3_CUSTOM_BUCKET,
                        'Key': wp_s3_key,
                        'ResponseContentDisposition': content_disposition(song_title),
                    },
                    ExpiresIn=900,
                )
                generation_time = int((time.time() - start_time) * 1000)
                return jsonify({
                    'url': url,
                    'cached': True,
                    'generation_time_ms': generation_time,
                    'octave_offset': 0,
                })
            except ClientError:
                return jsonify({'error': f'PDF not found for barstock song: {song_title}'}), 404
        return jsonify({'error': 'S3 not configured'}), 503

    # Transposition requested — check for cached transposed PDF.
    #
    # The cache key carries no content fingerprint, so a same-title chart edit
    # (songwriter_save overwrite) uploads a new source but leaves the old
    # transposed PDFs in place — they would be served forever (#217 sibling, deep
    # review 2026-07-12). Mirror the LilyPond CacheStale guard: stamp the
    # Firestore doc's coreModified into S3 object metadata on write and compare
    # it on the hit, regenerating when it drifts. Docs missing coreModified can't
    # be validated, so we serve the cache as before.
    slug = slugify(song_title)
    transposed_s3_key = f'generated/{slug}-barstock-{concert_key}.pdf'
    doc_core_modified = song_doc.get('coreModified') if song_doc else None
    if s3_client:
        try:
            head = s3_client.head_object(Bucket=S3_CUSTOM_BUCKET, Key=transposed_s3_key)
            cached_core_modified = head.get('Metadata', {}).get('coremodified')  # S3 lowercases metadata keys
            if doc_core_modified and cached_core_modified != doc_core_modified:
                print(f"🔄 Barstock cache stale for {song_title}: "
                      f"coreModified {cached_core_modified} != {doc_core_modified}")
                raise ClientError({'Error': {'Code': 'CacheStale'}}, 'head_object')
            url = s3_client.generate_presigned_url(
                'get_object',
                Params={
                    'Bucket': S3_CUSTOM_BUCKET,
                    'Key': transposed_s3_key,
                    'ResponseContentDisposition': content_disposition(song_title),
                },
                ExpiresIn=900,
            )
            generation_time = int((time.time() - start_time) * 1000)
            return jsonify({
                'url': url,
                'cached': True,
                'generation_time_ms': generation_time,
                'octave_offset': 0,
            })
        except ClientError:
            pass  # Not cached or stale, generate below

    # Fetch chart content from S3
    chart_content = None
    s3_source_key = None
    if song_doc:
        s3_source_key = song_doc.get('s3SourceKey')
    if not s3_source_key:
        s3_source_key = f'{S3_CUSTOM_SOURCES_PREFIX}{song_title}.chart'

    if s3_client and s3_source_key:
        try:
            obj = s3_client.get_object(Bucket=S3_CUSTOM_BUCKET, Key=s3_source_key)
            chart_content = obj['Body'].read().decode('utf-8')
        except ClientError:
            pass

    if not chart_content:
        return jsonify({'error': f'Chart source not found for: {song_title}'}), 404

    if not WEASYPRINT_AVAILABLE:
        return jsonify({'error': 'WeasyPrint not available for transposition'}), 503

    # Transpose and re-render
    transposed = transpose_content(chart_content, default_key_display, target_key_display)
    pdf_bytes, _, error = chart_content_to_pdf_bytes(transposed)
    if error:
        return jsonify({'error': f'Transposed PDF generation failed: {error}'}), 500

    # Cache in S3
    if s3_client:
        try:
            s3_client.put_object(
                Bucket=S3_CUSTOM_BUCKET,
                Key=transposed_s3_key,
                Body=pdf_bytes,
                ContentType='application/pdf',
                # Fingerprint so the hit path can detect a stale post-edit copy.
                Metadata={'coreModified': doc_core_modified} if doc_core_modified else {},
            )
        except Exception as e:
            print(f"Warning: Failed to cache transposed PDF: {e}")

        url = s3_client.generate_presigned_url(
            'get_object',
            Params={
                'Bucket': S3_CUSTOM_BUCKET,
                'Key': transposed_s3_key,
                'ResponseContentDisposition': content_disposition(song_title),
            },
            ExpiresIn=900,
        )
    else:
        # No S3 — serve from local
        GENERATED_DIR.mkdir(parents=True, exist_ok=True)
        local_path = GENERATED_DIR / f'{slug}-barstock-{concert_key}.pdf'
        local_path.write_bytes(pdf_bytes)
        url = f'/generated/{slug}-barstock-{concert_key}.pdf?title={url_quote(song_title, safe="")}'

    generation_time = int((time.time() - start_time) * 1000)
    return jsonify({
        'url': url,
        'cached': False,
        'generation_time_ms': generation_time,
        'octave_offset': 0,
    })


# Deprecated chart-option param aliases (#99).
#
# When Eric renames a chart option in lilypond-data (e.g. femaleSinger bool →
# singerGender choice), legacy SetlistItem / HistoryEntry payloads still carry
# the old key. Without aliasing, strict validation 400s the request and the
# user has to delete + re-add the item.
#
# Format: legacy_name → (canonical_name, value_transformer_or_None)
#   - value_transformer takes the legacy value and returns the canonical value
#   - None means rename only (value passes through unchanged)
#
# Each aliased dispatch logs a `param_aliased` EVENT line (analogous to
# `polarity_normalized`). Grep `fly logs | grep param_aliased` to monitor
# legacy-client traffic and decide when an alias can be retired.
PARAM_ALIASES = {
    'femaleSinger': ('singerGender', lambda v: 'female' if v else 'male'),
    'maleSinger': ('singerGender', lambda v: 'male' if v else 'female'),
}


def _apply_param_aliases(params):
    """Translate deprecated chart-option param names to canonical ones.

    Applied before strict validation so legacy payloads from older setlist
    items and history entries keep dispatching to the right LilyPond options.
    When both legacy and canonical names appear in the same payload, the
    canonical value wins and the legacy key is dropped with a collision log.
    """
    if not isinstance(params, dict):
        return params
    canonical_keys_present = {
        name for name in params if name not in PARAM_ALIASES
    }
    out = {}
    for name, value in params.items():
        if name not in PARAM_ALIASES:
            out[name] = value
            continue
        canonical, transform = PARAM_ALIASES[name]
        if canonical in canonical_keys_present:
            log_event('param_aliased', collision=True,
                      legacy=name, canonical=canonical)
            continue
        new_value = transform(value) if transform else value
        if canonical in out:
            log_event('param_aliased', collision=True,
                      legacy=name, canonical=canonical)
            continue
        log_event('param_aliased', collision=False,
                  legacy=name, canonical=canonical, value=new_value)
        out[canonical] = new_value
    return out


def _normalize_polarity(params):
    """Translate legacy showLyrics → post-overhaul hideLyrics. One-way; new-format
    clients are untouched. Emits a polarity_normalized event so we can count
    legacy-client traffic and trigger Phase 5 cleanup when it hits zero."""
    if not isinstance(params, dict) or 'showLyrics' not in params:
        return params
    out = dict(params)
    show = out.pop('showLyrics')
    if 'hideLyrics' in out:
        log_event('polarity_normalized',
                  collision=True,
                  show_lyrics=show,
                  hide_lyrics=out['hideLyrics'])
        return out
    out['hideLyrics'] = not bool(show)
    log_event('polarity_normalized',
              collision=False,
              show_lyrics=show,
              hide_lyrics=out['hideLyrics'])
    return out


def _validate_generate_request(data):
    """Parse and validate the JSON body for POST /api/v2/generate.

    Returns (args_dict, None) on success or (None, error_response) on failure,
    where error_response is a (flask_response, status_code) tuple.
    """
    if not data:
        return None, (jsonify({'error': 'Request body must be JSON'}), 400)

    song_title = data.get('song')
    # Tolerant read (#240): clients send whichever spelling their store holds
    # — API form ('ef'), chart form ('Eb'), or a word form ('Eb minor'). The
    # render path transposes by pitch, so the mode is dropped here and
    # VALID_KEYS stays mode-free.
    concert_key = normalize_concert_key(str(data.get('concert_key') or ''))
    transposition = data.get('transposition', 'C')
    clef = data.get('clef', 'treble').lower()
    instrument_label = data.get('instrument_label', '').strip()
    octave_offset_provided = 'octave_offset' in data
    octave_offset = data.get('octave_offset', 0)
    wrapper_params = data.get('params', {})

    if not song_title:
        return None, (jsonify({'error': 'Missing required field: song'}), 400)

    if not concert_key:
        return None, (jsonify({'error': 'Missing required field: concert_key'}), 400)

    if concert_key not in VALID_KEYS:
        return None, (jsonify({'error': f'Invalid concert_key. Must be one of: {", ".join(sorted(VALID_KEYS))}'}), 400)

    if transposition not in VALID_TRANSPOSITIONS:
        return None, (jsonify({'error': f'Invalid transposition. Must be one of: {", ".join(VALID_TRANSPOSITIONS)}'}), 400)

    if not CLEF_FIELD_RE.match(clef):
        return None, (jsonify({'error': f'Invalid clef. Must be one of: {", ".join(sorted(VALID_CLEFS))}, '
                               f'optionally with an _8/_15/^8/^15 displacement'}), 400)

    try:
        octave_offset = int(octave_offset)
    except (ValueError, TypeError):
        return None, (jsonify({'error': 'octave_offset must be an integer'}), 400)

    if octave_offset < -2 or octave_offset > 2:
        return None, (jsonify({'error': 'octave_offset must be between -2 and 2'}), 400)

    if not isinstance(wrapper_params, dict):
        return None, (jsonify({'error': 'params must be an object'}), 400)

    wrapper_params = _normalize_polarity(wrapper_params)
    wrapper_params = _apply_param_aliases(wrapper_params)

    for param_name, param_value in wrapper_params.items():
        if param_name not in ALL_KNOWN_PARAMS:
            log_event('unknown_param_rejected', level='warning',
                      param=param_name, song=song_title)
            return None, (jsonify({'error': f'Unknown param: {param_name}'}), 400)
        if param_name in KNOWN_STRING_PARAMS:
            if not isinstance(param_value, str):
                return None, (jsonify({'error': f'param "{param_name}" must be a string'}), 400)
        else:
            if not isinstance(param_value, bool):
                return None, (jsonify({'error': f'param "{param_name}" must be a boolean'}), 400)

    if 'whatClef' in wrapper_params and not WHATCLEF_RE.match(wrapper_params['whatClef']):
        return None, (jsonify({
            'error': f'Invalid whatClef "{wrapper_params["whatClef"]}". '
                     f'Use a standard LilyPond clef name with optional _8/_15/^8/^15 displacement.'
        }), 400)

    # Per-song validation: when a NEW_CHOICE_PARAM is supplied for a song that
    # publishes available_options, the value must be in that song's allowed
    # list. Songs without available_options skip this check (legacy path).
    choice_params_sent = [p for p in wrapper_params if p in NEW_CHOICE_PARAMS]
    if choice_params_sent:
        song_record = db.get_song_by_title(song_title) or {}
        available = song_record.get('available_options') or {}
        choices_map = (available.get('choices') or {}) if isinstance(available, dict) else {}
        for name in choice_params_sent:
            allowed = choices_map.get(name)
            if allowed is not None and wrapper_params[name] not in allowed:
                return None, (jsonify({
                    'error': f'param "{name}"="{wrapper_params[name]}" not in allowed values: {allowed}'
                }), 400)
        for name in choice_params_sent:
            log_event('choice_param_dispatched', song=song_title,
                      param=name, value=wrapper_params[name])

    return {
        'song_title': song_title,
        'concert_key': concert_key,
        'transposition': transposition,
        'clef': clef,
        'instrument_label': instrument_label,
        'octave_offset_provided': octave_offset_provided,
        'octave_offset': octave_offset,
        'wrapper_params': wrapper_params,
    }, None


@app.route('/api/v2/generate', methods=['POST'])
@require_firebase_auth
def generate_pdf():
    """
    Generate a PDF for any song in any concert key.

    Needs a signed-in user: a request without a valid Firebase ID token gets
    401 {"error": "Authentication required"}, before the body is read.

    Request body:
    {
        "song": "502 Blues",           // Song title
        "concert_key": "eb",           // Concert key (what the audience hears)
        "transposition": "Bb",         // Instrument transposition: C, Bb, or Eb
        "clef": "treble",              // "treble" or "bass"
        "instrument_label": "Trumpet", // Optional label for auto-octave calc (#228: not printed)
        "octave_offset": 0,            // Optional: -2 to +2 (auto-calculated if omitted)
        "params": {"singerPreset": "Rosemary Clooney Key (F)"}  // Optional (#265): preset label, printed as subtitle
    }

    Returns:
    {
        "url": "https://s3.../502-blues-eb-Bb-treble-0.pdf",
        "cached": true/false,
        "generation_time_ms": 2340,
        "octave_offset": 0             // The octave offset used (auto or provided)
    }
    """
    start_time = time.time()

    args, err = _validate_generate_request(request.get_json())
    if err:
        return err
    song_title = args['song_title']
    concert_key = args['concert_key']

    song_meta = _load_song_metadata(song_title)
    if not song_meta:
        return jsonify({'error': f'Song not found: {song_title}'}), 404

    wrapper_params = args['wrapper_params']
    available_params = song_meta['available_params']
    if wrapper_params:
        kept, dropped, unknown = partition_song_params(wrapper_params, available_params)
        if unknown:
            return jsonify({
                'error': f'Invalid params for this song: {", ".join(unknown)}',
                'available_params': list(available_params)
            }), 400
        if dropped:
            # An orphaned stored preference (the song stopped declaring the
            # param after a catalog edit) must not brick the song for clients
            # already in the field, which cannot be patched. Drop it here —
            # BEFORE _compute_lilypond_cache_target calls params_hash and before
            # generate_wrapper_content sees the params — so this request shares
            # cache identity with the same request that never sent it.
            log_event('orphaned_param_dropped', level='warning',
                      song=song_title, params=dropped)
        args['wrapper_params'] = kept

    if song_meta['fmt'] == 'barstock':
        return _handle_barstock_generate(song_title, concert_key, song_meta['song_doc'], start_time)

    return _handle_lilypond_generate(args, song_meta, start_time)


@app.route('/generated/<path:filename>')
def serve_generated(filename):
    """Serve locally generated PDFs (development mode only).

    Optional `?title=` (set by the local-fallback branches of the generate
    endpoints, which take over when S3 isn't configured) drives a readable
    Content-Disposition — this query string is not part of any cache
    identity, it only affects what the browser names the saved file.
    """
    response = send_from_directory(str(GENERATED_DIR), filename, mimetype='application/pdf')
    title = request.args.get('title')
    if title:
        response.headers['Content-Disposition'] = content_disposition(title)
    return response


# --- Songwriter Pipeline Endpoints ---

S3_CUSTOM_SOURCES_PREFIX = 'custom-sources/'


def ly_source_refusal():
    """A refusal for a request that carries LilyPond source, or None.

    LilyPond source can run Scheme, so the server compiles or stores it only
    for the accounts in RENDER_LILYPOND_UIDS, as /api/v2/render/lilypond does.
    """
    if not g.firebase_uid:
        return jsonify({'error': 'Authentication required'}), 401
    if g.firebase_uid not in RENDER_LILYPOND_UIDS:
        return jsonify({'error': 'LilyPond rendering is not enabled for this account yet.'}), 403
    return None


# A Core file is a few KB; Eric's largest is well under 100 KB.
RENDER_LY_SOURCE_MAX_CHARS = 1_000_000
RENDER_TRANSPOSITIONS = {'Bb', 'Eb'}
# RENDER_LILYPOND_UIDS env var: comma-separated uids allowed to use /api/v2/render/lilypond
# (LilyPond source can run Scheme, so it is allowlisted); unset or empty -> DASHBOARD_UIDS.
RENDER_LILYPOND_UIDS = allowed_render_uids(os.environ.get('RENDER_LILYPOND_UIDS'), DASHBOARD_UIDS)


def validate_render_request(data):
    """Validate a POST /api/v2/render/lilypond body.

    Returns (args, None) on success or (None, error_message).
    """
    if not isinstance(data, dict):
        return None, 'Request body must be a JSON object'

    ly_source = data.get('ly_source')
    if not isinstance(ly_source, str) or not ly_source.strip():
        return None, 'ly_source must be a non-empty string'
    if len(ly_source) > RENDER_LY_SOURCE_MAX_CHARS:
        return None, 'ly_source is too large'

    concert_key = data.get('concert_key')
    if concert_key is not None and (not isinstance(concert_key, str) or concert_key not in VALID_KEYS):
        return None, f'Invalid concert_key. Must be null or one of: {", ".join(sorted(VALID_KEYS))}'

    clef = data.get('clef', 'treble')
    if clef not in VALID_CLEFS:
        return None, f'Invalid clef. Must be one of: {", ".join(sorted(VALID_CLEFS))}'

    octave_offset = data.get('octave_offset', 0)
    if isinstance(octave_offset, bool) or not isinstance(octave_offset, int) or not -2 <= octave_offset <= 2:
        return None, 'octave_offset must be an integer between -2 and 2'

    # #684: the catalog song's base octave (`whatkeyOctave`), looked up by the
    # client from its own catalog by chartId. A Core alone cannot carry it: it
    # lives on the `whatKey` line of Eric's static wrapper. Separate from the
    # user's octave_offset, which it never changes.
    base_octave = data.get('base_octave', 0)
    if isinstance(base_octave, bool) or not isinstance(base_octave, int) or not -2 <= base_octave <= 2:
        return None, 'base_octave must be an integer between -2 and 2'

    instrument = data.get('instrument', 'Standard Key')
    if not isinstance(instrument, str) or not instrument.strip():
        return None, 'instrument must be a non-empty string'

    params = data.get('params')
    if params is None:
        params = {}
    if not isinstance(params, dict):
        return None, 'params must be an object'
    params = _apply_param_aliases(_normalize_polarity(params))
    for name, value in params.items():
        if name not in ALL_KNOWN_PARAMS:
            return None, f'Unknown param: {name}'
        if name in KNOWN_STRING_PARAMS:
            if not isinstance(value, str):
                return None, f'param "{name}" must be a string'
        elif not isinstance(value, bool):
            return None, f'param "{name}" must be a boolean'
    if 'whatClef' in params and not WHATCLEF_RE.match(params['whatClef']):
        return None, f'Invalid whatClef "{params["whatClef"]}"'

    return {
        'ly_source': ly_source,
        'concert_key': concert_key,
        'clef': clef,
        'octave_offset': octave_offset,
        'base_octave': base_octave,
        'instrument': instrument.strip(),
        'params': params,
    }, None


def _escape_render_params(params):
    """Escape string params for the wrapper's `name = "value"` lines.

    generate_wrapper_content writes string params as given, so both callers
    that take params from a request (/api/v2/generate and
    /api/v2/render/lilypond) pass them through here first.
    singerPreset is skipped: the wrapper escapes it itself.
    """
    return {name: (_escape_ly_string(value)
                   if isinstance(value, str) and name != SINGER_PRESET_PARAM else value)
            for name, value in params.items()}


def _render_written_key(key, instrument):
    """Concert -> written key for a Bb/Eb instrument; concert pitch otherwise."""
    return concert_to_written(key, instrument) if instrument in RENDER_TRANSPOSITIONS else key


@app.route('/api/v2/render/lilypond', methods=['POST'])
@verify_firebase_token
def render_lilypond():
    """
    Compile a client-supplied LilyPond Core file (a Drive-held `lilypond`
    chart from a bundle) against the server's pinned Include/ and return the
    PDF bytes. Diskless: nothing goes to S3 or Firestore, temp files are
    deleted before the response.

    Request body:
    {
        "ly_source": "...",          // the Core file, verbatim
        "concert_key": "ef" | null,  // API form; null = the Core's refrainKey
        "clef": "treble" | "bass",
        "octave_offset": 0,          // -2..2
        "base_octave": 0,            // -2..2, optional: the catalog song's
                                     // whatkeyOctave (#684); treble clef only
        "instrument": "Standard Key" | "Bb" | "Eb",
        "params": {}                 // optional wrapper params, as /api/v2/generate
    }

    200 application/pdf; 400 validation; 401 unauthenticated; 403 uid not in
    RENDER_LILYPOND_UIDS; 422 {error, details} LilyPond failure; 504 timeout.
    """
    if not g.firebase_uid:
        return jsonify({'error': 'Authentication required'}), 401
    if g.firebase_uid not in RENDER_LILYPOND_UIDS:
        return jsonify({'error': 'LilyPond rendering is not enabled for this account yet.'}), 403

    args, error = validate_render_request(request.get_json(silent=True))
    if error:
        return jsonify({'error': error}), 400

    # #684: the catalog path's rule (_compute_lilypond_cache_target): the base
    # octave is a render baseline added for treble clef only (a Core sent here
    # always renders as source 'standard'). It goes into the wrapper, never
    # into anything the client reads back as its octave.
    render_octave = args['octave_offset']
    if base_clef(args['clef']) != 'bass':
        render_octave += args['base_octave']

    # #232: the subtitle from the raw params (the wrapper escapes it). The
    # Core's own Customizer list says the default chord set; a Core sent here
    # comes with no catalog row, so no presets.
    subtitle = chart_subtitle(
        args['params'], default_chord_set_for(None, lambda: args['ly_source']), [], CHORD_SET_LABELS)

    pdf, error = render_core_to_pdf_bytes(
        args['ly_source'],
        concert_key=args['concert_key'],
        clef=args['clef'],
        octave_offset=render_octave,
        instrument=args['instrument'],
        params=_escape_render_params(args['params']) or None,
        lilypond_data_dir=LILYPOND_DATA_DIR,
        generate_wrapper_content=partial(generate_wrapper_content, subtitle=subtitle,
                                         engraved_on=engraving_date()),
        semaphore=pdf_concurrency.NATIVE_PDF_SEMAPHORE,
        transpose_key=_render_written_key,
    )
    if error == RENDER_TIMEOUT_ERROR:
        return jsonify({'error': error}), 504
    if error:
        return jsonify({'error': 'LilyPond compilation failed', 'details': error}), 422
    return Response(pdf, mimetype='application/pdf')


@app.route('/api/v2/songwriter/save', methods=['POST'])
@verify_firebase_token
def songwriter_save():
    """
    Save a songwriter chart to the catalog.

    Accepts either content (WeasyPrint) or ly_source (LilyPond, backward compat).

    Request body:
    {
        "draft_id": "firestore-doc-id",
        "title": "Morning Coffee Blues",
        "content": "Title: ...\n| Bb7 | ...",  // raw chart text (WeasyPrint path)
        "ly_source": "...",                      // optional: legacy LilyPond source
        "key": "c"
    }

    Returns:
    {
        "success": true,
        "title": "Morning Coffee Blues"
    }
    """
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Request body must be JSON'}), 400

    title = data.get('title', '').strip()
    content = data.get('content', '')
    ly_source = data.get('ly_source', '')
    key = data.get('key', 'c').lower()
    overwrite = data.get('overwrite', False)
    tempo = data.get('tempo')
    time_signature = data.get('time_signature')
    created_at = data.get('created_at')
    updated_at = data.get('updated_at')
    old_title = data.get('old_title', '').strip()

    if not title:
        return jsonify({'error': 'Title is required'}), 400
    if not content and not ly_source:
        return jsonify({'error': 'No chart content provided'}), 400

    # Require authentication for publishing
    if not g.firebase_uid:
        return jsonify({'error': 'Authentication required to publish'}), 401

    # The LilyPond path stores source the server later compiles, under a file
    # name built from the title: allowlisted accounts only, and no path parts.
    if not content:
        refusal = ly_source_refusal()
        if refusal:
            return refusal
        if '/' in title or '\\' in title or '..' in title or '/' in key or '..' in key:
            return jsonify({'error': 'Title and key cannot contain path characters'}), 400

    # Clean up old entry if title was renamed
    old_doc = None
    if old_title and old_title != title:
        old_doc = get_published_song(old_title) if firestore_db else None
        if old_doc:
            if old_doc.get('ownerId') and old_doc['ownerId'] != g.firebase_uid:
                return jsonify({'error': 'You can only overwrite your own songs'}), 403
            if old_doc.get('syncedFrom'):
                return jsonify({'error': 'Cannot overwrite catalog songs'}), 403
            if old_doc.get('derived'):
                return jsonify({'error': 'Cannot overwrite derived charts (regenerated by the conversion pipeline)'}), 403
            # Delete old Firestore doc
            firestore_db.collection('publishedSongs').document(old_doc['_id']).delete(**FIRESTORE_WRITE)
        elif db.song_exists(old_title):
            db.delete_song(old_title)
        # Delete old S3 artifacts
        if s3_client:
            safe_old_title = re_module.sub(r'[^\w\s\-]', '', old_title).strip() or 'chart'
            for s3_key in [
                f'generated/{safe_old_title}.pdf',
                f'{S3_CUSTOM_SOURCES_PREFIX}{old_title}.chart',
            ]:
                try:
                    s3_client.delete_object(Bucket=S3_CUSTOM_BUCKET, Key=s3_key)
                except Exception as e:
                    print(f"Warning: Failed to delete old S3 object {s3_key}: {e}")
            # Also delete cached transposed PDFs for old title
            old_slug = slugify(old_title)
            for key_name in VALID_KEYS:
                try:
                    s3_client.delete_object(
                        Bucket=S3_CUSTOM_BUCKET,
                        Key=f'generated/{old_slug}-barstock-{key_name}.pdf',
                    )
                except Exception:
                    pass
        # The new title is a fresh entry, so treat as overwrite
        overwrite = True

    # Extract metadata from chart headers (key, author, etc.)
    parsed_chart = parse_chart(content) if content else {}
    chart_author = parsed_chart.get('author', '')
    # Use key from chart content as authoritative source, normalized to LilyPond
    # format. Mode-preserving: 'Am' must store 'am', not 'a' (#264).
    chart_key = parsed_chart.get('key', '') or key
    if content:
        key = normalize_lily_key(chart_key) if chart_key else key

    # Check for title collision
    existing_song = get_published_song(title) if firestore_db else None
    if not existing_song and db.song_exists(title):
        existing_song = True  # fallback: exists in catalog.db
    if existing_song and not overwrite:
        return jsonify({'error': f'A song called "{title}" already exists in the catalog'}), 409
    if isinstance(existing_song, dict):
        if existing_song.get('ownerId') and existing_song['ownerId'] != g.firebase_uid:
            return jsonify({'error': 'You can only overwrite your own songs'}), 403
        if existing_song.get('syncedFrom'):
            return jsonify({'error': 'Cannot overwrite catalog songs'}), 403
        if existing_song.get('derived'):
            return jsonify({'error': 'Cannot overwrite derived charts (regenerated by the conversion pipeline)'}), 403

    try:
        if content:
            # Barstock path: save chart content to S3 as backup source
            # (No PDF generation — barstock songs render in-browser)
            if s3_client:
                try:
                    s3_client.put_object(
                        Bucket=S3_CUSTOM_BUCKET,
                        Key=f'{S3_CUSTOM_SOURCES_PREFIX}{title}.chart',
                        Body=content.encode('utf-8'),
                        ContentType='text/plain',
                    )
                except Exception as e:
                    print(f"Warning: Failed to upload chart source to S3: {e}")

            format_type = 'barstock'
            core_files_list = [f'{title}.chart']
            s3_source_key = f'{S3_CUSTOM_SOURCES_PREFIX}{title}.chart'
        else:
            # LilyPond path (backward compat for existing drafts with ly_source)
            core_filename = f'{title} - Ly Core - {key.upper()}.ly'
            core_path = CUSTOM_CHARTS_DIR / 'Core' / core_filename
            (CUSTOM_CHARTS_DIR / 'Core').mkdir(parents=True, exist_ok=True)

            with open(core_path, 'w') as f:
                f.write(ly_source)

            if s3_client:
                try:
                    s3_client.put_object(
                        Bucket=S3_CUSTOM_BUCKET,
                        Key=f'{S3_CUSTOM_SOURCES_PREFIX}{core_filename}',
                        Body=ly_source.encode('utf-8'),
                        ContentType='text/plain',
                    )
                except Exception as e:
                    print(f"Warning: Failed to upload .ly to S3: {e}")

            format_type = 'custom'
            core_files_list = [core_filename]
            s3_source_key = f'{S3_CUSTOM_SOURCES_PREFIX}{core_filename}'

        # Write to Firestore (or fall back to catalog.db)
        now = datetime.now(timezone.utc)
        draft_id = data.get('draft_id')

        if firestore_db:
            doc_data = {
                'title': title,
                'format': format_type,
                'ownerId': g.firebase_uid,
                'defaultKey': key,
                'composer': chart_author or None,
                'tempoBpm': tempo,
                'tempoStyle': None,
                'tempoSource': None,
                'tempoNoteValue': None,
                'timeSignature': time_signature,
                'lowNoteMidi': None,
                'highNoteMidi': None,
                'availableParams': [],
                'coreFiles': core_files_list,
                'coreModified': now.isoformat(),
                'scoreId': None,
                'partName': None,
                's3SourceKey': s3_source_key,
                'chartContent': content if format_type == 'barstock' else None,
                'draftId': draft_id,
                'audiences': ['public'],
                'syncedFrom': None,
                'updatedAt': now,
            }

            # Stage 2: an owned chart gets its canonical id once, under the
            # owner's publisher slug, and keeps it for ever. No slug yet -> the
            # key stays absent so a later save can mint.
            # A rename deletes the old doc and adds a new one: the id is for
            # ever and a title is display, so the old doc's id is carried over.
            has_id = isinstance(existing_song, dict) and existing_song.get('chartId')
            carried_id = old_doc.get('chartId') if isinstance(old_doc, dict) else None
            if not has_id:
                if carried_id:
                    doc_data['chartId'] = carried_id
                else:
                    slug = publisher_slug_for_uid(g.firebase_uid)
                    if slug:
                        doc_data['chartId'] = mint_owned_chart_id(slug, title, owned_chart_ids(g.firebase_uid))

            # #882: firstPublishedAt is set once and never moved. A rename
            # carries the old doc's, like its chartId; a doc without one (new,
            # or older than the field) gets the publish time: "recently added"
            # means published, not drafted (ruled 2026-11-06).
            has_stamp = isinstance(existing_song, dict) and existing_song.get('firstPublishedAt')
            carried_stamp = old_doc.get('firstPublishedAt') if isinstance(old_doc, dict) else None
            if not has_stamp:
                doc_data['firstPublishedAt'] = carried_stamp or iso_utc_ms(now)

            # #965: a BarStock song's songID, the id split-recording stores on
            # every take, is set once and never changes: an overwrite keeps the
            # stored one (update merges) and a rename carries the old doc's.
            if format_type == 'barstock':
                has_song_id = isinstance(existing_song, dict) and existing_song.get('songID')
                carried_song_id = old_doc.get('songID') if isinstance(old_doc, dict) else None
                if not has_song_id:
                    doc_data['songID'] = carried_song_id or mint_song_id(now)

            # Update existing doc or create new one
            if isinstance(existing_song, dict) and existing_song.get('_id'):
                firestore_db.collection('publishedSongs').document(existing_song['_id']).update(doc_data, **FIRESTORE_WRITE)
            else:
                firestore_db.collection('publishedSongs').add(doc_data, **FIRESTORE_WRITE)
            if format_type == 'barstock':
                _rewrite_barstock_corpus()
        else:
            # Fallback: write to catalog.db
            with db.get_connection() as conn:
                conn.execute(
                    """INSERT OR REPLACE INTO songs
                       (title, filename_title, default_key, composer, core_files, source,
                        core_modified, available_params, tempo_bpm, time_signature)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (title, title, key, chart_author,
                     json.dumps(core_files_list), format_type,
                     now.isoformat(), '[]', tempo, time_signature)
                )
                conn.commit()

        return jsonify({
            'success': True,
            'title': title,
        })

    except OUTBOUND_TIMEOUT_ERRORS:
        raise  # upstream_timeout answers 504 (#632)
    except Exception as e:
        return jsonify({'error': f'Save failed: {str(e)}'}), 500


@app.route('/api/v2/songwriter/unpublish', methods=['POST'])
@verify_firebase_token
def songwriter_unpublish():
    """Remove a published song from the catalog. Only the owner can unpublish."""
    data = request.get_json()
    title = (data.get('title') or '').strip()
    if not title:
        return jsonify({'error': 'Title is required'}), 400

    if not g.firebase_uid:
        return jsonify({'error': 'Authentication required'}), 401

    if not firestore_db:
        return jsonify({'error': 'Firestore not available'}), 503

    song = get_published_song(title)
    if not song:
        return jsonify({'error': f'Song not found: {title}'}), 404

    # Only the owner can unpublish; a doc with no owner is the admins' to remove.
    owner = song.get('ownerId')
    if owner != g.firebase_uid and not (not owner and g.firebase_uid in DASHBOARD_UIDS):
        return jsonify({'error': 'You can only unpublish your own songs'}), 403

    # Don't allow unpublishing catalog-synced songs
    if song.get('syncedFrom'):
        return jsonify({'error': 'Cannot unpublish catalog songs'}), 403

    # Don't allow unpublishing derived charts (#267) — regenerated by the
    # conversion pipeline, not user-published.
    if song.get('derived'):
        return jsonify({'error': 'Cannot unpublish derived charts (regenerated by the conversion pipeline)'}), 403

    _unpublish_published_song(song, title)

    return jsonify({'success': True, 'title': title})


# #965: where song-corpus-barstock.json goes. Set only in prod's fly.toml:
# staging shares musicforge-pdfs with prod, and its songIDs must never reach
# the file split-recording stores on every take. Unset = no write.
BARSTOCK_CORPUS_BUCKET = os.getenv('BARSTOCK_CORPUS_BUCKET') or None


def _run_in_background(fn):
    threading.Thread(target=fn, name='barstock-corpus', daemon=True).start()


def _rewrite_barstock_corpus():
    """#965: rebuild song-corpus-barstock.json, which split-recording reads to
    name takes, after the response: a slow Firestore or S3 must not hold a
    publish open. Best-effort; a publish or unpublish never fails on it."""
    bucket = BARSTOCK_CORPUS_BUCKET
    if not bucket:
        return
    db, s3 = firestore_db, s3_client

    def rewrite():
        try:
            write_barstock_corpus(db, s3, bucket, stream_kwargs=FIRESTORE_STREAM)
        except Exception as e:  # noqa: BLE001
            print(f"EVENT barstock_corpus_failed error={e!r}", flush=True)

    _run_in_background(rewrite)


def _unpublish_published_song(song, title, *, audit_row=None, title_keyed=True):
    """The unpublish cleanup both unpublish routes run: the publishedSongs doc,
    the BarStock PDF under generated/<safe title>.pdf, the s3SourceKey object
    and the catalog.db row. S3 is best-effort.

    audit_row, when given, is written to auditLog in one batch with the doc
    delete (the admin route). title_keyed=False skips the two steps keyed by
    title rather than doc id (the generated PDF and catalog.db), for when
    another published chart carries the same title."""
    doc_ref = firestore_db.collection('publishedSongs').document(song['_id'])
    if audit_row is None:
        doc_ref.delete(**FIRESTORE_WRITE)
    else:
        batch = firestore_db.batch()
        batch.set(firestore_db.collection('auditLog').document(), audit_row)
        batch.delete(doc_ref)
        batch.commit(**FIRESTORE_WRITE)

    # Delete PDF from S3 if barstock
    if title_keyed and song.get('format') == 'barstock' and s3_client:
        safe_title = re_module.sub(r'[^\w\s\-]', '', title).strip() or 'chart'
        try:
            s3_client.delete_object(Bucket=S3_CUSTOM_BUCKET, Key=f'generated/{safe_title}.pdf')
        except Exception:
            pass  # PDF cleanup is best-effort

    # Delete source from S3
    s3_key = song.get('s3SourceKey')
    if s3_key and s3_client:
        try:
            s3_client.delete_object(Bucket=S3_CUSTOM_BUCKET, Key=s3_key)
        except Exception:
            pass

    # Also remove from catalog.db if present
    if title_keyed:
        db.delete_song(title)

    if song.get('format') == 'barstock':
        _rewrite_barstock_corpus()


# Whitelist of metadata fields editable by song owner
_EDITABLE_METADATA = {
    'tempo_bpm': 'tempoBpm',
    'time_signature': 'timeSignature',
}

@app.route('/api/v2/songwriter/metadata', methods=['PATCH'])
@verify_firebase_token
def songwriter_update_metadata():
    """Update metadata on a published song. Only the owner can edit."""
    data = request.get_json()
    title = (data.get('title') or '').strip()
    if not title:
        return jsonify({'error': 'Title is required'}), 400

    if not firestore_db:
        return jsonify({'error': 'Firestore not available'}), 503

    if not g.firebase_uid:
        return jsonify({'error': 'Authentication required'}), 401

    # Build update dict from provided fields
    update_dict = {}
    updated_fields = []
    for api_field, firestore_field in _EDITABLE_METADATA.items():
        if api_field in data:
            value = data[api_field]

            # Validate each field
            if api_field == 'tempo_bpm':
                if value is not None:
                    if not isinstance(value, (int, float)) or value != int(value):
                        return jsonify({'error': 'tempo_bpm must be an integer'}), 400
                    value = int(value)
                    if value < 20 or value > 400:
                        return jsonify({'error': 'tempo_bpm must be between 20 and 400'}), 400
            elif api_field == 'time_signature':
                if value is not None:
                    if not isinstance(value, str) or not re_module.match(r'^\d+/\d+$', value):
                        return jsonify({'error': 'time_signature must match N/N format'}), 400

            update_dict[firestore_field] = value
            updated_fields.append(api_field)

    if not update_dict:
        return jsonify({'error': 'No editable fields provided'}), 400

    song = get_published_song(title)
    if not song:
        return jsonify({'error': f'Song not found: {title}'}), 404

    if song.get('ownerId') and song['ownerId'] != g.firebase_uid:
        return jsonify({'error': 'You can only edit your own songs'}), 403

    if song.get('syncedFrom'):
        return jsonify({'error': 'Cannot edit catalog-synced songs'}), 403

    # #267: derived charts are regenerated by the conversion pipeline, not
    # owner-editable, even though ownerId is None (same as catalog-synced).
    if song.get('derived'):
        return jsonify({'error': 'Cannot edit derived charts (regenerated by the conversion pipeline)'}), 403

    update_dict['updatedAt'] = datetime.now(timezone.utc)
    firestore_db.collection('publishedSongs').document(song['_id']).update(update_dict, **FIRESTORE_WRITE)

    return jsonify({'success': True, 'title': title, 'updated_fields': updated_fields})


# ---------------------------------------------------------------------------
# Bands (#427): cross-user writes run here, owner-checked against
# groups/{id}.ownerId. Clients keep reading bands/setlists from Firestore.
# ---------------------------------------------------------------------------

def _band_op(fn, *args):
    if not firestore_db:
        return jsonify({'error': 'Firestore not available'}), 503
    try:
        return jsonify(fn(firestore_db, *args)), 200
    except BandOpError as e:
        return jsonify({'error': e.message}), e.status
    except Exception as e:
        # A transaction whose begin timed out surfaces as @transactional's
        # rollback ValueError; answer the timeout under it with a 504 (#632).
        timeout = outbound_timeout_cause(e)
        if timeout is None:
            raise
        return upstream_timeout(timeout)


# Cutover write fence, backend half. Built for the setlist ownership cutover:
# while the fence is up nobody can delete a group, so a deploy sequence that
# changes what group deletion does (it stopped deleting the group's setlists)
# cannot lose a setlist halfway through. The operator sets BANDS_CUTOVER_FENCE
# before anything else changes and unsets it after the new rules are deployed;
# the rules deploy does not lift this half. The cutover of 2026-09-27 ran
# without the fence (docs/decisions.md, 2026-09-27); the gate is off unless set.
#
# The rules half (tools/build_fence_rules.py) cannot fence group deletion: the
# backend deletes groups with the Admin SDK, and the Admin SDK bypasses rules
# entirely. So the client-facing HTTP route is gated here instead.
#
# Deliberately NOT gated: band_ops.disband_band itself. Operator tools import
# from band_ops and must keep working under the fence — including the migration
# sweep, which runs from the operator's laptop and never calls this backend.
#
# Read per request, not captured at import: the operator turns this on and off
# by redeploying, and a module-level constant would make the behaviour depend on
# import order in tests.
#
# Fails ON, not off. Only the listed OFF spellings (and unset/empty) leave the
# route open; ANY other non-empty value raises the fence and logs a warning
# naming it. The earlier "only 1/true/yes count as on" reading meant
# BANDS_CUTOVER_FENCE=on or =enabled left production wide open while the
# operator's checklist said the fence was up — the one failure mode that must
# not be silent. Default off: an unset variable never fences production.
CUTOVER_FENCE_ON_VALUES = ('1', 'true', 'yes')
CUTOVER_FENCE_OFF_VALUES = ('', '0', 'false', 'no', 'off')


def cutover_fence_active():
    raw = os.getenv('BANDS_CUTOVER_FENCE', '')
    value = raw.strip().lower()
    if value in CUTOVER_FENCE_OFF_VALUES:
        return False
    if value not in CUTOVER_FENCE_ON_VALUES:
        app.logger.warning(
            'BANDS_CUTOVER_FENCE=%r is not a recognised spelling; treating it '
            'as ON and refusing group deletion. Recognised: %s (on), %s or '
            'unset (off).',
            raw, '/'.join(CUTOVER_FENCE_ON_VALUES),
            '/'.join(v for v in CUTOVER_FENCE_OFF_VALUES if v))
    return True


def _fenced_response():
    return jsonify({
        'error': 'MusicForge is in a short maintenance window — setlists and '
                 'groups are read-only for a few minutes. Your charts, '
                 'setlists and Groove Sync all still work. Please try again '
                 'shortly.',
        'fenced': True,
    }), 503


@app.route('/api/v2/bands/lookup', methods=['GET'])
@verify_firebase_token
def band_lookup():
    code = (request.args.get('code') or '').strip()
    if not code:
        return jsonify({'error': 'code is required'}), 400
    ip = request.headers.get('Fly-Client-IP') or request.remote_addr or 'unknown'
    if not band_lookup_rate_limiter.allow(ip, time.time()):
        return jsonify({'error': 'Too many requests'}), 429
    if not firestore_db:
        return jsonify({'error': 'Firestore not available'}), 503
    band = lookup_band(firestore_db, code)
    if not band:
        return jsonify({'error': 'Band not found'}), 404
    if not g.firebase_uid:
        # Ruling: anonymous lookup shows the band name before sign-in; a
        # Firebase uid is not part of that.
        band['ownerId'] = None
    return jsonify({'band': band}), 200


@app.route('/api/v2/bands', methods=['POST'])
@require_firebase_auth
def band_create():
    data = request.get_json(silent=True)
    name = data.get('name') if isinstance(data, dict) else None
    if not isinstance(name, str) or not name.strip():
        return jsonify({'error': 'name is required'}), 400
    return _band_op(create_band, name, g.firebase_uid)


@app.route('/api/v2/bands/join', methods=['POST'])
@require_firebase_auth
def band_join():
    data = request.get_json(silent=True) or {}
    code = (data.get('code') or '').strip()
    if not code:
        return jsonify({'error': 'code is required'}), 400
    return _band_op(join_band, code, g.firebase_uid)


@app.route('/api/v2/bands/<band_id>/members/<uid>', methods=['DELETE'])
@require_firebase_auth
def band_evict_member(band_id, uid):
    return _band_op(evict_member, band_id, g.firebase_uid, uid)


@app.route('/api/v2/bands/<band_id>/leave', methods=['POST'])
@require_firebase_auth
def band_leave(band_id):
    return _band_op(leave_band, band_id, g.firebase_uid)


@app.route('/api/v2/bands/<band_id>/transfer', methods=['POST'])
@require_firebase_auth
def band_transfer_ownership(band_id):
    data = request.get_json(silent=True) or {}
    to_uid = (data.get('toUid') or '').strip()
    if not to_uid:
        return jsonify({'error': 'toUid is required'}), 400
    if '/' in to_uid:
        return jsonify({'error': 'toUid is invalid'}), 400
    return _band_op(transfer_ownership, band_id, g.firebase_uid, to_uid)


@app.route('/api/v2/bands/<band_id>', methods=['DELETE'])
@require_firebase_auth
def band_disband(band_id):
    # Refuse before any Firestore access and before disband_band is called —
    # the fence exists to stop the write, not to roll it back.
    if cutover_fence_active():
        response, status = _fenced_response()
        response.headers['Retry-After'] = '2700'  # 45 min, the announced window
        return response, status
    return _band_op(disband_band, band_id, g.firebase_uid)


@app.route('/api/v2/bands/<band_id>/unshare-preview', methods=['GET'])
@require_firebase_auth
def band_unshare_preview(band_id):
    return _band_op(unshare_preview, band_id, g.firebase_uid)


def restore_custom_sources():
    """
    On startup, download user-generated .ly files from S3 custom-sources/ prefix
    to custom-charts/Core/. Ensures persistence across Fly.io deploys.

    When Firestore is available, only downloads files referenced by active
    format=='custom' songs — prevents orphaned .ly files (e.g. songs migrated
    to barstock) from being pulled back down on every startup.
    """
    if not s3_client:
        return

    # Build allowlist from Firestore when available; fall back to download-all.
    allowed_filenames = None
    if firestore_db:
        try:
            docs = firestore_db.collection('publishedSongs').where('format', '==', 'custom').stream()
            allowed_filenames = set()
            for doc in docs:
                for cf in (doc.to_dict().get('coreFiles') or []):
                    allowed_filenames.add(cf)
        except Exception as e:
            print(f"⚠️  Could not build custom sources allowlist: {e}")
            allowed_filenames = None

    try:
        paginator = s3_client.get_paginator('list_objects_v2')
        pages = paginator.paginate(
            Bucket=S3_CUSTOM_BUCKET,
            Prefix=S3_CUSTOM_SOURCES_PREFIX
        )

        core_dir = CUSTOM_CHARTS_DIR / 'Core'
        core_dir.mkdir(parents=True, exist_ok=True)
        count = 0

        for page in pages:
            for obj in page.get('Contents', []):
                s3_key = obj['Key']
                filename = s3_key[len(S3_CUSTOM_SOURCES_PREFIX):]
                if not filename or not filename.endswith('.ly'):
                    continue

                if allowed_filenames is not None and filename not in allowed_filenames:
                    continue  # orphaned — not referenced by any active custom song

                local_path = core_dir / filename
                if not local_path.exists():
                    s3_client.download_file(S3_CUSTOM_BUCKET, s3_key, str(local_path))
                    count += 1

        if count > 0:
            print(f"✅ Restored {count} user-generated .ly files from S3")

    except ClientError as e:
        if e.response['Error']['Code'] != '404':
            print(f"⚠️  Error restoring custom sources: {e}")


def publisher_slug_for_uid(uid):
    """The publisher slug this account claimed (publishers/{slug}.uid), or None. One slug per account is a client rule."""
    if not firestore_db or not uid:
        return None
    for doc in firestore_db.collection('publishers').where('uid', '==', uid).limit(1).stream(**FIRESTORE_STREAM):
        return doc.id
    return None


def owned_chart_ids(uid):
    """Every chartId already on this owner's published songs — the taken set for minting."""
    ids = set()
    for doc in firestore_db.collection('publishedSongs').where('ownerId', '==', uid).stream(**FIRESTORE_STREAM):
        cid = (doc.to_dict() or {}).get('chartId')
        if cid:
            ids.add(cid)
    return ids


def sync_catalog_to_firestore():
    """Boot caller of catalog_sync. Reads this module's globals at call time (tests patch them)."""
    if not firestore_db:
        print("ℹ️  Firestore not available - skipping catalog sync")
        return
    catalog_sync.sync_catalog_to_firestore(firestore_db, Path(DB_FILE), db)


def write_catalog_meta_at_boot():
    """Boot caller of catalog_sync.write_catalog_meta: the providers (Include versions)
    and the chart-options registry, for the web. The bundled fallback registry never
    overwrites the doc.

    Written only once the rows for this catalog.db are in (the row sync's completion
    marker holds this file's hash). On a changed-hash boot the worker that lost the
    claim would otherwise publish the new hash before the winner's rows land, and
    the doc would stay ahead of the rows if the winner then failed."""
    if not firestore_db:
        return
    if _REGISTRY_FALLBACK_REASON:
        log_event('catalog_meta_skipped', level='warning', reason=_REGISTRY_FALLBACK_REASON)
        return
    db_hash = catalog_sync.catalog_db_hash(Path(DB_FILE))
    marker = firestore_db.collection('_metadata').document('catalogSync').get(**FIRESTORE_READ)
    if ((marker.to_dict() if marker.exists else None) or {}).get('catalogDbHash') != db_hash:
        log_event('catalog_meta_skipped', reason='rows not synced for this catalog.db yet')
        return
    written = catalog_sync.write_catalog_meta(
        firestore_db, db.get_providers(), _enrich_registry(_REGISTRY_PAYLOAD),
        db_hash, db.get_metadata().get('built_at'))
    print("✅ catalogMeta/current written" if written else "✅ catalogMeta/current up to date")


def get_published_song(title):
    """Look up a published song by title from Firestore. Returns dict or None."""
    if not firestore_db:
        return None
    docs = firestore_db.collection('publishedSongs') \
        .where('title', '==', title).limit(1).stream(**FIRESTORE_STREAM)
    for doc in docs:
        data = doc.to_dict()
        data['_id'] = doc.id
        return data
    return None


def validate_startup():
    """Validate required configuration on startup."""
    errors = []

    # Make sure the sources root exists (and, locally, is seeded from the pin)
    # before anything extracts into it or compiles out of it.
    init_sources_root()

    # Download Core/Include from S3 (before catalog, which may reference them)
    init_lilypond_sources()

    # Initialize catalog database
    try:
        init_catalog_db()
    except FileNotFoundError:
        errors.append(f"{DB_FILE} not found. Run build_catalog.py first!")
    except Exception as e:
        errors.append(f"Failed to load catalog database: {e}")

    # Validate S3 configuration if enabled
    if USE_S3:
        if not s3_client:
            print("⚠️  Warning: S3 enabled but client initialization failed")
        else:
            # Test S3 connectivity
            try:
                s3_client.head_bucket(Bucket=S3_BUCKET)
                print(f"✅ S3 bucket '{S3_BUCKET}' is accessible")
            except ClientError as e:
                error_code = e.response['Error']['Code']
                if error_code == '404':
                    errors.append(f"S3 bucket '{S3_BUCKET}' does not exist")
                elif error_code == '403':
                    errors.append(f"No permission to access S3 bucket '{S3_BUCKET}'")
                else:
                    print(f"⚠️  Warning: Could not verify S3 bucket access: {e}")

    # Check for required environment variables in production
    if os.getenv('PORT'):  # Assume production if PORT env var is set
        if USE_S3 and not os.getenv('AWS_ACCESS_KEY_ID'):
            errors.append("AWS_ACCESS_KEY_ID not set (required when USE_S3=true in production)")
        if USE_S3 and not os.getenv('AWS_SECRET_ACCESS_KEY'):
            errors.append("AWS_SECRET_ACCESS_KEY not set (required when USE_S3=true in production)")

    if errors:
        print("\n❌ STARTUP VALIDATION FAILED:")
        for error in errors:
            print(f"   • {error}")
        print("\nCannot start server. Fix the errors above and try again.\n")
        sys.exit(1)

    # Restore user-generated .ly files from S3 (after catalog is loaded)
    restore_custom_sources()

    # Sync catalog.db to Firestore (replaces restore_weasyprint_songs)
    try:
        sync_catalog_to_firestore()
    except Exception as e:
        print(f"⚠️  Firestore catalog sync failed (non-fatal): {e}")
        print("   Catalog will be served from catalog.db fallback")
        return  # no meta write over rows that did not sync

    # catalogMeta/current (providers, chart-options registry): its own try, so a
    # failure here is not reported as a row-sync failure. Non-fatal too.
    try:
        write_catalog_meta_at_boot()
    except Exception as e:
        log_event('catalog_meta_failed', level='warning', error=f'{type(e).__name__}: {e}')
        print(f"⚠️  catalogMeta/current write failed (non-fatal): {e}")


# Initialize database and validate configuration at module load time
# (needed for gunicorn which doesn't run __main__ block)
validate_startup()


if __name__ == '__main__':
    # Listen on all interfaces to allow iPad access on local network
    # Port 5001 (5000 is often used by AirPlay on macOS)
    PORT = 5001
    local_ip = get_local_ip()

    print("\n" + "="*70)
    print("🎵  JAZZ PICKER IS RUNNING!")
    print("="*70)
    print(f"\n📱 On this computer:")
    print(f"   → http://localhost:{PORT}")
    print(f"\n📱 From iPad/iPhone on same WiFi network:")
    print(f"   → http://{local_ip}:{PORT}")
    print(f"\n💡 Tip: Bookmark the iPad URL for quick access!")
    print("\n" + "="*70 + "\n")

    app.run(debug=True, host='0.0.0.0', port=PORT)
