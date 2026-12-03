from datetime import datetime, timezone
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__)))
from backfill_band_owner import choose_owner

def ts(day):
    return datetime(2026, 1, day, tzinfo=timezone.utc)

def test_creator_audit_entry_wins():
    members = [{'uid': 'a', 'role': 'admin', 'joinedAt': ts(1)},
               {'uid': 'b', 'role': 'admin', 'joinedAt': ts(2)}]
    audit = [{'action': 'member_joined', 'actorId': 'b', 'metadata': {'isCreator': True}}]
    assert choose_owner(members, audit) == ('b', 'creator-audit')

def test_creator_who_left_is_skipped():
    members = [{'uid': 'a', 'role': 'admin', 'joinedAt': ts(2)}]
    audit = [{'action': 'member_joined', 'actorId': 'gone', 'metadata': {'isCreator': True}}]
    assert choose_owner(members, audit) == ('a', 'earliest-admin')

def test_earliest_admin_then_earliest_member():
    members = [{'uid': 'm', 'role': 'member', 'joinedAt': ts(1)},
               {'uid': 'a2', 'role': 'admin', 'joinedAt': ts(3)},
               {'uid': 'a1', 'role': 'admin', 'joinedAt': ts(2)}]
    assert choose_owner(members, []) == ('a1', 'earliest-admin')
    assert choose_owner([members[0]], []) == ('m', 'earliest-member')

def test_missing_joined_at_sorts_last():
    members = [{'uid': 'x', 'role': 'admin', 'joinedAt': None},
               {'uid': 'y', 'role': 'admin', 'joinedAt': ts(5)}]
    assert choose_owner(members, []) == ('y', 'earliest-admin')

def test_no_members():
    assert choose_owner([], []) == (None, 'no-members')
