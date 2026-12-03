#!/usr/bin/env python3
"""
Seed the `publishers` collection with the slugs a stranger must not claim
(bundle redesign, #680 deploy order step 2).

A chart's canonical id is `publisher/song-id`. `publishers/{slug}` holds
`{ uid, displayName, claimedAt }`; firestore.rules makes it create-only and
first come, first served, with no reserved names. The slugs we care about are
written here with the Admin SDK, after the rules are deployed and before the
frontend that offers the claim field ships. Dry-run by default; --apply writes.
Repeatable: a slug already seeded to the same uid is SKIP-exists.

    --project ID              target Firebase project, required: jazz-picker
                              (prod) or musicforge-staging. No default: the two
                              projects hold different accounts and uids.
    --owner SLUG=UID          give SLUG to this account (repeatable)
    --reserve SLUG            hold SLUG for nobody (repeatable): its uid is the
                              sentinel 'reserved', which no account has, so no
                              one can claim the slug or export under it
    --display-name SLUG=NAME  displayName for SLUG (repeatable). Default: the
                              account's Auth display name, else the slug.
    --overwrite               rewrite a doc held by a different uid, or by the
                              same uid under a different displayName (the Admin
                              SDK can; clients cannot)
    --apply                   perform the writes (default: print the plan only)

The dry run is where a uid gets checked: every row prints the Auth account
behind it (name, email, sign-in provider), so a swapped or wrong-project uid
shows before anything is written.

A refusal on any row stops every write, so the collection is never left half
seeded by a bad command line:
    TAKEN              the slug exists under a different uid (--overwrite)
    REFUSE-no-account  the --owner uid has no Auth account in this project (a
                       prod uid pasted into a staging run, or the reverse)
    REFUSE-has-slug    the uid would hold two slugs. One slug per account is a
                       client check (getMyPublisher reads one doc by uid), so a
                       second doc makes that account's publisher ambiguous.

Moving an account to a new slug is one run that frees the old one:
`--owner eb=UID --reserve eric --overwrite`.

Auth: a service-account JSON for the target project, from
GOOGLE_APPLICATION_CREDENTIALS or --credentials.

    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json python3 tools/seed_publishers.py --project musicforge-staging --owner nico=UID --reserve eric --reserve musicforge
    ... --apply
"""
import argparse
import os
import re
import sys
from datetime import datetime, timezone

COLLECTION = 'publishers'
RESERVED_UID = 'reserved'

# Same grammar as firestore.rules `match /publishers/{slug}` and the web's
# services/publishers.ts.
SLUG_RE = re.compile(r'[a-z0-9][a-z0-9-]{0,31}')
DISPLAY_NAME_MAX = 100

CREATE, OVERWRITE, SKIP_EXISTS = 'CREATE', 'OVERWRITE', 'SKIP-exists'
TAKEN, REFUSE_NO_ACCOUNT, REFUSE_HAS_SLUG = 'TAKEN', 'REFUSE-no-account', 'REFUSE-has-slug'
WRITES = (CREATE, OVERWRITE)
REFUSALS = (TAKEN, REFUSE_NO_ACCOUNT, REFUSE_HAS_SLUG)


# --- command-line values

def parse_slug(slug):
    if not SLUG_RE.fullmatch(slug):
        raise argparse.ArgumentTypeError(
            f'{slug!r}: lowercase letters, digits and hyphens, at most 32, starting with a letter or digit')
    return slug


def parse_owner(spec):
    slug, sep, uid = spec.partition('=')
    if not sep or not uid:
        raise argparse.ArgumentTypeError(f'{spec!r}: expected SLUG=UID')
    return parse_slug(slug), uid


def parse_display_name(spec):
    slug, sep, name = spec.partition('=')
    if not sep or not name.strip():
        raise argparse.ArgumentTypeError(f'{spec!r}: expected SLUG=NAME')
    if len(name) > DISPLAY_NAME_MAX:
        raise argparse.ArgumentTypeError(f'{slug}: display name is over {DISPLAY_NAME_MAX} characters')
    return parse_slug(slug), name


# --- planning

def plan_rows(db, owners, reserved, *, display_names=None, lookup=None, overwrite=False, now=None):
    """([(slug, action, uid, body)], {slug: (account, note)}) in command-line
    order. Reads the collection once. `lookup(uid)` returns
    {'displayName', 'who'} for an Auth account, None when there is none; with
    no lookup the account checks are skipped."""
    display_names = display_names or {}
    now = now or datetime.now(timezone.utc)
    wanted = list(owners) + [(slug, RESERVED_UID) for slug in reserved]
    slugs = [slug for slug, _uid in wanted]
    twice = sorted({s for s in slugs if slugs.count(s) > 1})
    if twice:
        raise ValueError(f'slug named twice: {", ".join(twice)}')
    stray = sorted(set(display_names) - set(slugs))
    if stray:
        raise ValueError(f'--display-name for a slug not being seeded: {", ".join(stray)}')

    accounts = {}

    def account_of(uid):
        if uid not in accounts:
            accounts[uid] = lookup(uid) if lookup and uid != RESERVED_UID else None
        return accounts[uid]

    def describe(uid):
        if uid == RESERVED_UID:
            return '(reserved, no account)'
        if not lookup:
            return ''
        return (account_of(uid) or {}).get('who') or '(no such account)'

    held = {snap.id: snap.to_dict() or {} for snap in db.collection(COLLECTION).stream()}
    rows, notes = [], {}
    for slug, uid in wanted:
        name = display_names.get(slug) or (account_of(uid) or {}).get('displayName') or slug
        body = {'uid': uid, 'displayName': name, 'claimedAt': now}
        existing = held.get(slug)
        note = ''
        if lookup and uid != RESERVED_UID and account_of(uid) is None:
            action = REFUSE_NO_ACCOUNT
            note = 'no Auth account with this uid in this project'
        elif existing is None:
            action = CREATE
        elif existing.get('uid') != uid:
            action = OVERWRITE if overwrite else TAKEN
            note = f"{'replaces' if overwrite else 'held by'} {existing.get('uid')}: {describe(existing.get('uid'))}"
        elif overwrite and existing.get('displayName') != name:
            action = OVERWRITE
            note = f"displayName was {existing.get('displayName')!r}"
        else:
            action = SKIP_EXISTS
        rows.append((slug, action, uid, body))
        notes[slug] = (describe(uid), note)

    # One slug per account, judged on the collection as this run would leave it.
    after = {slug: doc.get('uid') for slug, doc in held.items()}
    after.update({slug: uid for slug, action, uid, _body in rows if action in WRITES})
    for i, (slug, action, uid, body) in enumerate(rows):
        others = sorted(s for s, u in after.items() if u == uid and s != slug)
        if action in WRITES and uid != RESERVED_UID and others:
            rows[i] = (slug, REFUSE_HAS_SLUG, uid, body)
            notes[slug] = (notes[slug][0], f"this uid would also hold: {', '.join(others)}")
    return rows, notes


def execute(db, rows):
    """Writes the CREATE and OVERWRITE rows. A CREATE uses create(), so a claim
    made after the plan was read raises instead of being replaced."""
    written = 0
    for slug, action, _uid, body in rows:
        ref = db.collection(COLLECTION).document(slug)
        if action == CREATE:
            ref.create(body)
        elif action == OVERWRITE:
            ref.set(body)
        else:
            continue
        written += 1
    return written


def run(db, owners, reserved, *, display_names=None, lookup=None, overwrite=False,
        apply=False, now=None, out=sys.stdout):
    """Plan, print the table, and write when apply and nothing is refused.
    Returns the rows."""
    rows, notes = plan_rows(db, owners, reserved, display_names=display_names, lookup=lookup,
                            overwrite=overwrite, now=now)

    w_slug = max([len(r[0]) for r in rows] + [len('slug')])
    w_uid = max([len(r[2]) for r in rows] + [len('uid')])
    w_name = max([len(r[3]['displayName']) for r in rows] + [len('displayName')])
    print(f"{'slug':<{w_slug}}  {'action':<17}  {'uid':<{w_uid}}  {'displayName':<{w_name}}  account", file=out)
    for slug, action, uid, body in rows:
        account, note = notes[slug]
        print(f"{slug:<{w_slug}}  {action:<17}  {uid:<{w_uid}}  {body['displayName']:<{w_name}}  {account}", file=out)
        if note:
            print(f"{'':<{w_slug}}  {note}", file=out)

    refused = sum(1 for r in rows if r[1] in REFUSALS)
    to_write = sum(1 for r in rows if r[1] in WRITES)
    skipped = sum(1 for r in rows if r[1] == SKIP_EXISTS)
    if refused:
        outcome = 'nothing written' if apply else '--apply would write nothing'
        print(f'\nREFUSED: {refused} of {len(rows)} slugs, {outcome}. Fix the command and re-run.', file=out)
    elif apply:
        written = execute(db, rows)
        print(f'\nAPPLY: {written} docs written to {COLLECTION}, {skipped} skipped', file=out)
    else:
        print(f'\nDRY-RUN: {to_write} docs to write to {COLLECTION}, {skipped} skipped '
              f'(re-run with --apply)', file=out)
    return rows


# --- firebase wiring (not exercised by tests)

def get_clients(project, credentials_path):
    import firebase_admin
    from firebase_admin import auth, credentials, firestore
    app = firebase_admin.initialize_app(credentials.Certificate(credentials_path), {'projectId': project})

    def lookup(uid):
        try:
            user = auth.get_user(uid, app=app)
        except auth.UserNotFoundError:
            return None
        providers = ', '.join(p.provider_id for p in user.provider_data) or 'no provider'
        who = ' '.join(x for x in (user.display_name, f'<{user.email}>' if user.email else None) if x)
        return {'displayName': user.display_name, 'who': f"{who or '(no name)'} [{providers}]"}

    return firestore.client(app=app), lookup


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', required=True,
                    help='target Firebase project: jazz-picker (prod) or musicforge-staging')
    ap.add_argument('--credentials', default=os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'),
                    help='service-account JSON for the project (default $GOOGLE_APPLICATION_CREDENTIALS)')
    ap.add_argument('--owner', dest='owners', action='append', type=parse_owner, default=[], metavar='SLUG=UID',
                    help='give SLUG to this account (repeatable)')
    ap.add_argument('--reserve', dest='reserved', action='append', type=parse_slug, default=[], metavar='SLUG',
                    help='hold SLUG for nobody (repeatable)')
    ap.add_argument('--display-name', dest='display_names', action='append', type=parse_display_name, default=[],
                    metavar='SLUG=NAME', help='displayName for SLUG (default: the Auth display name, else the slug)')
    ap.add_argument('--overwrite', action='store_true', help='rewrite a doc held by a different uid or displayName')
    ap.add_argument('--apply', action='store_true', help='perform the writes (default: dry-run)')
    args = ap.parse_args()

    if not args.owners and not args.reserved:
        ap.error('nothing to seed: give --owner SLUG=UID and/or --reserve SLUG')
    if not args.credentials:
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS (or --credentials) to a service-account JSON path.')

    db, lookup = get_clients(args.project, args.credentials)
    print(f"{'APPLY' if args.apply else 'DRY-RUN'}: {args.project}/{COLLECTION}\n")
    try:
        rows = run(db, args.owners, args.reserved, display_names=dict(args.display_names), lookup=lookup,
                   overwrite=args.overwrite, apply=args.apply)
    except ValueError as e:
        ap.error(str(e))
    sys.exit(1 if any(action in REFUSALS for _slug, action, _uid, _body in rows) else 0)


if __name__ == '__main__':
    main()
