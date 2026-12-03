"""Server-side Google Drive OAuth with encrypted refresh-token storage.

Only short-lived access tokens cross back to the browser. Refresh tokens are
encrypted before being written to Firestore and are never included in logs or
responses.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import logging
import os
import secrets
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit, urlunsplit, parse_qsl
from urllib.request import Request, urlopen

from cryptography.fernet import Fernet, InvalidToken
from flask import Blueprint, g, jsonify, redirect, request
from google.cloud import firestore

from outbound_timeouts import FIRESTORE_READ, FIRESTORE_WRITE


DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
STATE_COOKIE = "mf_drive_oauth_state"
COOKIE_PATH = "/api/v2/drive/oauth"
STATE_TTL = timedelta(minutes=10)
REFRESH_TIMEOUT_SECONDS = 2
AUTHORIZATION_CODE_TIMEOUT_SECONDS = 10

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class OAuthConfig:
    client_id: str
    client_secret: str
    redirect_uri: str
    frontend_url: str
    encryption_key: str

    @classmethod
    def from_env(cls):
        return cls(
            client_id=os.getenv("GOOGLE_DRIVE_OAUTH_CLIENT_ID", ""),
            client_secret=os.getenv("GOOGLE_DRIVE_OAUTH_CLIENT_SECRET", ""),
            redirect_uri=os.getenv("GOOGLE_DRIVE_OAUTH_REDIRECT_URI", ""),
            frontend_url=os.getenv("GOOGLE_DRIVE_OAUTH_FRONTEND_URL", ""),
            encryption_key=os.getenv("DRIVE_TOKEN_ENCRYPTION_KEY", ""),
        )

    def ready(self):
        callback = urlsplit(self.redirect_uri)
        frontend = urlsplit(self.frontend_url)
        return (all((self.client_id, self.client_secret, self.encryption_key))
                and callback.scheme in ("http", "https")
                and (callback.scheme == "https" or callback.hostname == "localhost")
                and callback.netloc == frontend.netloc
                and callback.scheme == frontend.scheme
                and callback.path == COOKIE_PATH + "/callback"
                and not callback.query and not callback.fragment
                and not callback.username and not frontend.username
                and frontend.path in ("", "/") and not frontend.query and not frontend.fragment)


class GoogleOAuthError(Exception):
    def __init__(self, code="provider_error", status=502):
        super().__init__(code)
        self.code = code
        self.status = status


def _post_form(url, fields, timeout=REFRESH_TIMEOUT_SECONDS):
    """POST a form to Google and parse JSON without ever logging its values."""
    body = urlencode(fields).encode("utf-8")
    req = Request(url, data=body, headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urlopen(req, timeout=timeout) as response:
            raw = response.read()
    except HTTPError as exc:
        try:
            payload = json.loads(exc.read().decode("utf-8"))
            code = payload.get("error", "provider_error") if isinstance(payload, dict) else "provider_error"
        except (ValueError, UnicodeDecodeError):
            code = "provider_error"
        raise GoogleOAuthError(code, exc.code) from None
    except (URLError, TimeoutError):
        raise GoogleOAuthError() from None
    try:
        payload = json.loads(raw.decode("utf-8")) if raw else {}
        if not isinstance(payload, dict):
            raise GoogleOAuthError()
        return payload
    except (ValueError, UnicodeDecodeError):
        raise GoogleOAuthError() from None


def _state_id(state):
    return hashlib.sha256(state.encode("utf-8")).hexdigest()


def _credential_ref(db, uid):
    return db.collection("driveOAuthCredentials").document(uid)


def _attempt_ref(db, uid):
    return db.collection("driveOAuthAttempts").document(uid)


def _has_stored_credential(db, uid):
    """Return whether a credential exists, or None when Firestore is unavailable."""
    try:
        return _credential_ref(db, uid).get(**FIRESTORE_READ).exists
    except Exception:
        return None


def _save_current_grant(db, uid, state, credential):
    """Disconnect or a newer Connect supersedes an in-flight code exchange."""
    @firestore.transactional
    def save(transaction):
        attempt = _attempt_ref(db, uid).get(transaction=transaction, **FIRESTORE_READ)
        if not attempt.exists or attempt.to_dict().get("stateHash") != _state_id(state):
            return False
        transaction.set(_credential_ref(db, uid), credential)
        return True
    return save(db.transaction())


def _delete_current_grant(db, ref, snapshot):
    """Delete an observed grant, reporting whether a newer one replaced it."""
    @firestore.transactional
    def delete(transaction):
        current = ref.get(transaction=transaction, **FIRESTORE_READ)
        if not current.exists:
            return "absent"
        if current.to_dict() == snapshot.to_dict():
            transaction.delete(ref)
            return "deleted"
        return "replaced"
    return delete(db.transaction())


def _consume_state(db, state):
    """Read and delete a state record in one transaction so it is single-use."""
    ref = db.collection("driveOAuthStates").document(_state_id(state))

    @firestore.transactional
    def consume(transaction):
        snapshot = ref.get(transaction=transaction, **FIRESTORE_READ)
        if not snapshot.exists:
            return None
        transaction.delete(ref)
        return snapshot.to_dict()

    return consume(db.transaction())


def _fernet(config):
    try:
        return Fernet(config.encryption_key.encode("ascii"))
    except (ValueError, UnicodeEncodeError):
        return None


def _return_path(value):
    # Reject authority URLs, backslashes and controls before browser normalization.
    if (not isinstance(value, str) or not value.startswith('/') or value.startswith('//')
            or '\\' in value or any(ord(c) < 32 or ord(c) == 127 for c in value)):
        return '/settings'
    parsed = urlsplit(value)
    if parsed.scheme or parsed.netloc:
        return '/settings'
    return value


def _frontend_redirect(config, result, return_to='/settings'):
    path = urlsplit(_return_path(return_to))
    query = [(k, v) for k, v in parse_qsl(path.query) if k != 'drive']
    query.append(('drive', result))
    destination = urlunsplit(('', '', path.path, urlencode(query), path.fragment))
    response = redirect(config.frontend_url.rstrip('/') + destination)
    response.delete_cookie(STATE_COOKIE, path=COOKIE_PATH)
    return response


def register_drive_oauth_routes(app, require_firebase_auth, get_firestore_db):
    bp = Blueprint("drive_oauth", __name__)

    @bp.after_request
    def private_response(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    def dependencies():
        config = OAuthConfig.from_env()
        db = get_firestore_db()
        cipher = _fernet(config) if config.ready() else None
        return config, db, cipher

    def storage_error():
        return jsonify({"error": "Could not access Google Drive connection", "code": "oauth_storage_error"}), 503

    def credential_replaced_error():
        return jsonify({"error": "Google Drive connection changed; retry", "code": "credential_replaced"}), 503

    @bp.get("/api/v2/drive/oauth/health")
    def health():
        config = OAuthConfig.from_env()
        fields = {
            "GOOGLE_DRIVE_OAUTH_CLIENT_ID": config.client_id,
            "GOOGLE_DRIVE_OAUTH_CLIENT_SECRET": config.client_secret,
            "GOOGLE_DRIVE_OAUTH_REDIRECT_URI": config.redirect_uri,
            "GOOGLE_DRIVE_OAUTH_FRONTEND_URL": config.frontend_url,
            "DRIVE_TOKEN_ENCRYPTION_KEY": config.encryption_key,
        }
        invalid = {name for name, value in fields.items() if not value}
        try:
            configured = bool(config.ready())
        except ValueError:
            configured = False
        if not configured and not invalid:
            # These two variables must describe the same origin and a valid callback.
            invalid.update(("GOOGLE_DRIVE_OAUTH_REDIRECT_URI", "GOOGLE_DRIVE_OAUTH_FRONTEND_URL"))
        cipher = _fernet(config)
        if cipher is None:
            invalid.add("DRIVE_TOKEN_ENCRYPTION_KEY")
        if invalid:
            logger.warning("DRIVE_OAUTH_HEALTH_INVALID %s", ",".join(sorted(invalid)))
        db = get_firestore_db()
        if db is None:
            logger.warning("DRIVE_OAUTH_HEALTH_UNAVAILABLE firestore_db")
        ready = configured and cipher is not None and db is not None
        return jsonify({"ready": ready}), 200 if ready else 503

    @bp.post("/api/v2/drive/oauth/start")
    @require_firebase_auth
    def start():
        config, db, cipher = dependencies()
        if not config.ready() or cipher is None or db is None:
            return jsonify({"error": "Google Drive OAuth is not configured", "code": "oauth_not_configured"}), 503

        state = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        try:
            db.collection("driveOAuthStates").document(_state_id(state)).set({
                "uid": g.firebase_uid,
                "returnTo": _return_path((request.get_json(silent=True) or {}).get("returnTo")),
                "createdAt": now,
                "expiresAt": now + STATE_TTL,
            }, **FIRESTORE_WRITE)
            _attempt_ref(db, g.firebase_uid).set({"stateHash": _state_id(state), "expiresAt": now + STATE_TTL},
                                                 **FIRESTORE_WRITE)
        except Exception:
            return jsonify({"error": "Could not start Google Drive connection", "code": "oauth_storage_error"}), 503
        params = {
            "client_id": config.client_id,
            "redirect_uri": config.redirect_uri,
            "response_type": "code",
            "scope": DRIVE_SCOPE,
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "false",
            "state": state,
        }
        response = jsonify({"authorizationUrl": f"{GOOGLE_AUTH_URL}?{urlencode(params)}"})
        response.set_cookie(STATE_COOKIE, state, max_age=int(STATE_TTL.total_seconds()),
                            httponly=True, secure=config.redirect_uri.startswith("https:"),
                            samesite="Lax", path=COOKIE_PATH)
        return response

    @bp.get("/api/v2/drive/oauth/callback")
    def callback():
        config, db, cipher = dependencies()
        if not config.ready() or cipher is None or db is None:
            return _frontend_redirect(config, "error")
        state = request.args.get("state", "")
        code = request.args.get("code", "")
        cookie_state = request.cookies.get(STATE_COOKIE, "")
        if not state or not cookie_state or not secrets.compare_digest(state.encode("utf-8"), cookie_state.encode("utf-8")):
            return _frontend_redirect(config, "error")
        try:
            state_data = _consume_state(db, state)
        except Exception:
            state_data = None
        now = datetime.now(timezone.utc)
        expires_at = state_data.get("expiresAt") if state_data else None
        if not state_data or not isinstance(expires_at, datetime):
            return _frontend_redirect(config, "error")
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at <= now or not code or request.args.get("error"):
            return _frontend_redirect(config, "error", state_data.get("returnTo"))

        try:
            token_data = _post_form(GOOGLE_TOKEN_URL, {
                "code": code,
                "client_id": config.client_id,
                "client_secret": config.client_secret,
                "redirect_uri": config.redirect_uri,
                "grant_type": "authorization_code",
            }, timeout=AUTHORIZATION_CODE_TIMEOUT_SECONDS)
        except GoogleOAuthError:
            return _frontend_redirect(config, "error", state_data.get("returnTo"))
        refresh_token = token_data.get("refresh_token")
        if not isinstance(refresh_token, str) or not refresh_token:
            return _frontend_redirect(config, "error", state_data.get("returnTo"))

        try:
            encrypted = cipher.encrypt(refresh_token.encode("utf-8")).decode("ascii")
            saved = _save_current_grant(db, state_data["uid"], state, {
                "provider": "googleDrive",
                "refreshTokenCiphertext": encrypted,
                "encryptionVersion": 1,
                "scope": DRIVE_SCOPE,
                "createdAt": now,
                "updatedAt": now,
            })
        except Exception:
            saved = False
        if not saved:
            existing_credential = _has_stored_credential(db, state_data["uid"])
            if existing_credential is True:
                # Google revoke is grant-wide. Preserve the visible, stored
                # connection rather than revoking it through this stale callback.
                logger.warning("Superseded Drive callback is preserving the existing Drive connection")
            elif existing_credential is None:
                # An unavailable Firestore read must be treated as possibly live;
                # revocation can invalidate a credential we cannot inspect.
                logger.warning("Superseded Drive callback could not confirm whether a Drive connection exists")
            else:
                # No stored credential means revocation remains the best effort
                # cleanup for a token the app failed to persist. A later callback
                # can save between this read and Google's external revoke; that
                # operation cannot be made atomic with Firestore.
                try:
                    _post_form(GOOGLE_REVOKE_URL, {"token": refresh_token})
                except Exception:
                    pass
        return _frontend_redirect(config, "connected" if saved else "error", state_data.get("returnTo"))

    @bp.post("/api/v2/drive/oauth/token")
    @require_firebase_auth
    def token():
        config, db, cipher = dependencies()
        if not config.ready() or cipher is None or db is None:
            return jsonify({"error": "Google Drive OAuth is not configured", "code": "oauth_not_configured"}), 503
        ref = _credential_ref(db, g.firebase_uid)
        try:
            snapshot = ref.get(**FIRESTORE_READ)
            if not snapshot.exists:
                return jsonify({"error": "Google Drive is not connected", "code": "drive_not_connected"}), 404
            credential = snapshot.to_dict()
        except Exception:
            return storage_error()
        try:
            encrypted = credential["refreshTokenCiphertext"]
            refresh_token = cipher.decrypt(encrypted.encode("ascii")).decode("utf-8")
        except (KeyError, AttributeError, UnicodeError, InvalidToken):
            return jsonify({"error": "Stored Drive credential is unreadable", "code": "credential_unreadable"}), 500
        try:
            token_data = _post_form(GOOGLE_TOKEN_URL, {
                "client_id": config.client_id,
                "client_secret": config.client_secret,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            })
        except GoogleOAuthError as exc:
            if exc.code == "invalid_grant":
                try:
                    deleted = _delete_current_grant(db, ref, snapshot)
                except Exception:
                    return storage_error()
                if deleted == "replaced":
                    # A later callback saved a working credential. Do not tell
                    # the client that Drive is absent and let it retry instead.
                    return credential_replaced_error()
                return jsonify({"error": "Google Drive is not connected", "code": "drive_not_connected"}), 401
            return jsonify({"error": "Could not refresh Google Drive access", "code": "provider_error"}), 502
        access_token = token_data.get("access_token")
        expires_in = token_data.get("expires_in")
        if not access_token or not isinstance(access_token, str) or type(expires_in) is not int or expires_in <= 0:
            return jsonify({"error": "Google returned an invalid token response", "code": "provider_error"}), 502
        return jsonify({"access_token": access_token, "expires_in": expires_in})

    @bp.delete("/api/v2/drive/oauth")
    @require_firebase_auth
    def disconnect():
        config, db, cipher = dependencies()
        if not config.ready() or cipher is None or db is None:
            return jsonify({"error": "Google Drive OAuth is not configured", "code": "oauth_not_configured"}), 503
        # Invalidate outstanding authorization attempts before contacting Google.
        try:
            _attempt_ref(db, g.firebase_uid).delete(**FIRESTORE_WRITE)
            ref = _credential_ref(db, g.firebase_uid)
            snapshot = ref.get(**FIRESTORE_READ)
            if not snapshot.exists:
                return "", 204
            credential = snapshot.to_dict()
        except Exception:
            return storage_error()
        try:
            encrypted = credential["refreshTokenCiphertext"]
            refresh_token = cipher.decrypt(encrypted.encode("ascii")).decode("utf-8")
        except (KeyError, AttributeError, UnicodeError, InvalidToken):
            try:
                deleted = _delete_current_grant(db, ref, snapshot)
            except Exception:
                return storage_error()
            if deleted == "replaced":
                return credential_replaced_error()
            return "", 204
        try:
            _post_form(GOOGLE_REVOKE_URL, {"token": refresh_token})
        except GoogleOAuthError as exc:
            # A credential Google already considers invalid is disconnected in
            # practice. For transient failures, retain it so revocation can be retried.
            if exc.code not in ("invalid_token", "invalid_grant") or exc.status != 400:
                return jsonify({"error": "Could not disconnect Google Drive", "code": "provider_error"}), 502
        try:
            deleted = _delete_current_grant(db, ref, snapshot)
        except Exception:
            return storage_error()
        if deleted == "replaced":
            # A concurrent callback changed the connection while revocation was
            # in flight, so the client must retry rather than claim success.
            return credential_replaced_error()
        return "", 204

    app.register_blueprint(bp)
