import io
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))
import pytest
from sync_resend_contacts import (
    ResendClient, OPT_IN, OPT_OUT, LIST, MARKER_FIELD, MarkerError, FirestoreMarkers, load_exclude_file,
)
from datetime import date, datetime, timedelta, timezone
from stamp_resend_opt_out_markers import (
    APPLY_NOT_AFTER, EXPIRED_LINE, EXPIRED_NOTE, REFUSE_LINE, STAMP_SOURCE, plan_stamps, run, main, today_pacific,
)

# Every run passes `today` explicitly, so the suite does not change verdict after the cutoff
# (except the one test of the un-injected default, which freezes the clock).
TODAY = date(2026, 11, 18)
DAY_AFTER = APPLY_NOT_AFTER + timedelta(days=1)

# Reuse the sync tool's fakes so both tools are tested against one Resend double.
from test_sync_resend_contacts import (
    FakeTransport, FakeMarkers, FakeDB, MIXED_UID, fake_firestore_module, user, marker, sha, writes,
)

# Fixture addresses are RFC 2606 reserved names, never real people.
A, B, C, D = 'a@example.invalid', 'b@example.invalid', 'c@example.invalid', 'd@example.invalid'
TOPIC = {'id': 'topic-1', 'name': LIST['topic']}
ON = {'mailingLists': {'productUpdates': True}}
OFF = {'mailingLists': {'productUpdates': False}}


def contact(email, unsubscribed=False):
    return {email: {'id': 'c-' + email, 'unsubscribed': unsubscribed}}


def uids(cands):
    return [c.uid for c in cands]


# ------------------------------------------------------------- plan_stamps

def test_topic_opted_out_with_no_marker_is_a_candidate():
    cands = plan_stamps([user('u1', A)], {'u1': ON}, contact(A), {A: OPT_OUT})
    assert uids(cands) == ['u1'] and cands[0].email == A and cands[0].choice == 'on'


def test_no_contact_is_not_a_candidate():
    assert plan_stamps([user('u1', A)], {'u1': ON}, {}, {}) == []


def test_subscribed_or_no_subscription_record_is_not_a_candidate():
    users = [user('u1', A), user('u2', B)]
    assert plan_stamps(users, {'u1': ON, 'u2': ON}, {**contact(A), **contact(B)}, {A: OPT_IN, B: None}) == []


def test_unsubscribed_from_all_mail_is_not_a_candidate():
    assert plan_stamps([user('u1', A)], {'u1': ON}, contact(A, unsubscribed=True), {A: OPT_OUT}) == []


def test_matching_marker_is_not_a_candidate_case_insensitively():
    profiles = {'u1': {**ON, MARKER_FIELD: marker(A)}}
    assert plan_stamps([user('u1', 'A@Example.INVALID ')], profiles, contact(A), {A: OPT_OUT}) == []


def test_marker_for_another_address_is_a_candidate():
    profiles = {'u1': {**ON, MARKER_FIELD: marker(B)}}
    assert uids(plan_stamps([user('u1', A)], profiles, contact(A), {A: OPT_OUT})) == ['u1']


def test_malformed_marker_is_a_candidate():
    profiles = {'u1': {**ON, MARKER_FIELD: '2026-11-01T00:00:00Z'}}
    assert uids(plan_stamps([user('u1', A)], profiles, contact(A), {A: OPT_OUT})) == ['u1']


def test_disabled_excluded_and_no_email_are_not_candidates():
    users = [user('u1', A, disabled=True), user('u2', B), user('u3', C), user('u4', None)]
    contacts = {**contact(A), **contact(B), **contact(C)}
    subs = {A: OPT_OUT, B: OPT_OUT, C: OPT_OUT}
    profiles = {'u1': ON, 'u2': ON, 'u3': ON, 'u4': ON}
    assert plan_stamps(users, profiles, contacts, subs, exclude={B, 'u3'}) == []


def test_mixed_case_uid_in_the_exclude_file_is_not_a_candidate(tmp_path):
    # Firebase uids are mixed case; a uid line must leave that account unstamped.
    f = tmp_path / 'exclude.txt'
    f.write_text(f'{MIXED_UID}\n')
    users = [user(MIXED_UID, A), user('u2', B)]
    cands = plan_stamps(users, {MIXED_UID: ON, 'u2': ON}, {**contact(A), **contact(B)}, {A: OPT_OUT, B: OPT_OUT},
                        exclude=load_exclude_file(str(f)))
    assert uids(cands) == ['u2']


def test_every_profile_choice_and_unverified_accounts_are_candidates():
    users = [user('u1', A), user('u2', B), user('u3', C), user('u4', D, email_verified=False)]
    profiles = {'u1': ON, 'u2': OFF, 'u3': {}, 'u4': ON}
    contacts = {**contact(A), **contact(B), **contact(C), **contact(D)}
    subs = {A: OPT_OUT, B: OPT_OUT, C: OPT_OUT, D: OPT_OUT}
    cands = plan_stamps(users, profiles, contacts, subs)
    assert [(c.uid, c.choice, c.verified) for c in cands] == [
        ('u1', 'on', True), ('u2', 'off', True), ('u3', 'unanswered', True), ('u4', 'on', False)]


def test_missing_profile_doc_is_a_candidate_marked_as_missing():
    cands = plan_stamps([user('u1', A)], {}, contact(A), {A: OPT_OUT})
    assert uids(cands) == ['u1'] and cands[0].has_profile is False


# ----------------------------------------------------------------------- run

def scenario():
    """ua: candidate (on). ub: candidate (off, mixed-case Auth email). uc: subscribed.
    ud: opted out with a matching marker. A foreign contact is opted out too."""
    t = FakeTransport(
        topics=[TOPIC],
        contacts=[{'id': 'ca', 'email': A, 'unsubscribed': False},
                  {'id': 'cb', 'email': B, 'unsubscribed': False},
                  {'id': 'cc', 'email': C, 'unsubscribed': False},
                  {'id': 'cd', 'email': D, 'unsubscribed': False},
                  {'id': 'cz', 'email': 'foreign@example.invalid', 'unsubscribed': False}],
        contact_topics={A: [{'id': 'topic-1', 'subscription': OPT_OUT}],
                        B: [{'id': 'topic-1', 'subscription': OPT_OUT}],
                        C: [{'id': 'topic-1', 'subscription': OPT_IN}],
                        D: [{'id': 'topic-1', 'subscription': OPT_OUT}],
                        'foreign@example.invalid': [{'id': 'topic-1', 'subscription': OPT_OUT}]})
    users = [user('ua', A), user('ub', 'B@Example.INVALID'), user('uc', C), user('ud', D)]
    profiles = {'ua': ON, 'ub': OFF, 'uc': ON, 'ud': {**ON, MARKER_FIELD: marker(D)}}
    return t, users, profiles


def row(label, uid, email, choice):
    """A candidate line exactly as the tool prints it."""
    return f'{label:<11} {uid:<30} {email:<40} {choice}'


LABELS = ('WOULD_STAMP', 'STAMP', 'FAIL')


def candidate_lines(text):
    return [l for l in text.splitlines() if l.startswith(LABELS)]


def test_dry_run_writes_nothing_and_lists_the_candidates():
    t, users, profiles = scenario()
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=False, out=out, markers=markers, today=TODAY) == 0
    assert writes(t) == [] and markers.calls == []
    text = out.getvalue()
    assert candidate_lines(text) == [row('WOULD_STAMP', 'ua', A, 'on'), row('WOULD_STAMP', 'ub', B, 'off')]
    assert 'foreign' not in text
    assert 'DRY-RUN: 2 candidates; 2 would be stamped; 0 failures' in text.splitlines()
    assert EXPIRED_NOTE not in text


def test_apply_without_the_interlock_flag_refuses_and_writes_nothing():
    t, users, profiles = scenario()
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, out=out, markers=markers, today=TODAY) == 2
    assert t.calls == [] and markers.calls == []
    assert out.getvalue().strip() == REFUSE_LINE


def test_main_refuses_apply_without_the_interlock_before_reading_anything(monkeypatch, capsys):
    import stamp_resend_opt_out_markers as m
    monkeypatch.setattr(m, 'load_auth_users', lambda: pytest.fail('must not read Auth'))
    monkeypatch.setattr(m, 'load_profiles', lambda: pytest.fail('must not read Firestore'))
    monkeypatch.delenv('RESEND_API_KEY', raising=False)
    assert main(['--apply'], today=TODAY) == 2
    assert REFUSE_LINE in capsys.readouterr().err


def test_refusal_line_says_why():
    assert '--no-broadcast-sent-yet' in REFUSE_LINE
    assert 'unsubscribe' in REFUSE_LINE and 'undo' in REFUSE_LINE
    assert '\n' not in REFUSE_LINE


def test_apply_stamps_exactly_the_candidates_with_the_lowercased_address_and_the_source():
    t, users, profiles = scenario()
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
               out=out, markers=markers, today=TODAY) == 0
    assert markers.calls == [('mark', 'ua'), ('mark', 'ub')]
    assert markers.mark_emails == [A, B]
    assert markers.mark_sources == [STAMP_SOURCE, STAMP_SOURCE] and STAMP_SOURCE == 'stamp-2026-11-18'
    assert writes(t) == []  # never writes to Resend
    assert candidate_lines(out.getvalue()) == [row('STAMP', 'ua', A, 'on'), row('STAMP', 'ub', B, 'off')]
    assert 'APPLY: 2 candidates; 2 stamped; 0 failures' in out.getvalue()


def test_apply_writes_marker_docs_with_the_source_and_no_address(monkeypatch):
    fake_firestore_module(monkeypatch)
    db = FakeDB()
    t, users, profiles = scenario()
    assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
               out=io.StringIO(), markers=FirestoreMarkers(db), today=TODAY) == 0
    assert db.calls == [
        ('set', 'resendSyncMarkers/ua', {'emailSha256': sha(A), 'at': 'SERVER_TS', 'source': STAMP_SOURCE}, {}),
        ('set', 'resendSyncMarkers/ub', {'emailSha256': sha(B), 'at': 'SERVER_TS', 'source': STAMP_SOURCE}, {}),
    ]
    assert 'example.invalid' not in repr(db.calls).lower()
    assert writes(t) == []


def test_apply_never_creates_the_topic():
    t = FakeTransport(topics=[], contacts=[{'id': 'ca', 'email': A, 'unsubscribed': False}])
    out = io.StringIO()
    assert run(ResendClient('k', t), [user('ua', A)], {'ua': ON}, apply=True, no_broadcast_sent_yet=True,
               out=out, markers=FakeMarkers(), today=TODAY) == 0
    assert writes(t) == []
    assert 'APPLY: 0 candidates; 0 stamped; 0 failures' in out.getvalue()


def test_failed_write_is_reported_and_exits_1():
    t, users, profiles = scenario()
    markers = FakeMarkers(fail_on={'mark'})
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
               out=out, markers=markers, today=TODAY) == 1
    text = out.getvalue()
    fails = candidate_lines(text)
    assert len(fails) == 2
    assert fails[0].startswith(row('FAIL', 'ua', A, 'on') + '  ') and 'boom' in fails[0]
    assert fails[1].startswith(row('FAIL', 'ub', B, 'off') + '  ') and 'boom' in fails[1]
    assert 'APPLY: 2 candidates; 0 stamped; 2 failures' in text


def test_missing_profile_doc_is_a_failure_line_and_never_written():
    t, users, profiles = scenario()
    del profiles['ua']
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
               out=out, markers=markers, today=TODAY) == 1
    assert markers.calls == [('mark', 'ub')]
    lines = candidate_lines(out.getvalue())
    assert lines[0].startswith(row('FAIL', 'ua', A, 'unanswered')) and 'no profile doc' in lines[0]
    assert lines[1] == row('STAMP', 'ub', B, 'off')
    assert 'APPLY: 2 candidates; 1 stamped; 1 failures' in out.getvalue()


def test_missing_profile_doc_fails_the_dry_run_too():
    t, users, profiles = scenario()
    del profiles['ua']
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=False, out=out, today=TODAY) == 1
    assert 'DRY-RUN: 2 candidates; 1 would be stamped; 1 failures' in out.getvalue()


def test_apply_needs_a_marker_writer():
    t, users, profiles = scenario()
    with pytest.raises(ValueError):
        run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True, out=io.StringIO(),
            today=TODAY)


# ------------------------------------------------------------------- expiry

def test_apply_works_on_the_cutoff_date():
    t, users, profiles = scenario()
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
               out=out, markers=markers, today=APPLY_NOT_AFTER) == 0
    assert markers.calls == [('mark', 'ua'), ('mark', 'ub')]


def test_apply_the_day_after_the_cutoff_refuses_with_zero_calls():
    t, users, profiles = scenario()
    markers = FakeMarkers()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
               out=out, markers=markers, today=DAY_AFTER) == 2
    assert t.calls == [] and markers.calls == []
    assert out.getvalue().strip() == EXPIRED_LINE


def test_main_refuses_an_expired_apply_before_reading_anything(monkeypatch, capsys):
    import stamp_resend_opt_out_markers as m
    monkeypatch.setattr(m, 'load_auth_users', lambda: pytest.fail('must not read Auth'))
    monkeypatch.setattr(m, 'load_profiles', lambda: pytest.fail('must not read Firestore'))
    monkeypatch.delenv('RESEND_API_KEY', raising=False)
    assert main(['--apply', '--no-broadcast-sent-yet'], today=DAY_AFTER) == 2
    assert EXPIRED_LINE in capsys.readouterr().err


def test_dry_run_after_the_cutoff_still_runs_and_says_apply_has_expired():
    t, users, profiles = scenario()
    out = io.StringIO()
    assert run(ResendClient('k', t), users, profiles, apply=False, out=out, today=DAY_AFTER) == 0
    text = out.getvalue()
    assert EXPIRED_NOTE in text.splitlines() and 'expired' in EXPIRED_NOTE
    assert candidate_lines(text) == [row('WOULD_STAMP', 'ua', A, 'on'), row('WOULD_STAMP', 'ub', B, 'off')]


def test_expired_line_says_what_and_why_and_how():
    assert 'expired' in EXPIRED_LINE and APPLY_NOT_AFTER.isoformat() in EXPIRED_LINE
    assert 'Broadcast' in EXPIRED_LINE and 'APPLY_NOT_AFTER' in EXPIRED_LINE
    assert '\n' not in EXPIRED_LINE


def test_today_is_the_pacific_calendar_day_not_utc():
    # 06:00 UTC on Dec 3 is 22:00 Pacific on Dec 2: still the cutoff day.
    assert today_pacific(datetime(2026, 12, 3, 6, 0, tzinfo=timezone.utc)) == date(2026, 12, 2)
    assert today_pacific(datetime(2026, 12, 3, 9, 0, tzinfo=timezone.utc)) == date(2026, 12, 3)


def test_default_day_is_pacific_not_the_machine_day_or_utc(monkeypatch):
    """Nothing injected: the clock is frozen at 06:00 UTC on Dec 3, which is Dec 3
    in UTC and on a machine in Tokyo but 22:00 on Dec 2 (the cutoff) in Pacific.
    So --apply must still run; a UTC or local day would refuse it as expired."""
    import time
    import stamp_resend_opt_out_markers as m
    instant = datetime(2026, 12, 3, 6, 0, tzinfo=timezone.utc)

    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return instant.astimezone(tz) if tz else instant.astimezone().replace(tzinfo=None)

    monkeypatch.setattr(m, 'datetime', FrozenDatetime)
    old_tz = os.environ.get('TZ')
    os.environ['TZ'] = 'Asia/Tokyo'
    time.tzset()
    try:
        assert FrozenDatetime.now().date() == date(2026, 12, 3) and instant.date() == date(2026, 12, 3)
        assert m.today_pacific() == APPLY_NOT_AFTER == date(2026, 12, 2)
        t, users, profiles = scenario()
        markers = FakeMarkers()
        out = io.StringIO()
        assert run(ResendClient('k', t), users, profiles, apply=True, no_broadcast_sent_yet=True,
                   out=out, markers=markers) == 0
        assert markers.calls == [('mark', 'ua'), ('mark', 'ub')]
        assert EXPIRED_LINE not in out.getvalue()
    finally:
        if old_tz is None:
            os.environ.pop('TZ', None)
        else:
            os.environ['TZ'] = old_tz
        time.tzset()

