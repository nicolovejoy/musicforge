#!/usr/bin/env python3
"""
Mirror MusicForge accounts into Resend for the Product updates list (#398 part 2).

One direction: Firebase Auth users + the profile toggle -> Resend contacts on
the topic `musicforge:product-updates`. Run by hand before a send. Email is
opt-in (ruled 2026-11-16, #580): an account that has not answered the sign-up
consent gate (no string `acceptedTermsVersion` on its profile) and has stored
no choice is left alone, never written. Never touches a Resend contact that is
not a MusicForge account (the contact store is shared across projects).
Dry-run by default; --apply to write (Resend, and the marker docs below on Firestore).

Re-subscribing (#990). A topic opt-out in Resend has two possible authors: the
person (the unsubscribe link in an email) or this tool (OPT_OUT, when the
profile says email is off). Only the second may ever be undone. So when this
tool opts a contact out it writes a marker doc `resendSyncMarkers/{uid}`:
`{emailSha256: <hex sha256 of the lowercased, stripped address it opted out>,
at: <server UTC timestamp>}`, created or replaced whole; clearing it deletes
the doc. The address itself is stored nowhere. firestore.rules has no match
for that collection, so no client can read or write it; only the Admin SDK
reaches it. The tool never writes to `users/{uid}`. The markers are read once,
with the profiles, before any write, and attached to each loaded profile in
memory under MARKER_FIELD (a field of that name on the profile doc itself is
dropped, since the profile's owner can write it). The marker is keyed by uid
but vouches for a Resend state keyed by email, so it counts only when its
`emailSha256` is the hash of the account's current address; a marker for
another address (the account's email changed) is no marker at all. A contact
opted out in Resend whose profile is now on is re-subscribed only with a
matching marker (RESUBSCRIBE, which deletes it); without one the contact stays
skipped forever.
A contact unsubscribed from all mail in Resend is never re-subscribed and
never written: the tool never sets that flag. Any action that leaves the
contact opted in also clears a matching marker, so a marker only ever stands
beside an opt-out the tool itself wrote for that address. Opt-outs this tool
wrote before the marker existed (2026-11-18) carry none and stay skipped,
until tools/stamp_resend_opt_out_markers.py (one-time, before the first
Broadcast) stamps them. A stamped marker carries a third key, `source:
'stamp-2026-11-18'`, so it can be told apart from this tool's own (which has
no `source`) and audited or reverted; the marker is read by `emailSha256`
alone.

Unverified accounts (#991) are still skipped; the summary counts those that
opted in, so the gap is visible.

    op run --env-file=.env.tpl -- python3 tools/sync_resend_contacts.py
    op run --env-file=.env.tpl -- python3 tools/sync_resend_contacts.py --apply

Needs RESEND_API_KEY (from .env.tpl via op run) and GOOGLE_APPLICATION_CREDENTIALS.
Spec: docs/archive.md
"""
import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Callable, Dict, Iterable, List, Optional, Set, Tuple

# Python mirror of frontend/src/utils/mailingListsLogic.ts (one list, default OFF: opt-in, ruled 2026-11-16).
MAILING_LISTS = [
    {'id': 'productUpdates', 'topic': 'musicforge:product-updates',
     'description': 'Occasional product updates from Nico (MusicForge)', 'default': False},
]
LIST = MAILING_LISTS[0]

OPT_IN, OPT_OUT = 'opt_in', 'opt_out'
RESEND_API = 'https://api.resend.com'

# resendSyncMarkers/{uid}: {emailSha256, at}, present only while that address's
# Resend opt-out is one this tool wrote (see the module docstring). No rules
# match, so Admin SDK only. MARKER_FIELD is the in-memory key load_profiles()
# attaches it under; it is never a field written to users/{uid}.
MARKERS_COLLECTION = 'resendSyncMarkers'
MARKER_FIELD = 'resendOptedOutBySync'


def email_sha256(email: str) -> str:
    """The marker's `emailSha256`: hex sha256 of the lowercased, stripped address."""
    return hashlib.sha256(email.strip().lower().encode()).hexdigest()


# ---------------------------------------------------------------- pure logic

UNANSWERED_REASON = 'has not answered the consent gate'
UNVERIFIED_REASON = 'unverified email (see --include-unverified)'
UNSUBSCRIBED_ALL_REASON = 'unsubscribed from all mail in Resend, never re-subscribe'
NO_MARKER_REASON = 'opted out in Resend, no opt-out marker from this tool, never re-subscribe'


def has_marker(profile: Optional[dict], email: str) -> bool:
    """True when the profile carries (in memory, from load_profiles) this tool's
    opt-out marker for `email`: its `emailSha256` is the hash of the address,
    case-insensitively. A marker for another address, or not in the
    {emailSha256, at} shape, is treated as no marker: it can authorize nothing.
    Other keys (the stamp tool's `source`) are ignored."""
    m = (profile or {}).get(MARKER_FIELD)
    return isinstance(m, dict) and isinstance(m.get('emailSha256'), str) and m['emailSha256'] == email_sha256(email)


def email_choice(profile: Optional[dict]) -> Optional[bool]:
    """True or False when the profile stores `mailingLists.productUpdates` as a
    boolean. Otherwise None when the profile has no string `acceptedTermsVersion`
    (the account has not answered the consent gate), else False (opt-in: the
    list default). None must never produce a write: the account has made no
    choice for this tool to mirror."""
    profile = profile or {}
    stored = (profile.get('mailingLists') or {}).get(LIST['id'])
    if isinstance(stored, bool):
        return stored
    if not isinstance(profile.get('acceptedTermsVersion'), str):
        return None
    return LIST['default']


def split_name(display_name: Optional[str]) -> Tuple[str, str]:
    """'Nico Lovejoy' -> ('Nico', 'Lovejoy'); one word -> (word, ''); None -> ('', '')."""
    parts = (display_name or '').strip().split()
    if not parts:
        return '', ''
    return parts[0], ' '.join(parts[1:])


WRITE_KINDS = ('CREATE', 'OPT_IN', 'OPT_OUT', 'RESUBSCRIBE', 'CLEAR_MARKER')


@dataclass
class Action:
    kind: str      # SKIP | OK | CREATE | OPT_IN | OPT_OUT | RESUBSCRIBE | CLEAR_MARKER
    email: str
    uid: str
    reason: str
    name: str = ''  # Auth display name, sent on CREATE only
    clear_marker: bool = False      # delete the marker doc before the Resend write
    wanted: Optional[bool] = None   # the email choice, read for an unverified skip too

    @property
    def is_write(self) -> bool:
        return self.kind in WRITE_KINDS


def auth_email(u: dict) -> str:
    """The Auth user's address as every lookup keys it: stripped, lowercased."""
    return (u.get('email') or '').strip().lower()


def ineligible_reason(u: dict, exclude: Set[str]) -> Optional[str]:
    """Why an Auth user is never considered at all (no email, excluded, disabled),
    or None. Shared with tools/stamp_resend_opt_out_markers.py."""
    email = auth_email(u)
    if not email:
        return 'no email'
    if email in exclude or u.get('uid', '') in exclude:
        return 'excluded by --exclude-file'
    if u.get('disabled'):
        return 'account disabled'
    return None


def plan_actions(auth_users: Iterable[dict], profiles: Dict[str, dict],
                 contacts: Dict[str, dict], subscriptions: Dict[str, Optional[str]],
                 include_unverified: bool = False, exclude: Optional[Set[str]] = None) -> List[Action]:
    """One Action per Auth user. `contacts` maps lowercase email -> {id, unsubscribed};
    `subscriptions` maps lowercase email -> opt_in | opt_out | None (no record).
    `exclude` holds lowercase emails and/or uids in their own case (pruned by
    hand; see load_exclude_file). `profiles` carry their marker in memory under
    MARKER_FIELD (see load_profiles).
    MusicForge never sends Firebase verification mail, so every email+password
    account is unverified forever; `include_unverified` opts them in."""
    out: List[Action] = []
    exclude = exclude or set()
    for u in auth_users:
        uid, email = u.get('uid', ''), auth_email(u)
        skip = ineligible_reason(u, exclude)
        if skip:
            out.append(Action('SKIP', email, uid, skip)); continue
        profile = profiles.get(uid)
        wanted = email_choice(profile)
        if not u.get('email_verified', True) and not include_unverified:
            out.append(Action('SKIP', email, uid, UNVERIFIED_REASON, wanted=wanted)); continue
        if wanted is None:
            # Also every account with no profile doc: it is never written, so no
            # marker doc is ever created for a uid without a profile.
            out.append(Action('SKIP', email, uid, UNANSWERED_REASON)); continue
        contact = contacts.get(email)
        sub = subscriptions.get(email)
        marked = has_marker(profile, email)
        if wanted:
            # Every branch that leaves the contact opted in clears a matching
            # marker, so the marker never outlives the tool's own opt-out.
            if contact is None:
                out.append(Action('CREATE', email, uid, 'new contact, opted in',
                                  name=(u.get('display_name') or '').strip(), clear_marker=marked))
            elif contact.get('unsubscribed'):
                out.append(Action('SKIP', email, uid, UNSUBSCRIBED_ALL_REASON))
            elif sub == OPT_OUT and marked:
                out.append(Action('RESUBSCRIBE', email, uid, 'opted out by this tool, switched back on',
                                  clear_marker=True))
            elif sub == OPT_OUT:
                out.append(Action('SKIP', email, uid, NO_MARKER_REASON))
            elif sub == OPT_IN and marked:
                out.append(Action('CLEAR_MARKER', email, uid, 'opted in; stale opt-out marker', clear_marker=True))
            elif sub == OPT_IN:
                out.append(Action('OK', email, uid, 'opted in'))
            else:
                out.append(Action('OPT_IN', email, uid, 'contact exists, no subscription recorded',
                                  clear_marker=marked))
        else:
            if contact is None:
                out.append(Action('SKIP', email, uid, 'opted out in profile, no contact to create'))
            elif contact.get('unsubscribed'):
                # Receives no mail already; no PATCH, so no marker for an opt-out we did not write.
                out.append(Action('OK', email, uid, 'opted out in profile, unsubscribed from all mail in Resend'))
            elif sub == OPT_OUT:
                out.append(Action('OK', email, uid, 'opted out'))
            else:
                out.append(Action('OPT_OUT', email, uid, 'opted out in profile'))
    return out


# -------------------------------------------------------------- resend client

class ResendError(Exception):
    pass


class ResendClient:
    """Just enough of the Resend REST API. `transport(method, url, body) -> dict`
    is injectable for tests. `sleep` (default time.sleep) is injectable so
    429-retry tests run instantly."""

    MAX_429_RETRIES = 5

    def __init__(self, api_key: str, transport: Optional[Callable] = None,
                 sleep: Optional[Callable[[float], None]] = None):
        self.api_key = api_key
        self.transport = transport or self._http
        self.sleep = sleep or time.sleep

    def _http(self, method: str, url: str, body: Optional[object]) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        attempt = 0
        while True:
            # Resend sits behind Cloudflare, which rejects urllib's default
            # User-Agent with a 403 "error code: 1010"; any explicit UA passes.
            req = urllib.request.Request(url, method=method, data=data, headers={
                'Authorization': f'Bearer {self.api_key}', 'Content-Type': 'application/json',
                'User-Agent': 'musicforge-sync-resend-contacts/1.0'})
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    raw = r.read()
                    return json.loads(raw) if raw else {}
            except urllib.error.HTTPError as e:
                # Resend's shared-account rate limit is 10 req/s; on 429, back
                # off and retry rather than failing the whole sync.
                if e.code == 429 and attempt < self.MAX_429_RETRIES:
                    retry_after = e.headers.get('Retry-After') if e.headers else None
                    try:
                        delay = float(retry_after) if retry_after else 2 ** attempt
                    except ValueError:
                        delay = 2 ** attempt
                    self.sleep(delay)
                    attempt += 1
                    continue
                detail = e.read().decode(errors='replace')[:300]
                raise ResendError(f'{method} {url} -> {e.code}: {detail}') from None
            except urllib.error.URLError as e:
                raise ResendError(f'{method} {url} -> {e.reason}') from None

    def _call(self, method: str, path: str, body=None, params: Optional[dict] = None) -> dict:
        url = RESEND_API + path
        if params:
            url += '?' + urllib.parse.urlencode(params)
        return self.transport(method, url, body)

    def _paginate(self, path: str) -> List[dict]:
        items, after = [], None
        while True:
            params = {'limit': 100}
            if after:
                params['after'] = after
            page = self._call('GET', path, params=params)
            data = page.get('data') or []
            items.extend(data)
            if not page.get('has_more') or not data:
                return items
            after = data[-1]['id']

    def ensure_topic(self, name: str, description: str, apply: bool) -> Optional[str]:
        for t in self._paginate('/topics'):
            if t.get('name') == name:
                return t['id']
        if not apply:
            return None
        created = self._call('POST', '/topics', {
            'name': name, 'default_subscription': OPT_OUT, 'description': description})
        return created['id']

    def list_contacts(self) -> Dict[str, dict]:
        return {(c.get('email') or '').lower(): {'id': c.get('id'), 'unsubscribed': bool(c.get('unsubscribed'))}
                for c in self._paginate('/contacts') if c.get('email')}

    def contact_subscription(self, email: str, topic_id: str) -> Optional[str]:
        for t in self._paginate(f'/contacts/{urllib.parse.quote(email)}/topics'):
            if t.get('id') == topic_id:
                return t.get('subscription')
        return None

    def create_contact(self, email: str, topic_id: str, display_name: str = '') -> None:
        body: dict = {'email': email, 'topics': [{'id': topic_id, 'subscription': OPT_IN}]}
        first, last = split_name(display_name)
        if first:
            body['first_name'] = first
        if last:
            body['last_name'] = last
        self._call('POST', '/contacts', body)

    def set_subscription(self, email: str, topic_id: str, subscription: str) -> None:
        self._call('PATCH', f'/contacts/{urllib.parse.quote(email)}/topics',
                   [{'id': topic_id, 'subscription': subscription}])


# ------------------------------------------------------------ firebase readers

def load_auth_users() -> List[dict]:
    import firebase_admin
    from firebase_admin import auth
    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    users, page = [], auth.list_users()
    while page:
        users.extend({'uid': u.uid, 'email': u.email, 'disabled': u.disabled,
                       'email_verified': u.email_verified,
                       'display_name': u.display_name} for u in page.users)
        page = page.get_next_page()
    return users


def load_profiles() -> Dict[str, dict]:
    """users/{uid} docs, each with its resendSyncMarkers/{uid} doc (if any)
    attached in memory under MARKER_FIELD. Both collections are read here, once,
    before any write. A MARKER_FIELD on the profile doc itself is dropped (the
    owner can write their own profile, so it vouches for nothing); a marker doc
    with no profile is ignored. Read-only: nothing here is written back."""
    import firebase_admin
    from firebase_admin import firestore
    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = firestore.client()
    profiles = {d.id: (d.to_dict() or {}) for d in db.collection('users').stream()}
    markers = {d.id: (d.to_dict() or {}) for d in db.collection(MARKERS_COLLECTION).stream()}
    out: Dict[str, dict] = {}
    for uid, p in profiles.items():
        p = {k: v for k, v in p.items() if k != MARKER_FIELD}
        if uid in markers:
            p[MARKER_FIELD] = markers[uid]
        out[uid] = p
    return out


class MarkerError(Exception):
    pass


class FirestoreMarkers:
    """Writes and clears the marker doc resendSyncMarkers/{uid}: mark creates or
    replaces that one doc whole (`set`, no merge), clear deletes it. Never
    touches users/{uid}. The Admin SDK bypasses firestore.rules, which have no
    match for the collection, so clients are denied."""

    def __init__(self, db=None):
        self._db = db

    @property
    def db(self):
        if self._db is None:
            import firebase_admin
            from firebase_admin import firestore
            if not firebase_admin._apps:
                firebase_admin.initialize_app()
            self._db = firestore.client()
        return self._db

    def mark(self, uid: str, email: str, source: Optional[str] = None) -> None:
        """Replaces any earlier marker on the uid (a marker for an old address
        is dropped, which only ever loses authority, never grants it). Stores
        the address's hash, never the address. `source`, when given, is
        stored as the doc's `source` key to say which tool wrote it; the
        sync's own OPT_OUT never passes one, and `has_marker` ignores it."""
        from firebase_admin import firestore
        data = {'emailSha256': email_sha256(email), 'at': firestore.SERVER_TIMESTAMP}
        if source is not None:
            data['source'] = source
        self._write(uid, 'set', lambda ref: ref.set(data))

    def clear(self, uid: str) -> None:
        self._write(uid, 'delete', lambda ref: ref.delete())

    def _write(self, uid: str, op: str, fn: Callable) -> None:
        try:
            fn(self.db.collection(MARKERS_COLLECTION).document(uid))
        except Exception as e:  # google.api_core errors vary; one type for run()
            raise MarkerError(f'{MARKERS_COLLECTION}/{uid} {op} -> {e}') from None


# ------------------------------------------------------------------------ run

def load_exclude_file(path: Optional[str]) -> Set[str]:
    """One email or uid per line; blank lines and '#' comments ignored. An email
    line (it has an '@') is lowercased, as every address is compared; any other
    line is a uid and kept as written, since Firebase uids are case-sensitive.
    Lives outside the repo (it names people)."""
    if not path:
        return set()
    with open(os.path.expanduser(path)) as f:
        entries = {line.split('#', 1)[0].strip() for line in f} - {''}
    return {e.lower() if '@' in e else e for e in entries}


def load_subscriptions(client: ResendClient, topic_id: Optional[str], auth_users: Iterable[dict],
                       contacts: Dict[str, dict]) -> Dict[str, Optional[str]]:
    """Lowercase email -> the topic subscription, for each Auth address that has
    a Resend contact. Read-only; empty when the topic does not exist."""
    if not topic_id:
        return {}
    emails = {auth_email(u) for u in auth_users}
    return {e: client.contact_subscription(e, topic_id) for e in sorted(e for e in emails if e in contacts)}


def apply_action(a: Action, client: ResendClient, topic_id: str, markers) -> None:
    """One planned write. The order is what keeps a partial failure safe: the
    marker may only ever stand beside a Resend opt-out this tool wrote, since
    a marker beside an opt-in would let a later link-unsubscribe be undone.
    - OPT_OUT: Resend first, then the marker. If the marker write fails the
      contact is opted out with no marker: skipped from now on (the person
      must be re-subscribed by hand), never wrongly re-subscribed. If the
      Resend write fails, no marker is written, and since the opt-out may
      still have landed the FAIL line says to check the contact.
    - Anything that ends opted in: clear the marker first, then Resend. A
      failed clear stops before Resend is touched.
    - A Resend error does not prove the write did not land (a 502/504 or a
      reset can follow an applied PATCH), so after a cleared marker the
      marker is never written back: a restored marker beside a contact that
      is in fact opted in would let a later link-unsubscribe be undone. A
      failed RESUBSCRIBE says so, and the contact is checked by hand.
    OPT_OUT is the only path that ever calls `markers.mark`."""
    if a.kind == 'OPT_OUT':
        try:
            client.set_subscription(a.email, topic_id, OPT_OUT)
        except ResendError as e:
            raise ResendError(f'{e}; no marker written, Resend state unknown (the write may or may not have '
                              'landed): check the contact: if it is opted out it carries no marker, so a later '
                              'switch-on will be skipped') from None
        try:
            markers.mark(a.uid, a.email)
        except MarkerError as e:
            raise MarkerError(f'opted out in Resend, marker not written ({e}); '
                              'a later switch-on will be skipped') from None
        return
    if a.clear_marker:
        markers.clear(a.uid)
    if a.kind == 'CREATE':
        client.create_contact(a.email, topic_id, a.name)
    elif a.kind == 'OPT_IN':
        client.set_subscription(a.email, topic_id, OPT_IN)
    elif a.kind == 'RESUBSCRIBE':
        try:
            client.set_subscription(a.email, topic_id, OPT_IN)
        except ResendError as e:
            raise ResendError(f'{e}; marker cleared, Resend state unknown (the write may or may not '
                              'have landed): check the contact and re-subscribe by hand if still opted out') from None


def run(client: ResendClient, auth_users: List[dict], profiles: Dict[str, dict],
        apply: bool, out=sys.stdout, include_unverified: bool = False,
        exclude: Optional[Set[str]] = None, markers=None) -> int:
    """Returns the process exit code: 0 clean, 1 if any write failed.
    `markers` (FirestoreMarkers in main, a fake in tests) is required with
    --apply and never called on a dry run."""
    if apply and markers is None:
        raise ValueError('--apply needs a marker writer (FirestoreMarkers)')
    topic_id = client.ensure_topic(LIST['topic'], LIST['description'], apply)
    if topic_id is None:
        print(f"PLAN  topic {LIST['topic']!r} does not exist yet; --apply creates it (default opt_out)", file=out)
    contacts = client.list_contacts()
    subscriptions = load_subscriptions(client, topic_id, auth_users, contacts)

    actions = plan_actions(auth_users, profiles, contacts, subscriptions,
                           include_unverified=include_unverified, exclude=exclude)
    counts: Dict[str, int] = {}
    failures = 0
    for a in actions:
        label = a.kind
        if a.is_write and apply:
            try:
                apply_action(a, client, topic_id, markers)
            except (ResendError, MarkerError) as e:
                failures += 1
                label = 'FAIL'
                a = Action('FAIL', a.email, a.uid, f'{a.kind}: {e}')
        counts[label] = counts.get(label, 0) + 1
        who = f'{a.reason} ({a.name})' if a.name else a.reason
        print(f"{label:<7} {a.email or '-':<40} {a.uid:<30} {who}", file=out)

    unanswered = sum(1 for a in actions if a.kind == 'SKIP' and a.reason == UNANSWERED_REASON)
    if unanswered:
        print(f'\n{unanswered} accounts have not answered the consent gate (left as they are in Resend)', file=out)

    resubscribed = counts.get('RESUBSCRIBE', 0)  # successes only, on apply
    no_marker = sum(1 for a in actions if a.kind == 'SKIP' and a.reason == NO_MARKER_REASON)
    all_mail = sum(1 for a in actions if a.kind == 'SKIP' and a.reason == UNSUBSCRIBED_ALL_REASON)
    unverified_in = sum(1 for a in actions if a.kind == 'SKIP' and a.reason == UNVERIFIED_REASON and a.wanted)
    print(f"\n{resubscribed} contacts {'re-subscribed' if apply else 'would be re-subscribed'}"
          ' (opted out by this tool, product email switched back on)', file=out)
    print(f'{no_marker} opted-in accounts skipped: opted out in Resend with no opt-out marker from this tool'
          ' (never re-subscribed)', file=out)
    print(f'{all_mail} opted-in accounts skipped: unsubscribed from all mail in Resend (never re-subscribed)',
          file=out)
    print(f'{unverified_in} unverified accounts opted in and were skipped (see --include-unverified)', file=out)

    mode = 'APPLY' if apply else 'DRY-RUN'
    summary = ', '.join(f'{k} {v}' for k, v in sorted(counts.items()))
    writes = sum(1 for a in actions if a.is_write)
    print(f"\n{mode}: {len(actions)} accounts; {writes} {'written' if apply else 'would change'}; {summary}", file=out)
    return 1 if failures else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--apply', action='store_true',
                    help=f'write to Resend and the opt-out marker docs in {MARKERS_COLLECTION} (default: dry-run)')
    ap.add_argument('--include-unverified', action='store_true',
                    help='include email+password accounts (the app never sends verification mail)')
    ap.add_argument('--exclude-file', metavar='PATH',
                    help='file of emails (any case) and/or uids (exact case) to skip, one per line, '
                         'kept outside the repo')
    args = ap.parse_args(argv)
    key = os.environ.get('RESEND_API_KEY')
    if not key:
        sys.exit('RESEND_API_KEY is not set. Run via: op run --env-file=.env.tpl -- python3 tools/sync_resend_contacts.py')
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path.')
    return run(ResendClient(key), load_auth_users(), load_profiles(), args.apply,
               include_unverified=args.include_unverified,
               exclude=load_exclude_file(args.exclude_file),
               markers=FirestoreMarkers() if args.apply else None)


if __name__ == '__main__':
    sys.exit(main())
