#!/usr/bin/env python3
"""
One-time: stamp the sync's opt-out marker on opt-outs written before it existed (#990).

Written 2026-11-18. `tools/sync_resend_contacts.py` re-subscribes a contact
opted out of `musicforge:product-updates` only when its marker doc
`resendSyncMarkers/{uid}` `{emailSha256, at}` holds the hash of the account's
current address. The marker only began to be written on 2026-11-18, so a
contact the sync opted out before then has none and stays skipped forever,
even after the person switches product email back on. This tool writes that
marker, once, on those accounts. It writes ONLY the Firestore marker docs
(creating or replacing `resendSyncMarkers/{uid}`, through the sync tool's
FirestoreMarkers; never `users/{uid}`, and the address itself is stored
nowhere); it never writes to Resend and never creates the topic.

The premise. The marker asserts "this opt-out was the tool's, not the
person's". A topic opt-out has two possible authors: the person (an
unsubscribe link or preference page reached from a Broadcast) or the tool (or
the owner by hand in the dashboard). As of 2026-11-18 no Broadcast has ever
been sent, so no person can have unsubscribed by a link, and every topic
opt-out on a MusicForge account is the tool's or the owner's. That makes the
stamp true for all of them today, and false for some of them the day after
the first Broadcast: stamping then would let the sync undo a person's own
unsubscribe. The tool cannot see whether a Broadcast went out (no broadcasts
endpoint is used anywhere in this repo, so none is called here), so `--apply`
is refused unless `--no-broadcast-sent-yet` is also passed. The Resend contact
store and its unsubscribe pages are shared across projects on the account, so
the flag means no Broadcast from ANY project on that Resend account.

One-time, enforced. `--apply` also refuses after APPLY_NOT_AFTER (2026-12-02,
the calendar day in America/Los_Angeles), because the premise goes stale: a
documented apply command re-run after the first Broadcast would stamp a
person's own unsubscribe. Re-running it later needs the premise re-verified
and the constant changed on purpose. The dry run keeps working after the
date and says apply has expired.

Provenance. Each stamped marker doc is `{emailSha256, at, source:
'stamp-2026-11-18'}` (STAMP_SOURCE), so it can be told apart from the sync's
own marker (which has no `source`), audited, and reverted by deleting the
marker docs that carry it. The sync reads the marker by `emailSha256` alone,
so the extra key changes nothing there.

Candidates: every Auth user the sync considers at all (has an email, not
disabled, not in `--exclude-file`) whose Resend contact exists, is not
unsubscribed from all mail, is opted out of the topic, and who has no marker
for the current address (none, malformed, or for an old address; a stamp
replaces the last). The profile's choice does not narrow it:
- on: the case this exists for; the next sync re-subscribes them, as they asked.
- off: the sync already leaves them opted out (OK); the stamp records what the
  sync would have written, so a later switch-on works.
- unanswered (not through the consent gate): the marker does nothing until
  they answer; if they then tick the box, the sync honours it.
- unverified: stamped too. The marker is a fact about who wrote the opt-out,
  not a mailing decision; whether unverified accounts are mailed at all is
  #991 and stays with the sync's --include-unverified.
Not stamped: a contact unsubscribed from all mail (the sync never sets that
flag, so it is not the tool's; the sync never re-subscribes it anyway).

Where the premise can fail: an opt-out the owner set by hand because a person
asked by another channel never to be mailed. Stamped, it would be undone if
that person's profile says on. Put any such account in the exclude file.

A candidate with no `users/{uid}` doc is a FAIL line (in a dry run too) and is
never stamped: the marker doc no longer needs a profile to land, so run()
refuses it before any write. Exit 1 on any failure, 2 on a refused --apply.

Same environment as the sync tool:

    op run --env-file=.env.tpl -- python3 tools/stamp_resend_opt_out_markers.py
    op run --env-file=.env.tpl -- python3 tools/stamp_resend_opt_out_markers.py --apply --no-broadcast-sent-yet

Needs RESEND_API_KEY (from .env.tpl via op run, read-only use) and
GOOGLE_APPLICATION_CREDENTIALS.
"""
import argparse
import os
import sys
from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Dict, Iterable, List, Optional, Set
from zoneinfo import ZoneInfo

from sync_resend_contacts import (
    LIST, OPT_OUT, FirestoreMarkers, MarkerError, ResendClient,
    auth_email, email_choice, has_marker, ineligible_reason,
    load_auth_users, load_exclude_file, load_profiles, load_subscriptions,
)

REFUSE_LINE = ('Refusing --apply without --no-broadcast-sent-yet: after the first product email (any Resend '
               "Broadcast from this account) a topic opt-out may be a person's own unsubscribe, and stamping "
               'it would let the sync undo it.')

CHOICE_LABELS = {True: 'on', False: 'off', None: 'unanswered'}

STAMP_SOURCE = 'stamp-2026-11-18'   # the marker's `source` key: this tool wrote it

# Last Pacific calendar day --apply may run. Change only after re-verifying
# that no Broadcast has gone out from the Resend account.
APPLY_NOT_AFTER = date(2026, 12, 2)
PACIFIC = ZoneInfo('America/Los_Angeles')

EXPIRED_LINE = (f'Refusing --apply: this one-time tool expired after {APPLY_NOT_AFTER.isoformat()} (Pacific), '
                'because its premise that no Resend Broadcast has been sent goes stale; re-running it needs that '
                'premise re-verified and APPLY_NOT_AFTER changed on purpose.')
EXPIRED_NOTE = (f'Dry run only: --apply on this one-time tool expired after {APPLY_NOT_AFTER.isoformat()} '
                '(Pacific); the list below is what it would have stamped.')


def today_pacific(now: Optional[datetime] = None) -> date:
    """The calendar day in America/Los_Angeles (never a UTC date slice)."""
    return (now or datetime.now(timezone.utc)).astimezone(PACIFIC).date()


def apply_expired(today: date) -> bool:
    return today > APPLY_NOT_AFTER


@dataclass
class Candidate:
    uid: str
    email: str          # lowercased, the address the marker will vouch for
    choice: str         # on | off | unanswered
    verified: bool
    has_profile: bool


def plan_stamps(auth_users: Iterable[dict], profiles: Dict[str, dict], contacts: Dict[str, dict],
                subscriptions: Dict[str, Optional[str]], exclude: Optional[Set[str]] = None) -> List[Candidate]:
    """The accounts to stamp, in Auth order (see the module docstring)."""
    exclude = exclude or set()
    out: List[Candidate] = []
    for u in auth_users:
        if ineligible_reason(u, exclude):
            continue
        uid, email = u.get('uid', ''), auth_email(u)
        c = contacts.get(email)
        if c is None or c.get('unsubscribed') or subscriptions.get(email) != OPT_OUT:
            continue
        profile = profiles.get(uid)
        if has_marker(profile, email):
            continue
        out.append(Candidate(uid, email, CHOICE_LABELS[email_choice(profile)],
                             bool(u.get('email_verified', True)), uid in profiles))
    return out


def _find_topic(client: ResendClient) -> Optional[str]:
    # apply=False: a read, never creates the topic.
    return client.ensure_topic(LIST['topic'], LIST['description'], apply=False)


def run(client: ResendClient, auth_users: List[dict], profiles: Dict[str, dict], apply: bool,
        no_broadcast_sent_yet: bool = False, out=sys.stdout, exclude: Optional[Set[str]] = None,
        markers=None, today: Optional[date] = None) -> int:
    """Exit code: 0 clean, 1 on any failure, 2 when --apply is refused.
    `today` (default: today_pacific()) is injectable for tests."""
    today = today or today_pacific()
    if apply and apply_expired(today):
        print(EXPIRED_LINE, file=out)
        return 2
    if apply and not no_broadcast_sent_yet:
        print(REFUSE_LINE, file=out)
        return 2
    if apply and markers is None:
        raise ValueError('--apply needs a marker writer (FirestoreMarkers)')
    if apply_expired(today):
        print(EXPIRED_NOTE, file=out)
    topic_id = _find_topic(client)
    if topic_id is None:
        print(f"topic {LIST['topic']!r} does not exist; no opt-outs to stamp", file=out)
    contacts = client.list_contacts()
    subscriptions = load_subscriptions(client, topic_id, auth_users, contacts)
    cands = plan_stamps(auth_users, profiles, contacts, subscriptions, exclude=exclude)

    stamped = failures = 0
    for c in cands:
        label, note = ('STAMP' if apply else 'WOULD_STAMP'), ''
        if not c.has_profile:
            label, note = 'FAIL', 'no profile doc users/{uid}; not stamped'.format(uid=c.uid)
        elif apply:
            try:
                markers.mark(c.uid, c.email, source=STAMP_SOURCE)
            except MarkerError as e:
                label, note = 'FAIL', str(e)
        if label == 'FAIL':
            failures += 1
        else:
            stamped += 1
        choice = c.choice + ('' if c.verified else ', unverified')
        line = f'{label:<11} {c.uid:<30} {c.email:<40} {choice}'
        print(f'{line}  {note}' if note else line, file=out)

    mode = 'APPLY' if apply else 'DRY-RUN'
    done = 'stamped' if apply else 'would be stamped'
    print(f'\n{mode}: {len(cands)} candidates; {stamped} {done}; {failures} failures', file=out)
    return 1 if failures else 0


def main(argv=None, today: Optional[date] = None) -> int:
    today = today or today_pacific()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--apply', action='store_true',
                    help='write the opt-out marker docs in resendSyncMarkers (default: dry-run)')
    ap.add_argument('--no-broadcast-sent-yet', action='store_true',
                    help='required with --apply: you assert no Resend Broadcast has ever been sent from this account')
    ap.add_argument('--exclude-file', metavar='PATH',
                    help='file of emails (any case) and/or uids (exact case) to skip, one per line, '
                         'kept outside the repo (same as the sync)')
    args = ap.parse_args(argv)
    if args.apply and apply_expired(today):
        print(EXPIRED_LINE, file=sys.stderr)
        return 2
    if args.apply and not args.no_broadcast_sent_yet:
        print(REFUSE_LINE, file=sys.stderr)
        return 2
    key = os.environ.get('RESEND_API_KEY')
    if not key:
        sys.exit('RESEND_API_KEY is not set. Run via: op run --env-file=.env.tpl -- python3 '
                 'tools/stamp_resend_opt_out_markers.py')
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path.')
    return run(ResendClient(key), load_auth_users(), load_profiles(), args.apply,
               no_broadcast_sent_yet=args.no_broadcast_sent_yet,
               exclude=load_exclude_file(args.exclude_file),
               markers=FirestoreMarkers() if args.apply else None, today=today)


if __name__ == '__main__':
    sys.exit(main())
