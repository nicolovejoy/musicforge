import hashlib
import io
import json
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))
import pytest
from sync_resend_contacts import (
    Action, ResendClient, ResendError, OPT_IN, OPT_OUT, LIST, MARKER_FIELD,
    FirestoreMarkers, MarkerError,
    load_exclude_file, plan_actions, run, split_name, email_choice,
)

# Fixture addresses are RFC 2606 reserved names, never real people.
A, B, C = 'a@example.invalid', 'b@example.invalid', 'c@example.invalid'

# A made-up mixed-case uid, shaped like a Firebase one (they are mixed case).
MIXED_UID = 'Xq7RtZ0aBcDeFgHiJkLmNoPq12'


def sha(email):
    """The marker's emailSha256, computed here independently of the tool."""
    return hashlib.sha256(email.strip().lower().encode()).hexdigest()


def user(uid, email, disabled=False, email_verified=True, display_name=None):
    return {'uid': uid, 'email': email, 'disabled': disabled, 'email_verified': email_verified,
            'display_name': display_name}


def kinds(actions):
    return [(a.kind, a.email) for a in actions]


def yes(*uids):
    """Profiles for accounts that opted in to product updates."""
    return {u: {'mailingLists': {'productUpdates': True}} for u in uids}


def marker(email):
    """The marker doc as stored in resendSyncMarkers/{uid}: the hash of the
    address it vouches for, and when. The loader attaches it to the in-memory
    profile under MARKER_FIELD."""
    return {'emailSha256': sha(email), 'at': '2026-11-01T00:00:00Z'}


def yes_marked(*pairs):
    """(uid, email) pairs: opted in now, and carrying (in memory) the marker this
    tool writes when IT opted that email's contact out."""
    return {u: {'mailingLists': {'productUpdates': True}, MARKER_FIELD: marker(e)} for u, e in pairs}


class FakeMarkers:
    """Records marker writes in order as (op, uid); `mark_emails` holds the
    address each mark vouched for. `fail_on` holds 'mark' and/or 'clear'.
    A shared `log` interleaves these with the transport's writes."""

    def __init__(self, fail_on=(), log=None):
        self.calls = []
        self.mark_emails = []
        self.mark_sources = []  # the provenance each mark carried (None: the sync's own)
        self.fail_on = set(fail_on)
        self.log = log

    def mark(self, uid, email, source=None):
        self.mark_emails.append(email)
        self.mark_sources.append(source)
        self._do('mark', uid)

    def clear(self, uid):
        self._do('clear', uid)

    def _do(self, op, uid):
        self.calls.append((op, uid))
        if self.log is not None:
            self.log.append(('firestore', op, uid))
        if op in self.fail_on:
            raise MarkerError(f'resendSyncMarkers/{uid} {op} -> boom')


# ------------------------------------------------------------- email_choice

def test_email_choice_unanswered_is_none():
    assert email_choice(None) is None
    assert email_choice({}) is None
    assert email_choice({'mailingLists': {}}) is None
    assert email_choice({'acceptedTermsVersion': 1}) is None  # not a string -> has not answered


def test_email_choice_answered_gate_without_a_stored_choice_is_off():
    assert email_choice({'acceptedTermsVersion': '1'}) is False
    assert email_choice({'acceptedTermsVersion': '1', 'mailingLists': {}}) is False
    assert email_choice({'acceptedTermsVersion': '1', 'mailingLists': {'productUpdates': 'yes'}}) is False


def test_email_choice_stored_boolean_wins_with_or_without_a_version():
    assert email_choice({'mailingLists': {'productUpdates': True}}) is True
    assert email_choice({'mailingLists': {'productUpdates': False}}) is False
    assert email_choice({'acceptedTermsVersion': '1', 'mailingLists': {'productUpdates': True}}) is True
    assert email_choice({'acceptedTermsVersion': '1', 'mailingLists': {'productUpdates': False}}) is False


# ------------------------------------------------------------- plan_actions

def test_skips_users_without_email_or_disabled():
    acts = plan_actions([user('u1', None), user('u2', A, disabled=True)], {}, {}, {})
    assert kinds(acts) == [('SKIP', ''), ('SKIP', A)]


def test_wanted_and_missing_contact_creates():
    assert kinds(plan_actions([user('u1', A)], yes('u1'), {}, {})) == [('CREATE', A)]


def test_skips_unverified_email():
    acts = plan_actions([user('u1', A, email_verified=False)], {}, {}, {})
    assert kinds(acts) == [('SKIP', A)]
    assert acts[0].reason.startswith('unverified email')


def test_include_unverified_opts_email_password_accounts_in():
    acts = plan_actions([user('u1', A, email_verified=False)], yes('u1'), {}, {}, include_unverified=True)
    assert kinds(acts) == [('CREATE', A)]


def test_exclude_file_skips_by_email_or_uid():
    acts = plan_actions([user('u1', A), user('u2', B), user('u3', C)], yes('u1', 'u2', 'u3'), {}, {},
                        exclude={A, 'u2'})
    assert kinds(acts) == [('SKIP', A), ('SKIP', B), ('CREATE', C)]
    assert acts[0].reason.startswith('excluded') and acts[1].reason.startswith('excluded')


def test_load_exclude_file_ignores_comments_and_case(tmp_path):
    f = tmp_path / 'exclude.txt'
    f.write_text('# junk sign-ups\nA@Example.INVALID  # bot\n\nu2\n')
    assert load_exclude_file(str(f)) == {A, 'u2'}
    assert load_exclude_file(None) == set()


def test_exclude_file_mixed_case_uid_excludes_the_account(tmp_path):
    # Firebase uids are mixed case; a uid line must match the account as written.
    f = tmp_path / 'exclude.txt'
    f.write_text(f'{MIXED_UID}  # left out by hand\n')
    acts = plan_actions([user(MIXED_UID, A), user('u2', B)], yes(MIXED_UID, 'u2'), {}, {},
                        exclude=load_exclude_file(str(f)))
    assert kinds(acts) == [('SKIP', A), ('CREATE', B)]
    assert acts[0].reason == 'excluded by --exclude-file'


def test_split_name():
    assert split_name('Nico Lovejoy') == ('Nico', 'Lovejoy')
    assert split_name('Nico') == ('Nico', '')
    assert split_name('  Ana Maria da Silva ') == ('Ana', 'Maria da Silva')
    assert split_name(None) == ('', '')


def test_create_carries_the_display_name_and_prints_it():
    acts = plan_actions([user('u1', A, display_name='Ada L')], yes('u1'), {}, {})
    assert acts[0].name == 'Ada L'
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}])
    out = io.StringIO()
    run(ResendClient('k', t), [user('u1', A, display_name='Ada L')], yes('u1'), apply=True, out=out,
        markers=FakeMarkers())
    assert ('POST', '/contacts', {'email': A, 'topics': [{'id': 'topic-1', 'subscription': OPT_IN}],
                                  'first_name': 'Ada', 'last_name': 'L'}) in t.calls
    assert '(Ada L)' in out.getvalue()


def test_never_resubscribes_unsubscribed_or_opted_out_contact():
    contacts = {A: {'id': '1', 'unsubscribed': True}, B: {'id': '2', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A), user('u2', B)], yes('u1', 'u2'), contacts, {B: OPT_OUT})
    assert kinds(acts) == [('SKIP', A), ('SKIP', B)]
    assert 'never re-subscribe' in acts[0].reason and 'never re-subscribe' in acts[1].reason


def test_wanted_existing_contact_states():
    contacts = {A: {'id': '1', 'unsubscribed': False}, B: {'id': '2', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A), user('u2', B)], yes('u1', 'u2'), contacts, {A: OPT_IN})
    assert kinds(acts) == [('OK', A), ('OPT_IN', B)]


def test_opted_out_profile_states():
    profiles = {'u1': {'mailingLists': {'productUpdates': False}},
                'u2': {'mailingLists': {'productUpdates': False}},
                'u3': {'mailingLists': {'productUpdates': False}}}
    contacts = {B: {'id': '2', 'unsubscribed': False}, C: {'id': '3', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A), user('u2', B), user('u3', C)], profiles, contacts, {B: OPT_IN, C: OPT_OUT})
    assert kinds(acts) == [('SKIP', A), ('OPT_OUT', B), ('OK', C)]


def test_email_is_matched_case_insensitively():
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    acts = plan_actions([user('u1', 'A@Example.INVALID ')], yes('u1'), contacts, {A: OPT_IN})
    assert kinds(acts) == [('OK', A)]


def test_unanswered_accounts_are_skipped_whatever_their_resend_state():
    contacts = {A: {'id': '1', 'unsubscribed': False}, B: {'id': '2', 'unsubscribed': False},
                C: {'id': '3', 'unsubscribed': True}}
    subs = {A: OPT_IN, B: OPT_OUT}  # C has no subscription record
    users = [user('u1', A), user('u2', B), user('u3', C), user('u4', 'd@example.invalid')]
    acts = plan_actions(users, {}, contacts, subs)
    assert [a.kind for a in acts] == ['SKIP'] * 4
    assert all(a.reason == 'has not answered the consent gate' for a in acts)
    assert not any(a.is_write for a in acts)


def test_answered_gate_without_opt_in_is_opted_out():
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    profiles = {'u1': {'acceptedTermsVersion': '1'}, 'u2': {'acceptedTermsVersion': '1'}}
    acts = plan_actions([user('u1', A), user('u2', B)], profiles, contacts, {A: OPT_IN})
    assert kinds(acts) == [('OPT_OUT', A), ('SKIP', B)]


def test_foreign_resend_contacts_are_never_planned():
    contacts = {'other-project@example.invalid': {'id': '9', 'unsubscribed': False}}
    assert plan_actions([], {}, contacts, {}) == []


# --------------------------------------------- re-subscribe (#990) and the marker

def test_tool_opted_out_then_switched_on_is_resubscribed():
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A)], yes_marked(('u1', A)), contacts, {A: OPT_OUT})
    assert kinds(acts) == [('RESUBSCRIBE', A)]
    assert acts[0].is_write and acts[0].clear_marker


def test_marker_is_matched_case_insensitively_on_the_email():
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    acts = plan_actions([user('u1', 'A@Example.INVALID')], yes_marked(('u1', A)), contacts, {A: OPT_OUT})
    assert kinds(acts) == [('RESUBSCRIBE', A)]


def test_marker_for_another_address_authorizes_nothing():
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A)], yes_marked(('u1', B)), contacts, {A: OPT_OUT})
    assert kinds(acts) == [('SKIP', A)]
    assert 'no opt-out marker from this tool' in acts[0].reason
    # A provenance key does not rescue a marker for another address.
    other = {'u1': {'mailingLists': {'productUpdates': True},
                    MARKER_FIELD: {**marker(B), 'source': 'stamp-2026-11-18'}}}
    assert kinds(plan_actions([user('u1', A)], other, contacts, {A: OPT_OUT})) == [('SKIP', A)]
    # A marker that is not the {emailSha256, at} map (e.g. a bare timestamp) is no marker.
    bare = {'u1': {'mailingLists': {'productUpdates': True}, MARKER_FIELD: '2026-11-01T00:00:00Z'}}
    assert kinds(plan_actions([user('u1', A)], bare, contacts, {A: OPT_OUT})) == [('SKIP', A)]
    # Nor is the retired plain-address shape {email, at}.
    old = {'u1': {'mailingLists': {'productUpdates': True}, MARKER_FIELD: {'email': A, 'at': 'x'}}}
    assert kinds(plan_actions([user('u1', A)], old, contacts, {A: OPT_OUT})) == [('SKIP', A)]


def test_marker_with_a_source_key_and_matching_email_still_counts():
    # The one-time stamp tool adds `source`; has_marker reads only `emailSha256`.
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    profiles = {'u1': {'mailingLists': {'productUpdates': True},
                       MARKER_FIELD: {**marker(A), 'source': 'stamp-2026-11-18'}}}
    acts = plan_actions([user('u1', A)], profiles, contacts, {A: OPT_OUT})
    assert kinds(acts) == [('RESUBSCRIBE', A)] and acts[0].clear_marker


def test_sync_opt_out_marks_without_a_source():
    t, users, profiles = scenario()
    markers = FakeMarkers()
    run(ResendClient('k', t), users, profiles, apply=True, out=io.StringIO(), markers=markers)
    assert markers.calls == [('mark', 'ub')] and markers.mark_sources == [None]


def test_email_change_cannot_launder_a_link_unsubscribe():
    """X link-unsubscribes; the account moves to Y, opts in, then off (the tool
    marks the uid for Y); it moves back to X and switches on. X must stay
    skipped: the marker vouches for Y, not X."""
    X, Y = A, B
    log = []
    markers = FakeMarkers(log=log)
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}],
                      contacts=[{'id': 'cx', 'email': X, 'unsubscribed': False},
                                {'id': 'cy', 'email': Y, 'unsubscribed': False}],
                      contact_topics={X: [{'id': 'topic-1', 'subscription': OPT_OUT}],   # by the link
                                      Y: [{'id': 'topic-1', 'subscription': OPT_IN}]})
    # Step: email is Y, profile OFF -> tool opts Y out and marks the uid for Y.
    profile = {'mailingLists': {'productUpdates': False}}
    run(ResendClient('k', t), [user('u1', Y)], {'u1': profile}, apply=True, out=io.StringIO(), markers=markers)
    assert markers.calls == [('mark', 'u1')] and markers.mark_emails == [Y]
    # Step: email back to X, profile ON, the uid still carries the Y marker.
    profile = {'mailingLists': {'productUpdates': True}, MARKER_FIELD: marker(Y)}
    acts = plan_actions([user('u1', X)], {'u1': profile}, {X: {'id': 'cx', 'unsubscribed': False}}, {X: OPT_OUT})
    assert kinds(acts) == [('SKIP', X)]
    assert not acts[0].clear_marker


def test_link_unsubscribed_without_marker_stays_skipped():
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A)], yes('u1'), contacts, {A: OPT_OUT})
    assert kinds(acts) == [('SKIP', A)]
    assert 'never re-subscribe' in acts[0].reason


def test_unsubscribed_from_all_mail_is_never_resubscribed_even_with_marker():
    # The tool only ever sets the topic subscription; a contact-wide unsubscribe
    # is never its doing (and the contact store is shared across projects).
    contacts = {A: {'id': '1', 'unsubscribed': True}}
    acts = plan_actions([user('u1', A)], yes_marked(('u1', A)), contacts, {A: OPT_OUT})
    assert kinds(acts) == [('SKIP', A)]
    assert 'never re-subscribe' in acts[0].reason


def test_profile_off_and_unsubscribed_from_all_mail_writes_nothing():
    profiles = {'u1': {'mailingLists': {'productUpdates': False}}}
    contacts = {A: {'id': '1', 'unsubscribed': True}}
    acts = plan_actions([user('u1', A)], profiles, contacts, {A: OPT_IN})
    assert kinds(acts) == [('OK', A)]
    assert not acts[0].is_write
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}],
                      contacts=[{'id': '1', 'email': A, 'unsubscribed': True}],
                      contact_topics={A: [{'id': 'topic-1', 'subscription': OPT_IN}]})
    markers = FakeMarkers()
    assert run(ResendClient('k', t), [user('u1', A)], profiles, apply=True, out=io.StringIO(),
               markers=markers) == 0
    assert writes(t) == [] and markers.calls == []


def test_marker_on_an_account_ending_opted_in_is_cleared():
    # A stale marker (contact recreated or opted in by hand in Resend) must go,
    # or a later link-unsubscribe would look like the tool's doing.
    contacts = {B: {'id': '2', 'unsubscribed': False}, C: {'id': '3', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A), user('u2', B), user('u3', C)],
                        yes_marked(('u1', A), ('u2', B), ('u3', C)), contacts, {C: OPT_IN})
    assert kinds(acts) == [('CREATE', A), ('OPT_IN', B), ('CLEAR_MARKER', C)]
    assert all(a.clear_marker and a.is_write for a in acts)


def test_no_marker_means_no_clear():
    contacts = {B: {'id': '2', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A), user('u2', B)], yes('u1', 'u2'), contacts, {})
    assert kinds(acts) == [('CREATE', A), ('OPT_IN', B)]
    assert not any(a.clear_marker for a in acts)


def test_opted_out_profile_with_marker_and_resend_opt_out_is_ok():
    profiles = {'u1': {'mailingLists': {'productUpdates': False}, MARKER_FIELD: marker(A)}}
    contacts = {A: {'id': '1', 'unsubscribed': False}}
    acts = plan_actions([user('u1', A)], profiles, contacts, {A: OPT_OUT})
    assert kinds(acts) == [('OK', A)]
    assert not acts[0].is_write


# ------------------------------------------------- unverified opt-ins (#991)

def test_unverified_skip_carries_the_email_choice():
    profiles = {'u1': {'mailingLists': {'productUpdates': True}},
                'u2': {'mailingLists': {'productUpdates': False}},
                'u3': {}}
    acts = plan_actions([user('u1', A, email_verified=False), user('u2', B, email_verified=False),
                         user('u3', C, email_verified=False)], profiles, {}, {})
    assert kinds(acts) == [('SKIP', A), ('SKIP', B), ('SKIP', C)]
    assert [a.wanted for a in acts] == [True, False, None]
    assert all(a.reason.startswith('unverified email') for a in acts)


# ------------------------------------------------------------ resend client

class FakeTransport:
    """Records calls; serves canned GET pages keyed by path prefix."""

    def __init__(self, topics=(), contacts=(), contact_topics=None, fail_on=(), log=None):
        self.calls = []
        self.topics = list(topics)
        self.contacts = list(contacts)
        self.contact_topics = contact_topics or {}
        self.fail_on = set(fail_on)
        self.log = log

    def __call__(self, method, url, body):
        path = url[len('https://api.resend.com'):]
        self.calls.append((method, path, body))
        if self.log is not None and method != 'GET':
            self.log.append(('resend', method, body[0]['subscription'] if isinstance(body, list) else path))
        key = (method, path.split('?')[0])
        if key in self.fail_on:
            raise ResendError(f'{method} {path} -> 500: boom')
        if method == 'GET':
            return self._page(path)
        if method == 'POST' and path == '/topics':
            self.topics.append({'id': 'topic-new', 'name': body['name']})
            return {'object': 'topic', 'id': 'topic-new'}
        return {'object': 'ok', 'id': 'x'}

    def _page(self, path):
        base, _, query = path.partition('?')
        params = dict(p.split('=') for p in query.split('&') if p)
        if base == '/topics':
            items = self.topics
        elif base == '/contacts':
            items = self.contacts
        elif base.endswith('/topics'):
            email = base[len('/contacts/'):-len('/topics')].replace('%40', '@')
            items = self.contact_topics.get(email, [])
        else:
            raise AssertionError(path)
        limit = int(params.get('limit', 20))
        start = 0
        if 'after' in params:
            start = next(i for i, it in enumerate(items) if it['id'] == params['after']) + 1
        page = items[start:start + limit]
        return {'object': 'list', 'data': page, 'has_more': start + limit < len(items)}


def test_paginate_follows_after_cursor():
    contacts = [{'id': f'c{i}', 'email': f'u{i}@example.invalid', 'unsubscribed': False} for i in range(250)]
    t = FakeTransport(contacts=contacts)
    got = ResendClient('k', t).list_contacts()
    assert len(got) == 250
    assert [c[1].split('?')[1] for c in t.calls] == ['limit=100', 'limit=100&after=c99', 'limit=100&after=c199']


def test_ensure_topic_finds_existing_and_only_creates_on_apply():
    t = FakeTransport(topics=[{'id': 'other', 'name': 'someone-else:news'}])
    c = ResendClient('k', t)
    assert c.ensure_topic(LIST['topic'], 'd', apply=False) is None
    assert all(m == 'GET' for m, _, _ in t.calls)
    assert c.ensure_topic(LIST['topic'], 'd', apply=True) == 'topic-new'
    post = [b for m, p, b in t.calls if m == 'POST']
    assert post == [{'name': LIST['topic'], 'default_subscription': OPT_OUT, 'description': 'd'}]
    t2 = FakeTransport(topics=[{'id': 'existing', 'name': LIST['topic']}])
    assert ResendClient('k', t2).ensure_topic(LIST['topic'], 'd', apply=False) == 'existing'


def test_http_error_becomes_resend_error(monkeypatch):
    import urllib.error, urllib.request

    def urlopen(req, timeout=30):
        raise urllib.error.HTTPError(req.full_url, 422, 'Unprocessable', {}, io.BytesIO(b'{"message":"bad"}'))

    monkeypatch.setattr(urllib.request, 'urlopen', urlopen)
    with pytest.raises(ResendError) as ei:
        ResendClient('k').create_contact(A, 'topic-1')
    assert '422' in str(ei.value) and 'bad' in str(ei.value)


def test_429_retries_with_backoff_then_succeeds(monkeypatch):
    import urllib.error, urllib.request

    calls = []

    def urlopen(req, timeout=30):
        calls.append(req)
        if len(calls) <= 2:
            raise urllib.error.HTTPError(req.full_url, 429, 'Too Many Requests', {}, io.BytesIO(b''))
        return io.BytesIO(b'{"ok": true}')

    monkeypatch.setattr(urllib.request, 'urlopen', urlopen)
    sleeps = []
    client = ResendClient('k', sleep=sleeps.append)
    result = client._http('GET', 'https://api.resend.com/contacts', None)
    assert result == {'ok': True}
    assert len(calls) == 3
    assert sleeps == [1, 2]


def test_429_retries_honor_retry_after_header(monkeypatch):
    import urllib.error, urllib.request

    calls = []

    def urlopen(req, timeout=30):
        calls.append(req)
        if len(calls) == 1:
            raise urllib.error.HTTPError(req.full_url, 429, 'Too Many Requests',
                                          {'Retry-After': '5'}, io.BytesIO(b''))
        return io.BytesIO(b'{"ok": true}')

    monkeypatch.setattr(urllib.request, 'urlopen', urlopen)
    sleeps = []
    client = ResendClient('k', sleep=sleeps.append)
    client._http('GET', 'https://api.resend.com/contacts', None)
    assert sleeps == [5]


def test_429_exhausts_five_retries_then_raises(monkeypatch):
    import urllib.error, urllib.request

    calls = []

    def urlopen(req, timeout=30):
        calls.append(req)
        raise urllib.error.HTTPError(req.full_url, 429, 'Too Many Requests', {}, io.BytesIO(b'{"message":"rate"}'))

    monkeypatch.setattr(urllib.request, 'urlopen', urlopen)
    sleeps = []
    client = ResendClient('k', sleep=sleeps.append)
    with pytest.raises(ResendError) as ei:
        client._http('GET', 'https://api.resend.com/contacts', None)
    assert len(calls) == 6
    assert len(sleeps) == 5
    assert '429' in str(ei.value)


# -------------------------------------------------------------- firebase readers

def test_load_auth_users_reads_email_verified(monkeypatch):
    import types

    class FakeUser:
        def __init__(self, uid, email, disabled, email_verified, display_name=None):
            self.uid = uid
            self.email = email
            self.disabled = disabled
            self.email_verified = email_verified
            self.display_name = display_name

    class FakePage:
        def __init__(self, users, next_page=None):
            self.users = users
            self._next = next_page

        def get_next_page(self):
            return self._next

    fake_firebase_admin = types.ModuleType('firebase_admin')
    fake_firebase_admin._apps = ['already-initialized']
    fake_firebase_admin.initialize_app = lambda: (_ for _ in ()).throw(
        AssertionError('initialize_app should not be called when already initialized'))
    fake_auth = types.ModuleType('firebase_admin.auth')
    fake_auth.list_users = lambda: FakePage([
        FakeUser('u1', A, False, True, 'Ada L'),
        FakeUser('u2', B, False, False),
    ])
    fake_firebase_admin.auth = fake_auth

    monkeypatch.setitem(sys.modules, 'firebase_admin', fake_firebase_admin)
    monkeypatch.setitem(sys.modules, 'firebase_admin.auth', fake_auth)

    from sync_resend_contacts import load_auth_users
    users = load_auth_users()
    assert users == [
        {'uid': 'u1', 'email': A, 'disabled': False, 'email_verified': True, 'display_name': 'Ada L'},
        {'uid': 'u2', 'email': B, 'disabled': False, 'email_verified': False, 'display_name': None},
    ]


# ----------------------------------------------------------------------- run

def scenario():
    """A: wanted, no contact -> CREATE. B: opted out, opt_in in Resend -> OPT_OUT.
    C: wanted, opt_in already -> OK. Plus a foreign contact that must be untouched."""
    t = FakeTransport(
        topics=[{'id': 'topic-1', 'name': LIST['topic']}],
        contacts=[{'id': 'cb', 'email': B, 'unsubscribed': False},
                  {'id': 'cc', 'email': C, 'unsubscribed': False},
                  {'id': 'cz', 'email': 'foreign@example.invalid', 'unsubscribed': False}],
        contact_topics={B: [{'id': 'topic-1', 'subscription': OPT_IN}],
                        C: [{'id': 'topic-1', 'subscription': OPT_IN}]})
    users = [user('ua', A), user('ub', B), user('uc', C)]
    profiles = {'ua': {'mailingLists': {'productUpdates': True}},
                'ub': {'mailingLists': {'productUpdates': False}},
                'uc': {'mailingLists': {'productUpdates': True}}}
    return t, users, profiles


def writes(t):
    return [(m, p, b) for m, p, b in t.calls if m != 'GET']


def test_dry_run_writes_nothing_and_reports_plan():
    t, users, profiles = scenario()
    out = io.StringIO()
    markers = FakeMarkers()
    assert run(ResendClient('k', t), users, profiles, apply=False, out=out, markers=markers) == 0
    assert writes(t) == []
    assert markers.calls == []
    text = out.getvalue()
    assert f'CREATE  {A}' in text and f'OPT_OUT {B}' in text and f'OK      {C}' in text
    assert 'DRY-RUN: 3 accounts; 2 would change' in text
    assert 'foreign' not in text


def test_apply_issues_exactly_the_planned_calls():
    t, users, profiles = scenario()
    out = io.StringIO()
    markers = FakeMarkers()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 0
    assert writes(t) == [
        ('POST', '/contacts', {'email': A, 'topics': [{'id': 'topic-1', 'subscription': OPT_IN}]}),
        ('PATCH', f'/contacts/{B.replace("@", "%40")}/topics', [{'id': 'topic-1', 'subscription': OPT_OUT}]),
    ]
    assert markers.calls == [('mark', 'ub')]
    assert 'APPLY: 3 accounts; 2 written' in out.getvalue()


def test_apply_reports_failure_continues_and_exits_1():
    t, users, profiles = scenario()
    t.fail_on = {('POST', '/contacts')}
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=FakeMarkers()) == 1
    text = out.getvalue()
    assert f'FAIL    {A}' in text and 'CREATE: POST /contacts -> 500' in text
    # The later OPT_OUT still ran.
    assert any(m == 'PATCH' for m, _, _ in t.calls)
    assert 'FAIL 1' in text


def test_missing_topic_in_dry_run_is_reported_and_no_subscription_lookups_happen():
    t = FakeTransport(topics=[], contacts=[{'id': 'ca', 'email': A, 'unsubscribed': False}])
    out = io.StringIO()
    assert run(ResendClient('k', t), [user('ua', A)], yes('ua'), apply=False, out=out) == 0
    assert 'does not exist yet' in out.getvalue()
    assert not any(p.startswith('/contacts/') for _, p, _ in t.calls)
    assert f'OPT_IN  {A}' in out.getvalue()


def test_run_reports_the_unanswered_count_and_writes_nothing_for_them():
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}],
                      contacts=[{'id': 'cb', 'email': B, 'unsubscribed': False}],
                      contact_topics={B: [{'id': 'topic-1', 'subscription': OPT_IN}]})
    out = io.StringIO()
    markers = FakeMarkers()
    assert run(ResendClient('k', t), [user('ua', A), user('ub', B)], {}, apply=True, out=out,
               markers=markers) == 0
    assert writes(t) == []
    # No profile doc: never marked (the marker doc no longer needs a profile to land).
    assert markers.calls == []
    assert '2 accounts have not answered the consent gate (left as they are in Resend)' in out.getvalue()


def test_run_prints_no_unanswered_line_when_everyone_answered():
    t, users, profiles = scenario()
    out = io.StringIO()
    run(ResendClient('k', t), users, profiles, apply=False, out=out)
    assert 'have not answered' not in out.getvalue()


def test_apply_refuses_to_run_without_a_marker_writer():
    t, users, profiles = scenario()
    with pytest.raises(ValueError):
        run(ResendClient('k', t), users, profiles, apply=True, out=io.StringIO())
    assert writes(t) == []


def resub_scenario(log=None):
    """A: opted out by this tool (marker), switched back on -> RESUBSCRIBE.
    B: opted out by a link (no marker), switched on -> SKIP.
    C: opted in in Resend, switched off -> OPT_OUT (marker written)."""
    t = FakeTransport(
        topics=[{'id': 'topic-1', 'name': LIST['topic']}],
        contacts=[{'id': 'ca', 'email': A, 'unsubscribed': False},
                  {'id': 'cb', 'email': B, 'unsubscribed': False},
                  {'id': 'cc', 'email': C, 'unsubscribed': False}],
        contact_topics={A: [{'id': 'topic-1', 'subscription': OPT_OUT}],
                        B: [{'id': 'topic-1', 'subscription': OPT_OUT}],
                        C: [{'id': 'topic-1', 'subscription': OPT_IN}]},
        log=log)
    users = [user('ua', A), user('ub', B), user('uc', C)]
    profiles = {**yes_marked(('ua', A)), **yes('ub'), 'uc': {'mailingLists': {'productUpdates': False}}}
    return t, users, profiles


NO_MARKER_LINE = ('opted-in accounts skipped: opted out in Resend with no opt-out marker from this tool'
                  ' (never re-subscribed)')
ALL_MAIL_LINE = 'opted-in accounts skipped: unsubscribed from all mail in Resend (never re-subscribed)'


def test_apply_resubscribes_clears_the_marker_first_and_marks_an_opt_out_after():
    log = []
    t, users, profiles = resub_scenario(log)
    markers = FakeMarkers(log=log)
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 0
    # Re-subscribe: marker cleared BEFORE the Resend opt-in. Opt-out: Resend
    # opt-out BEFORE the marker is written. B is never touched.
    assert log == [('firestore', 'clear', 'ua'), ('resend', 'PATCH', OPT_IN),
                   ('resend', 'PATCH', OPT_OUT), ('firestore', 'mark', 'uc')]
    assert writes(t) == [
        ('PATCH', f'/contacts/{A.replace("@", "%40")}/topics', [{'id': 'topic-1', 'subscription': OPT_IN}]),
        ('PATCH', f'/contacts/{C.replace("@", "%40")}/topics', [{'id': 'topic-1', 'subscription': OPT_OUT}]),
    ]
    text = out.getvalue()
    assert '1 contacts re-subscribed (opted out by this tool, product email switched back on)' in text
    assert f'1 {NO_MARKER_LINE}' in text
    assert markers.mark_emails == [C]


def test_dry_run_reports_both_resubscribe_counts_and_writes_nowhere():
    t, users, profiles = resub_scenario()
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=False, out=out, markers=markers) == 0
    assert writes(t) == [] and markers.calls == []
    text = out.getvalue()
    assert f'RESUBSCRIBE {A}' in text and f'SKIP    {B}' in text
    assert '1 contacts would be re-subscribed (opted out by this tool, product email switched back on)' in text
    assert f'1 {NO_MARKER_LINE}' in text
    assert f'0 {ALL_MAIL_LINE}' in text
    assert 'DRY-RUN: 3 accounts; 2 would change' in text


def test_dry_run_with_no_marker_anywhere_resubscribes_no_one():
    t, users, profiles = resub_scenario()
    profiles['ua'] = {'mailingLists': {'productUpdates': True}}  # opted out before markers existed
    out = io.StringIO()
    run(ResendClient('k', t), users, profiles, apply=False, out=out)
    text = out.getvalue()
    assert '0 contacts would be re-subscribed' in text
    assert f'2 {NO_MARKER_LINE}' in text


def test_unsubscribed_from_all_mail_has_its_own_count():
    t, users, profiles = resub_scenario()
    t.contacts[0]['unsubscribed'] = True   # A, even with its marker
    t.contacts[1]['unsubscribed'] = True   # B
    out = io.StringIO()
    run(ResendClient('k', t), users, profiles, apply=False, out=out)
    text = out.getvalue()
    assert f'2 {ALL_MAIL_LINE}' in text
    assert f'0 {NO_MARKER_LINE}' in text
    assert '0 contacts would be re-subscribed' in text


# ----------------------------------------------------- partial-failure ordering

def test_opt_out_that_fails_in_resend_writes_no_marker():
    t, users, profiles = resub_scenario()
    t.fail_on = {('PATCH', f'/contacts/{C.replace("@", "%40")}/topics')}
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 1
    assert ('mark', 'uc') not in markers.calls
    assert f'FAIL    {C}' in out.getvalue()


def test_opt_out_that_fails_in_resend_says_it_may_have_landed_with_no_marker():
    t, users, profiles = resub_scenario()
    t.fail_on = {('PATCH', f'/contacts/{C.replace("@", "%40")}/topics')}
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=FakeMarkers()) == 1
    line = next(l for l in out.getvalue().splitlines() if l.startswith(f'FAIL    {C}'))
    assert 'OPT_OUT: PATCH' in line
    assert 'no marker written, Resend state unknown (the write may or may not have landed)' in line
    assert 'check the contact: if it is opted out it carries no marker, so a later switch-on will be skipped' in line


def test_opt_out_whose_marker_write_fails_is_reported_and_leaves_no_marker():
    t, users, profiles = resub_scenario()
    markers = FakeMarkers(fail_on={'mark'})
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 1
    text = out.getvalue()
    assert f'FAIL    {C}' in text
    assert 'opted out in Resend, marker not written' in text


def test_resubscribe_whose_marker_clear_fails_never_calls_resend():
    t, users, profiles = resub_scenario()
    markers = FakeMarkers(fail_on={'clear'})
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 1
    assert not any(p.startswith(f'/contacts/{A.replace("@", "%40")}') for m, p, _ in writes(t))
    assert f'FAIL    {A}' in out.getvalue()
    assert '0 contacts re-subscribed' in out.getvalue()


def test_resubscribe_that_fails_in_resend_never_writes_the_marker_back():
    # A Resend error does not prove the PATCH did not land; a restored marker
    # beside a contact that is in fact opted in could undo a later link-unsubscribe.
    t, users, profiles = resub_scenario()
    t.fail_on = {('PATCH', f'/contacts/{A.replace("@", "%40")}/topics')}
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users[:1], profiles, apply=True, out=out, markers=markers) == 1
    assert markers.calls == [('clear', 'ua')]
    line = next(l for l in out.getvalue().splitlines() if l.startswith(f'FAIL    {A}'))
    assert 'marker cleared, Resend state unknown (the write may or may not have landed)' in line
    assert 'check the contact and re-subscribe by hand if still opted out' in line


def test_create_that_fails_after_its_clear_does_not_write_the_marker_back():
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}], fail_on={('POST', '/contacts')})
    markers = FakeMarkers()
    assert run(ResendClient('k', t), [user('u1', A)], yes_marked(('u1', A)), apply=True,
               out=io.StringIO(), markers=markers) == 1
    assert markers.calls == [('clear', 'u1')]


# --------------------------------------------- clears on the opted-in paths (apply)

def opted_in_paths(log=None, fail_on=()):
    """A: no contact -> CREATE. B: contact, no subscription -> OPT_IN.
    C: already opt_in -> CLEAR_MARKER. All three carry a marker."""
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}],
                      contacts=[{'id': 'cb', 'email': B, 'unsubscribed': False},
                                {'id': 'cc', 'email': C, 'unsubscribed': False}],
                      contact_topics={C: [{'id': 'topic-1', 'subscription': OPT_IN}]},
                      log=log, fail_on=fail_on)
    users = [user('u1', A), user('u2', B), user('u3', C)]
    return t, users, yes_marked(('u1', A), ('u2', B), ('u3', C))


def test_apply_clears_the_marker_before_each_resend_write():
    log = []
    t, users, profiles = opted_in_paths(log)
    markers = FakeMarkers(log=log)
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 0
    assert log == [('firestore', 'clear', 'u1'), ('resend', 'POST', '/contacts'),
                   ('firestore', 'clear', 'u2'), ('resend', 'PATCH', OPT_IN),
                   ('firestore', 'clear', 'u3')]
    assert f'CLEAR_MARKER {C}' in out.getvalue()


def test_apply_failed_clear_stops_the_resend_write():
    t, users, profiles = opted_in_paths()
    markers = FakeMarkers(fail_on={'clear'})
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers) == 1
    assert writes(t) == []
    assert sum(1 for l in out.getvalue().splitlines() if l.startswith('FAIL    ')) == 3


# ------------------------------------------------- unverified opt-ins (#991)

def test_run_counts_unverified_accounts_that_opted_in():
    t = FakeTransport(topics=[{'id': 'topic-1', 'name': LIST['topic']}])
    users = [user('u1', A, email_verified=False), user('u2', B, email_verified=False),
             user('u3', C, email_verified=False)]
    profiles = {**yes('u1', 'u2'), 'u3': {'mailingLists': {'productUpdates': False}}}
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=FakeMarkers()) == 0
    assert writes(t) == []
    assert '2 unverified accounts opted in and were skipped (see --include-unverified)' in out.getvalue()


# ------------------------------------------------------ firestore marker writer

def fake_firestore_module(monkeypatch, client=None):
    """Installs a fake firebase_admin.firestore (SERVER_TIMESTAMP, client())."""
    import types
    fake_fs = types.ModuleType('firebase_admin.firestore')
    fake_fs.SERVER_TIMESTAMP = 'SERVER_TS'
    fake_fs.client = lambda: client
    fake_admin = types.ModuleType('firebase_admin')
    fake_admin._apps = ['already-initialized']
    fake_admin.firestore = fake_fs
    monkeypatch.setitem(sys.modules, 'firebase_admin', fake_admin)
    monkeypatch.setitem(sys.modules, 'firebase_admin.firestore', fake_fs)


class FakeDB:
    """A Firestore double. `docs` maps collection name -> {doc id: dict} for
    stream(); every write is recorded in `calls` as (op, path, data, kwargs)."""

    def __init__(self, docs=None, fail_paths=()):
        self.docs = docs or {}
        self.fail_paths = set(fail_paths)
        self.calls = []
        db = self

        class Snap:
            def __init__(self, id_, data):
                self.id, self._data = id_, data

            def to_dict(self):
                return dict(self._data) if self._data is not None else None

        class Doc:
            def __init__(self, path):
                self.path = path

            def _rec(self, op, data=None, **kwargs):
                db.calls.append((op, self.path, data, kwargs))
                if self.path in db.fail_paths:
                    raise RuntimeError('503 unavailable')

            def set(self, data, **kwargs):
                self._rec('set', data, **kwargs)

            def update(self, data):
                self._rec('update', data)

            def delete(self):
                self._rec('delete')

        class Coll:
            def __init__(self, name):
                self.name = name

            def document(self, id_):
                return Doc(f'{self.name}/{id_}')

            def stream(self):
                db.calls.append(('stream', self.name, None, {}))
                return [Snap(k, v) for k, v in db.docs.get(self.name, {}).items()]

        self._coll = Coll

    def collection(self, name):
        return self._coll(name)


def test_firestore_markers_write_one_doc_in_their_own_collection_and_never_touch_users(monkeypatch):
    fake_firestore_module(monkeypatch)
    db = FakeDB(fail_paths={'resendSyncMarkers/bad'})
    m = FirestoreMarkers(db)
    m.mark('u1', 'A@Example.INVALID ')
    m.clear('u1')
    m.mark('u2', B, source='stamp-2026-11-18')
    # set with no merge: creates or replaces the one doc, exactly these keys.
    assert db.calls == [('set', 'resendSyncMarkers/u1', {'emailSha256': sha(A), 'at': 'SERVER_TS'}, {}),
                        ('delete', 'resendSyncMarkers/u1', None, {}),
                        ('set', 'resendSyncMarkers/u2', {'emailSha256': sha(B), 'at': 'SERVER_TS',
                                                         'source': 'stamp-2026-11-18'}, {})]
    # The hash is of the lowercased, stripped address; the address itself is written nowhere.
    assert sha('A@Example.INVALID ') == sha(A)
    assert 'example.invalid' not in repr(db.calls).lower()
    assert not any(path.startswith('users') for _, path, _, _ in db.calls)
    with pytest.raises(MarkerError) as ei:
        m.mark('bad', A)
    assert 'resendSyncMarkers/bad' in str(ei.value)
    with pytest.raises(MarkerError):
        m.clear('bad')


def test_load_profiles_attaches_markers_from_their_own_collection(monkeypatch):
    db = FakeDB(docs={
        'users': {'u1': {'mailingLists': {'productUpdates': True},
                         # Written on the profile by its owner (the rules let them): counts for nothing.
                         MARKER_FIELD: marker(A)},
                  'u2': {'mailingLists': {'productUpdates': True}}},
        'resendSyncMarkers': {'u2': marker(B),
                              'u9': marker(C)},   # no profile doc: ignored
    })
    fake_firestore_module(monkeypatch, db)
    from sync_resend_contacts import load_profiles
    profiles = load_profiles()
    assert profiles == {'u1': {'mailingLists': {'productUpdates': True}},
                        'u2': {'mailingLists': {'productUpdates': True}, MARKER_FIELD: marker(B)}}
    # Both collections read once each, and nothing written.
    assert [(op, path) for op, path, _, _ in db.calls] == [('stream', 'users'), ('stream', 'resendSyncMarkers')]
