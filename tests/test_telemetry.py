"""Tests for POST /api/v2/telemetry (usage beacon).

Same contract as /api/client-errors: always 204, sanitize+truncate,
rate-limited, Firestore write via Admin SDK. Firestore is faked by
monkeypatching app.firestore_db.
"""
import app as app_module
from app import app, sanitize_telemetry_event, TELEMETRY_EVENT_WHITELIST, resolve_display_names


class FakeCollection:
    def __init__(self):
        self.added = []

    def add(self, doc, **rpc_kwargs):  # retry=/timeout= (#632)
        self.added.append(doc)


class FakeFirestore:
    def __init__(self):
        self.collections = {}

    def collection(self, name):
        return self.collections.setdefault(name, FakeCollection())


def _post(client, body, headers=None):
    return client.post('/api/v2/telemetry', json=body, headers=headers or {})


def test_valid_song_open_writes_doc(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'song_open', 'songTitle': 'All of Me',
                          'concertKey': 'c', 'instrumentId': 'alto-sax'},
                 headers={'User-Agent': 'TestUA/1.0'})
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    assert docs[0]['event'] == 'song_open'
    assert docs[0]['songTitle'] == 'All of Me'
    assert docs[0]['userAgent'] == 'TestUA/1.0'
    assert docs[0]['platform'] == 'web'
    assert 'receivedAt' in docs[0]


def test_unknown_event_dropped(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'evil_event', 'songTitle': 'x'})
    assert resp.status_code == 204
    assert fake.collections == {} or not fake.collections.get('telemetry', FakeCollection()).added


def test_non_dict_and_missing_event_dropped(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    assert _post(client, ['not', 'a', 'dict']).status_code == 204
    assert _post(client, {'songTitle': 'no event'}).status_code == 204
    assert not fake.collections.get('telemetry', FakeCollection()).added


def test_fields_truncated_and_unknown_fields_stripped():
    doc = sanitize_telemetry_event({
        'event': 'page_view',
        'path': 'x' * 1000,
        'sneaky': 'field',
        'anonId': 'a' * 1000,
        'displayName': 'n' * 1000,
    })
    assert doc['event'] == 'page_view'
    assert len(doc['path']) == 300
    assert len(doc['anonId']) == 64
    assert 'displayName' not in doc
    assert 'sneaky' not in doc


def test_display_name_never_reaches_written_doc(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'song_open', 'songTitle': 'All of Me',
                          'displayName': 'Nico'})
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert 'displayName' not in docs[0]


def test_client_supplied_useragent_ignored(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    _post(client, {'event': 'page_view', 'userAgent': 'liar'},
          headers={'User-Agent': 'RealUA'})
    assert fake.collections['telemetry'].added[0]['userAgent'] == 'RealUA'


def test_rate_limited_returns_204_without_write(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    monkeypatch.setattr(app_module.telemetry_rate_limiter, 'allow',
                        lambda ip, now: False)
    client = app.test_client()
    resp = _post(client, {'event': 'page_view'})
    assert resp.status_code == 204
    assert not fake.collections.get('telemetry', FakeCollection()).added


def test_whitelist_includes_general_landing_events():
    assert TELEMETRY_EVENT_WHITELIST == {
        'page_view', 'song_open', 'band_join', 'landing_view', 'join_cta',
        'groove_lead', 'groove_follow', 'app_open',
        'pdf_load_failed', 'pdf_load_retried', 'pdf_load_ok',
        'signin_done',
        'engrave_fallback', 'bundle_import_done', 'bundle_import_failed',
        'library_fill', 'library_skipped',
        'held_copy_refresh',
    }


def test_groove_lead_is_whitelisted(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'groove_lead', 'groupId': 'abc123',
                          'songTitle': 'All of Me'})
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    assert docs[0]['event'] == 'groove_lead'
    assert docs[0]['groupId'] == 'abc123'
    assert docs[0]['songTitle'] == 'All of Me'


def test_groove_follow_is_whitelisted(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'groove_follow', 'groupId': 'abc123'})
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    assert docs[0]['event'] == 'groove_follow'


def test_app_open_is_whitelisted(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'app_open'})
    assert resp.status_code == 204
    assert fake.collections['telemetry'].added[0]['event'] == 'app_open'


def test_signin_done_is_whitelisted_and_round_trips_provider(monkeypatch):
    # #815: the dashboard's Provider column reads the provider off this row.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    for provider in ('apple', 'google', 'email', 'password'):
        resp = _post(app.test_client(), {'event': 'signin_done', 'provider': provider})
        assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert [d['event'] for d in docs] == ['signin_done'] * 4
    assert [d['provider'] for d in docs] == ['apple', 'google', 'email', 'password']


def test_signin_done_unknown_provider_is_dropped_but_row_is_stored(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    resp = _post(app.test_client(), {'event': 'signin_done', 'provider': 'facebook'})
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    assert docs[0]['event'] == 'signin_done'
    assert 'provider' not in docs[0]


def test_signin_done_overlong_provider_is_capped_then_dropped():
    # 32-character cap first, then the vocabulary check: a long value is never
    # a member of the set, so the row keeps no provider at all.
    assert app_module.TELEMETRY_FIELD_LIMITS['provider'] == 32
    doc = sanitize_telemetry_event({'event': 'signin_done', 'provider': 'google' + 'x' * 100})
    assert doc['event'] == 'signin_done'
    assert 'provider' not in doc


def test_signin_done_row_carries_the_verified_uid(monkeypatch):
    # The dashboard joins this row to the person's page views through the uid
    # (names are resolved from it), so the row must carry the token's uid.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    headers = _dashboard_auth(monkeypatch, 'verified-user')
    _post(app.test_client(), {'event': 'signin_done', 'provider': 'google', 'uid': 'forged'}, headers)
    doc = fake.collections['telemetry'].added[0]
    assert doc['uid'] == 'verified-user'
    assert doc['provider'] == 'google'


def test_build_round_trips(monkeypatch):
    # #547: the web build id (__BUILD_ID__, frontend/vite.config.ts) rides
    # through the same whitelist+truncate path as every other beacon field.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    resp = _post(app.test_client(), {'event': 'app_open', 'build': 'abc1234@2026-09-16T00:00'})
    assert resp.status_code == 204
    assert fake.collections['telemetry'].added[0]['build'] == 'abc1234@2026-09-16T00:00'


def test_build_is_truncated_at_40():
    doc = sanitize_telemetry_event({'event': 'app_open', 'build': 'x' * 100})
    assert len(doc['build']) == 40


def test_groupid_is_truncated_to_limit():
    doc = sanitize_telemetry_event({'event': 'groove_lead', 'groupId': 'x' * 200})
    assert len(doc['groupId']) == 64


def test_leaderid_passes_through_and_truncates():
    # Multi-leader Groove Sync (2026-08-31): groove_lead/groove_follow carry
    # the leader's uid so concurrent sessions in one group stay attributable
    # on the dashboard.
    doc = sanitize_telemetry_event({'event': 'groove_follow', 'groupId': 'g1',
                                    'leaderId': 'leader-uid-1'})
    assert doc['leaderId'] == 'leader-uid-1'
    doc = sanitize_telemetry_event({'event': 'groove_lead', 'leaderId': 'x' * 200})
    assert len(doc['leaderId']) == 64


def test_unknown_event_still_dropped():
    # The fail-safe that makes this whole change low-risk: anything not on
    # the whitelist is dropped, never written, never an error.
    assert sanitize_telemetry_event({'event': 'groove_bogus'}) is None


def test_platform_ios_is_honored(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'app_open', 'platform': 'ios'})
    assert resp.status_code == 204
    assert fake.collections['telemetry'].added[0]['platform'] == 'ios'


def test_platform_defaults_to_web(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'app_open'})
    assert resp.status_code == 204
    assert fake.collections['telemetry'].added[0]['platform'] == 'web'


def test_pdf_load_failed_is_whitelisted(monkeypatch):
    # #363: routed through the beacon in addition to GA4. status/ms arrive
    # pre-stringified by the client (campBeacon's field type is
    # Record<string, string>) and round-trip as strings.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {
        'event': 'pdf_load_failed', 'songTitle': 'Blue in Green',
        'stage': 'generate', 'kind': 'http', 'status': '500', 'ms': '1234',
    })
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    assert docs[0]['event'] == 'pdf_load_failed'
    assert docs[0]['songTitle'] == 'Blue in Green'
    assert docs[0]['stage'] == 'generate'
    assert docs[0]['kind'] == 'http'
    assert docs[0]['status'] == '500'
    assert docs[0]['ms'] == '1234'


def test_pdf_load_failed_round_trips_source(monkeypatch):
    # 2026-09-04: the client now sends `source` on failures too (it always
    # did to GA4), so the dashboard can tell a follower's failed load from a
    # tap's. The flat field whitelist already carried `source` for
    # pdf_load_ok; this pins that a future per-event split keeps it here.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {
        'event': 'pdf_load_failed', 'songTitle': 'Blue in Green',
        'stage': 'download', 'kind': 'http', 'status': '403', 'ms': '900',
        'source': 'follow',
    })
    assert resp.status_code == 204
    doc = fake.collections['telemetry'].added[0]
    assert doc['source'] == 'follow'


def test_pdf_load_failed_network_omits_status(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {
        'event': 'pdf_load_failed', 'songTitle': 'Sunny',
        'stage': 'generate', 'kind': 'network', 'ms': '20000',
    })
    assert resp.status_code == 204
    doc = fake.collections['telemetry'].added[0]
    assert doc['kind'] == 'network'
    assert 'status' not in doc


def test_pdf_load_retried_is_whitelisted(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {
        'event': 'pdf_load_retried', 'songTitle': 'Sunny',
        'status': '500', 'attempt': '1',
    })
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    assert docs[0]['event'] == 'pdf_load_retried'
    assert docs[0]['songTitle'] == 'Sunny'
    assert docs[0]['status'] == '500'
    assert docs[0]['attempt'] == '1'


def test_pdf_load_events_drop_unknown_fields():
    doc = sanitize_telemetry_event({
        'event': 'pdf_load_failed', 'songTitle': 'Sunny',
        'stage': 'generate', 'kind': 'http', 'status': '500', 'ms': '1234',
        'sneaky': 'field',
    })
    assert 'sneaky' not in doc


def test_pdf_load_numeric_values_are_dropped_not_coerced():
    """The whitelist only accepts strings (`isinstance(value, str)`), so a
    client that sends `status`/`ms` as JSON numbers loses them silently. That
    is the existing endpoint contract, not a bug — it is why campBeacon's
    field type is `Record<string, string>` and telemetry.ts stringifies before
    sending. Pinned so a future client regression fails here rather than
    quietly producing chip-less rows on the dashboard."""
    doc = sanitize_telemetry_event({
        'event': 'pdf_load_failed', 'songTitle': 'Sunny',
        'kind': 'http', 'status': 500, 'ms': 1234,
    })
    assert doc['event'] == 'pdf_load_failed'
    assert doc['kind'] == 'http'
    assert 'status' not in doc
    assert 'ms' not in doc


def test_pdf_load_field_values_truncated_to_limits():
    doc = sanitize_telemetry_event({
        'event': 'pdf_load_failed',
        'stage': 'x' * 100,
        'kind': 'x' * 100,
        'status': 'x' * 100,
        'ms': 'x' * 100,
    })
    assert len(doc['stage']) == 16
    assert len(doc['kind']) == 16
    assert len(doc['status']) == 8
    assert len(doc['ms']) == 8

    doc2 = sanitize_telemetry_event({'event': 'pdf_load_retried', 'attempt': 'x' * 100})
    assert len(doc2['attempt']) == 8


def test_platform_invalid_value_falls_back_to_web(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'app_open', 'platform': 'toaster'})
    assert resp.status_code == 204
    assert fake.collections['telemetry'].added[0]['platform'] == 'web'


def test_pdf_load_ok_is_whitelisted_and_round_trips(monkeypatch):
    # Success-path timing (docs/archive.md). Every numeric
    # field arrives pre-stringified, like pdf_load_failed's status/ms.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {
        'event': 'pdf_load_ok', 'songTitle': 'Blue in Green', 'source': 'follow',
        'cached': 'false', 'serverMs': '5120', 'generateMs': '5400',
        'downloadMs': '800', 'renderMs': '2200', 'ms': '8400',
    })
    assert resp.status_code == 204
    docs = fake.collections['telemetry'].added
    assert len(docs) == 1
    doc = docs[0]
    assert doc['event'] == 'pdf_load_ok'
    assert doc['songTitle'] == 'Blue in Green'
    assert doc['source'] == 'follow'
    assert doc['cached'] == 'false'
    assert doc['serverMs'] == '5120'
    assert doc['generateMs'] == '5400'
    assert doc['downloadMs'] == '800'
    assert doc['renderMs'] == '2200'
    assert doc['ms'] == '8400'
    assert doc['platform'] == 'web'


def test_pdf_load_ok_optional_stages_may_be_absent():
    # Browse path has no explicit download; a prefetch has no render.
    doc = sanitize_telemetry_event({
        'event': 'pdf_load_ok', 'songTitle': 'Sunny', 'source': 'prefetch',
        'cached': 'true', 'serverMs': '9', 'generateMs': '300', 'ms': '900',
    })
    assert doc['source'] == 'prefetch'
    assert 'downloadMs' not in doc
    assert 'renderMs' not in doc


def test_pdf_load_ok_fields_truncated_to_limits():
    doc = sanitize_telemetry_event({
        'event': 'pdf_load_ok',
        'source': 'x' * 100, 'cached': 'y' * 100,
        'serverMs': '1' * 100, 'generateMs': '2' * 100,
        'downloadMs': '3' * 100, 'renderMs': '4' * 100, 'ms': '5' * 100,
    })
    assert len(doc['source']) == 16
    assert len(doc['cached']) == 8
    for field in ('serverMs', 'generateMs', 'downloadMs', 'renderMs', 'ms'):
        assert len(doc[field]) == 8


def test_pdf_load_ok_numeric_values_are_dropped_not_coerced():
    # Pins the client contract: a number here is a client regression, and
    # the row would reach the dashboard with no timings rather than crash.
    doc = sanitize_telemetry_event({
        'event': 'pdf_load_ok', 'songTitle': 'Sunny', 'source': 'tap',
        'cached': True, 'serverMs': 5120, 'ms': 8400,
    })
    assert doc['event'] == 'pdf_load_ok'
    assert 'cached' not in doc
    assert 'serverMs' not in doc
    assert 'ms' not in doc


def test_sanitize_keeps_engravedHere_true_and_drops_a_non_boolean():
    # Render on device (Task 3.5): a chart engraved in the browser says so on
    # its pdf_load_ok row. The client sends it only when true, as a JSON
    # boolean; the row stores the boolean `True` and nothing else.
    base = {'event': 'pdf_load_ok', 'songTitle': 'Sunny', 'source': 'tap',
            'cached': 'false', 'serverMs': '900', 'generateMs': '950', 'ms': '1400'}
    doc = sanitize_telemetry_event({**base, 'engravedHere': True})
    assert doc['engravedHere'] is True
    # Every other field exactly as today.
    assert {k: v for k, v in doc.items() if k != 'engravedHere'} == sanitize_telemetry_event(base)
    for bad in ('true', 'false', 1, 0, None, [], {}, False):
        assert 'engravedHere' not in sanitize_telemetry_event({**base, 'engravedHere': bad}), bad
    assert 'engravedHere' not in sanitize_telemetry_event(base)


def test_engravedHere_round_trips_to_the_written_row(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'pdf_load_ok', 'songTitle': 'Sunny', 'source': 'tap',
                          'cached': 'false', 'ms': '1400', 'engravedHere': True})
    assert resp.status_code == 204
    assert fake.collections['telemetry'].added[0]['engravedHere'] is True


def _dashboard_auth(monkeypatch, uid):
    from types import SimpleNamespace
    monkeypatch.setattr(app_module, 'firebase_credentials_valid', True)
    monkeypatch.setattr(app_module, 'firebase_auth', SimpleNamespace(
        verify_id_token=lambda token: {'uid': uid, 'name': 'Token Name'}))
    return {'Authorization': 'Bearer test-token'}


def test_verified_telemetry_uid_without_any_name_fields(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    headers = _dashboard_auth(monkeypatch, 'verified-user')
    for event in TELEMETRY_EVENT_WHITELIST:
        assert _post(app.test_client(), {'event': event, 'uid': 'forged',
            'displayName': 'Client Name', 'name': 'Name', 'email': 'private'}, headers).status_code == 204
    for doc in fake.collections['telemetry'].added:
        assert doc['uid'] == 'verified-user'
        assert not {'displayName', 'name', 'email'} & doc.keys()


def test_dashboard_names_require_auth_and_allowlisted_uid(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    monkeypatch.setattr(app_module, 'firebase_credentials_valid', False)
    client = app.test_client()
    assert client.post('/api/v2/dashboard/identities', json={'uids': ['u1']}).status_code == 401
    headers = _dashboard_auth(monkeypatch, 'ordinary-user')
    assert client.post('/api/v2/dashboard/identities', json={'uids': ['u1']}, headers=headers).status_code == 403
    assert fake.collections == {}


def test_dashboard_names_join_current_profiles_only_in_admin_response(monkeypatch):
    from types import SimpleNamespace
    calls = []

    def get_users(identifiers):
        calls.append(identifiers)
        return SimpleNamespace(users=[SimpleNamespace(uid='u1', display_name='Current Name')],
                               not_found=['u2'])

    for admin_uid in app_module.DASHBOARD_UIDS:
        headers = _dashboard_auth(monkeypatch, admin_uid)
        monkeypatch.setattr(app_module.firebase_auth, 'UidIdentifier', lambda uid: uid, raising=False)
        monkeypatch.setattr(app_module.firebase_auth, 'get_users', get_users, raising=False)
        response = app.test_client().post('/api/v2/dashboard/identities',
            json={'uids': ['u1', 'u2', 'u1']}, headers=headers)
        assert response.status_code == 200
        assert response.json == {'names': {'u1': 'Current Name'}}
        assert response.headers['Cache-Control'] == 'private, no-store'
    assert len(calls[0]) == 2
    assert set(calls[0]) == {'u1', 'u2'}


def test_dashboard_anonymous_rows_need_no_auth_lookup(monkeypatch):
    headers = _dashboard_auth(monkeypatch, next(iter(app_module.DASHBOARD_UIDS)))
    # The client sends no UID for anonymous rows; an empty batch must not call get_users.
    response = app.test_client().post('/api/v2/dashboard/identities', json={'uids': []}, headers=headers)
    assert response.status_code == 200
    assert response.json == {'names': {}}


def test_dashboard_names_validation_and_unavailable_profiles(monkeypatch):
    headers = _dashboard_auth(monkeypatch, next(iter(app_module.DASHBOARD_UIDS)))
    monkeypatch.setattr(app_module, 'firestore_db', None)
    client = app.test_client()
    for payload in [None, {}, {'uids': 'u1'}, {'uids': ['bad/path']}, {'uids': [None]}, {'uids': ['u'] * 101}]:
        assert client.post('/api/v2/dashboard/identities', json=payload, headers=headers).status_code == 400
    assert client.post('/api/v2/dashboard/identities', json={'uids': ['u1']}, headers=headers).status_code == 503
    assert client.post('/api/v2/dashboard/identities', json={'uids': ['x' * 20000]}, headers=headers).status_code == 413


def test_dashboard_names_lookup_failure_returns_503(monkeypatch):
    headers = _dashboard_auth(monkeypatch, next(iter(app_module.DASHBOARD_UIDS)))
    monkeypatch.setattr(app_module, 'firestore_db', FakeFirestore())
    response = app.test_client().post('/api/v2/dashboard/identities', json={'uids': ['u1']}, headers=headers)
    assert response.status_code == 503
    assert response.json == {'error': 'Profile lookup unavailable'}


# --- resolve_display_names (#547): Firestore users/{uid}.displayName fallback
# for uids Firebase Auth has no display name for (email/password accounts —
# Nico's second account showed as 'User xXjh8eJf' before this). Pure aside
# from the two injected lookups, so most of it is plain unit testing. ---

def test_resolve_display_names_auth_only_never_touches_firestore():
    firestore_calls = []
    names = resolve_display_names(
        ['u1', 'u2'],
        auth_lookup=lambda uids: {'u1': 'Nico', 'u2': 'Eric'},
        firestore_lookup=lambda uids: firestore_calls.append(uids) or {},
    )
    assert names == {'u1': 'Nico', 'u2': 'Eric'}
    assert firestore_calls == []


def test_resolve_display_names_firestore_fills_in_uids_auth_could_not_name():
    names = resolve_display_names(
        ['u1', 'u2'],
        auth_lookup=lambda uids: {'u1': 'Nico'},
        firestore_lookup=lambda uids: {'u2': 'Nico 2nd Account'} if uids == ['u2'] else {},
    )
    assert names == {'u1': 'Nico', 'u2': 'Nico 2nd Account'}


def test_resolve_display_names_uid_named_by_neither_is_just_absent():
    names = resolve_display_names(['u1'], auth_lookup=lambda uids: {}, firestore_lookup=lambda uids: {})
    assert names == {}


class FakeUsersDoc:
    def __init__(self, uid, data):
        self.id = uid
        self._data = data

    @property
    def exists(self):
        return self._data is not None

    def to_dict(self):
        return dict(self._data) if self._data is not None else None


class FakeUsersRef:
    def __init__(self, uid, data):
        self.id = uid
        self._data = data


class FakeUsersFirestore:
    """Just enough of the client surface `_firestore_display_names` uses:
    collection('users').document(uid) -> ref, and a batch get_all(refs)."""

    def __init__(self, users):
        self._users = users  # uid -> {'displayName': ...}

    def collection(self, name):
        assert name == 'users'
        return self

    def document(self, uid):
        return FakeUsersRef(uid, self._users.get(uid))

    def get_all(self, refs, **rpc_kwargs):  # retry=/timeout= (#632)
        return [FakeUsersDoc(ref.id, ref._data) for ref in refs]


def test_dashboard_identities_falls_back_to_firestore_displayname(monkeypatch):
    from types import SimpleNamespace

    def get_users(identifiers):
        # 'u-sso' has an Auth display name; 'u-2nd' (email/password) doesn't.
        return SimpleNamespace(users=[
            SimpleNamespace(uid='u-sso', display_name='Nico'),
            SimpleNamespace(uid='u-2nd', display_name=None),
        ])

    headers = _dashboard_auth(monkeypatch, next(iter(app_module.DASHBOARD_UIDS)))
    monkeypatch.setattr(app_module.firebase_auth, 'UidIdentifier', lambda uid: uid, raising=False)
    monkeypatch.setattr(app_module.firebase_auth, 'get_users', get_users, raising=False)
    monkeypatch.setattr(app_module, 'firestore_db',
                         FakeUsersFirestore({'u-2nd': {'displayName': 'Nico 2nd Account'}}))
    response = app.test_client().post('/api/v2/dashboard/identities',
        json={'uids': ['u-sso', 'u-2nd']}, headers=headers)
    assert response.status_code == 200
    assert response.json == {'names': {'u-sso': 'Nico', 'u-2nd': 'Nico 2nd Account'}}


def test_dashboard_identities_auth_name_wins_over_firestore(monkeypatch):
    from types import SimpleNamespace

    def get_users(identifiers):
        return SimpleNamespace(users=[SimpleNamespace(uid='u1', display_name='Auth Name')])

    headers = _dashboard_auth(monkeypatch, next(iter(app_module.DASHBOARD_UIDS)))
    monkeypatch.setattr(app_module.firebase_auth, 'UidIdentifier', lambda uid: uid, raising=False)
    monkeypatch.setattr(app_module.firebase_auth, 'get_users', get_users, raising=False)
    monkeypatch.setattr(app_module, 'firestore_db',
                         FakeUsersFirestore({'u1': {'displayName': 'Stale Firestore Name'}}))
    response = app.test_client().post('/api/v2/dashboard/identities',
        json={'uids': ['u1']}, headers=headers)
    assert response.status_code == 200
    assert response.json == {'names': {'u1': 'Auth Name'}}


# Render-on-device crumbs (#911): three new events and ten new string fields.
NEW_CRUMB_EVENTS = ('engrave_fallback', 'bundle_import_done', 'bundle_import_failed')
NEW_CRUMB_LIMITS = {
    'reason': 16, 'exitCode': 8, 'logTail': 300, 'includeVersion': 64,
    'engineBuild': 32, 'release': 32, 'added': 8, 'revised': 8,
    'skipped': 8, 'errorKind': 32,
}


def test_crumb_events_are_whitelisted_and_survive_sanitize():
    for event in NEW_CRUMB_EVENTS:
        assert event in TELEMETRY_EVENT_WHITELIST
        doc = sanitize_telemetry_event({'event': event, 'songTitle': 'All of Me'})
        assert doc is not None and doc['event'] == event
        assert doc['songTitle'] == 'All of Me'


def test_crumb_fields_round_trip_on_their_events():
    doc = sanitize_telemetry_event({
        'event': 'engrave_fallback', 'songTitle': 'All of Me', 'reason': 'compile',
        'exitCode': '1', 'logTail': 'error: bad', 'includeVersion': 'abc',
        'engineBuild': 'b1', 'ms': '612'})
    assert doc['reason'] == 'compile' and doc['exitCode'] == '1'
    assert doc['logTail'] == 'error: bad' and doc['includeVersion'] == 'abc'
    assert doc['engineBuild'] == 'b1' and doc['ms'] == '612'
    doc = sanitize_telemetry_event({
        'event': 'bundle_import_done', 'release': 'bundle-2', 'added': '845',
        'revised': '0', 'skipped': '3', 'ms': '312000'})
    assert (doc['release'], doc['added'], doc['revised'], doc['skipped']) == ('bundle-2', '845', '0', '3')
    doc = sanitize_telemetry_event({
        'event': 'bundle_import_failed', 'errorKind': 'network', 'ms': '40000'})
    assert doc['errorKind'] == 'network'


def test_crumb_fields_truncated_at_their_limits():
    for event in NEW_CRUMB_EVENTS:
        for field, limit in NEW_CRUMB_LIMITS.items():
            doc = sanitize_telemetry_event({'event': event, field: 'x' * (limit + 50)})
            assert doc[field] == 'x' * limit, (event, field)


def test_crumb_events_drop_unknown_fields():
    for event in NEW_CRUMB_EVENTS:
        doc = sanitize_telemetry_event({
            'event': event, 'reason': 'compile', 'email': 'a@b.c', 'driveFileId': 'f1'})
        assert 'email' not in doc and 'driveFileId' not in doc
        assert doc['reason'] == 'compile'


def test_crumb_fields_leave_pdf_load_ok_unchanged():
    base = {'event': 'pdf_load_ok', 'songTitle': 'Sunny', 'source': 'tap',
            'cached': 'false', 'ms': '1400'}
    doc = sanitize_telemetry_event(base)
    assert doc['source'] == 'tap' and doc['ms'] == '1400'
    assert not set(NEW_CRUMB_LIMITS) & set(doc)


# Device library crumbs: two new events and eight new string fields.
LIBRARY_EVENTS = ('library_fill', 'library_skipped')
LIBRARY_LIMITS = {
    'mode': 8, 'fetched': 8, 'changed': 8, 'restamped': 8, 'removed': 8,
    'missing': 8, 'includeFetched': 8, 'message': 160,
}


def test_library_events_are_whitelisted():
    for event in LIBRARY_EVENTS:
        assert event in TELEMETRY_EVENT_WHITELIST
        doc = sanitize_telemetry_event({'event': event})
        assert doc is not None and doc['event'] == event


def test_library_fill_fields_round_trip():
    doc = sanitize_telemetry_event({
        'event': 'library_fill', 'mode': 'fill', 'fetched': '841', 'changed': '0',
        'restamped': '0', 'removed': '0', 'missing': '2',
        'includeVersion': '8ad2254e26f7', 'includeFetched': 'true', 'ms': '19040'})
    assert doc == {
        'event': 'library_fill', 'mode': 'fill', 'fetched': '841', 'changed': '0',
        'restamped': '0', 'removed': '0', 'missing': '2',
        'includeVersion': '8ad2254e26f7', 'includeFetched': 'true', 'ms': '19040',
        'platform': 'web'}


def test_library_skipped_message_round_trips():
    doc = sanitize_telemetry_event({'event': 'library_skipped', 'message': 'Failed to fetch'})
    assert doc['message'] == 'Failed to fetch'


def test_library_fields_truncated_at_their_limits():
    for event in LIBRARY_EVENTS:
        for field, limit in LIBRARY_LIMITS.items():
            doc = sanitize_telemetry_event({'event': event, field: 'x' * (limit + 50)})
            assert doc[field] == 'x' * limit, (event, field)


def test_library_events_drop_unknown_fields():
    for event in LIBRARY_EVENTS:
        doc = sanitize_telemetry_event({
            'event': event, 'mode': 'fill', 'email': 'a@b.c', 'chartId': 'neonscribe/x'})
        assert 'email' not in doc and 'chartId' not in doc


def test_library_fill_is_stored_with_user_agent(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'library_fill', 'mode': 'update', 'fetched': '3'},
                 headers={'User-Agent': 'RealUA'})
    assert resp.status_code == 204
    [doc] = fake.collections['telemetry'].added
    assert doc['event'] == 'library_fill' and doc['fetched'] == '3'
    assert doc['userAgent'] == 'RealUA'


def test_unknown_event_is_dropped_quietly_with_204(monkeypatch):
    # What a client on the new build meets from a backend not yet deployed.
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, {'event': 'library_not_a_real_event', 'mode': 'fill'})
    assert resp.status_code == 204
    assert not fake.collections.get('telemetry', FakeCollection()).added


# Held copy refresh: one new event, seven new string fields, `changed` reused.
HELD_COPY_LIMITS = {
    'refreshed': 8, 'failed': 8, 'changed': 8, 'edited': 8, 'untagged': 8,
    'notReady': 8, 'open': 8, 'stopped': 16,
}
HELD_COPY_ROW = {
    'event': 'held_copy_refresh', 'refreshed': '12', 'failed': '1', 'changed': '2',
    'edited': '3', 'untagged': '4', 'notReady': '5', 'open': '6', 'stopped': 'throttled'}


def test_held_copy_refresh_is_whitelisted():
    assert 'held_copy_refresh' in TELEMETRY_EVENT_WHITELIST
    doc = sanitize_telemetry_event({'event': 'held_copy_refresh'})
    assert doc == {'event': 'held_copy_refresh', 'platform': 'web'}


def test_held_copy_refresh_fields_round_trip():
    assert sanitize_telemetry_event(dict(HELD_COPY_ROW)) == {**HELD_COPY_ROW, 'platform': 'web'}


def test_held_copy_refresh_all_zero_pass_keeps_every_count():
    # '0' is a non-empty string: a pass that wrote nothing still stores its counts.
    zeros = {field: '0' for field in HELD_COPY_LIMITS if field != 'stopped'}
    doc = sanitize_telemetry_event({'event': 'held_copy_refresh', **zeros})
    assert doc == {'event': 'held_copy_refresh', **zeros, 'platform': 'web'}
    assert 'stopped' not in doc


def test_held_copy_refresh_fields_truncated_at_their_limits():
    for field, limit in HELD_COPY_LIMITS.items():
        doc = sanitize_telemetry_event({'event': 'held_copy_refresh', field: 'x' * (limit + 50)})
        assert doc[field] == 'x' * limit, field


def test_held_copy_refresh_drops_unknown_fields():
    doc = sanitize_telemetry_event({
        **HELD_COPY_ROW, 'fileId': '1AbC', 'chartId': 'neonscribe/x', 'title': 'Song',
        'chartName': 'Song', 'email': 'a@b.c', 'notAField': '1'})
    assert doc == {**HELD_COPY_ROW, 'platform': 'web'}


def test_held_copy_refresh_numeric_values_are_dropped_not_coerced():
    doc = sanitize_telemetry_event({'event': 'held_copy_refresh', 'refreshed': 3, 'failed': '0'})
    assert 'refreshed' not in doc and doc['failed'] == '0'


def test_held_copy_refresh_is_stored(monkeypatch):
    fake = FakeFirestore()
    monkeypatch.setattr(app_module, 'firestore_db', fake)
    client = app.test_client()
    resp = _post(client, dict(HELD_COPY_ROW), headers={'User-Agent': 'RealUA'})
    assert resp.status_code == 204
    [doc] = fake.collections['telemetry'].added
    assert doc['event'] == 'held_copy_refresh' and doc['refreshed'] == '12' and doc['stopped'] == 'throttled'
    assert doc['userAgent'] == 'RealUA'
