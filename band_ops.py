"""
Cross-user band operations (#427 step 4). These run in the backend with the
Admin SDK because each one writes data the caller does not own (another
member's profile, everyone's setlists). Authority is the band doc's ownerId
— never the caller's own member doc (#428/#429).

Every function takes a Firestore client `db` (the real one in app.py, a
FakeFirestore in tests), raises BandOpError(status, message) for anything the
HTTP layer should turn into a 4xx, and writes an auditLog entry on success.
auditLog is top-level so entries outlive the band.
"""
import re
import unicodedata
from datetime import datetime, timezone
from firebase_admin import firestore as fb
from google.api_core.exceptions import NotFound
from outbound_timeouts import FIRESTORE_READ, FIRESTORE_STREAM, FIRESTORE_WRITE

MAX_BAND_NAME_LENGTH = 100

# #420: how many derived codes create_band tries before it gives up with a
# 503. Kept at the ten attempts the random three-word slugs had.
MAX_CODE_ATTEMPTS = 10
BAND_CODE_MIN = 4
BAND_CODE_MAX = 6
_CODE_PAD = '1234'
_APOSTROPHES = re.compile(r"['\u2018\u2019\u02bc]")
_NOT_ALNUM = re.compile(r'[^a-z0-9]+')


class BandOpError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def _iso(value):
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    return None


def band_to_json(band_id, data):
    return {
        'id': band_id,
        'name': data.get('name'),
        'code': data.get('code'),
        'ownerId': data.get('ownerId') or None,
        'createdAt': _iso(data.get('createdAt')),
        'updatedAt': _iso(data.get('updatedAt')),
    }


def _audit(db, band_id, action, actor_uid, target_id, metadata=None):
    try:
        db.collection('auditLog').add({
            'groupId': band_id, 'action': action, 'actorId': actor_uid, 'targetId': target_id,
            'timestamp': fb.SERVER_TIMESTAMP, 'metadata': metadata or {},
        }, **FIRESTORE_WRITE)
    except Exception as error:
        print(f"⚠️  audit write failed for band {band_id}, action {action}: {error}", flush=True)


def group_share(band_id):
    """The share entry a group gets under the bands/setlists rethink (#560):
    `shares` is a list of {'kind': 'group'|'user'|'link', 'id': str}."""
    return {'kind': 'group', 'id': band_id}


def setlists_for_band_unshare(db, band_id):
    """Build the one set used by both preview and delete.

    Native rows carry the exact group share in `shares`; legacy rows may have
    only the scalar `groupId` mirror until the merge-day migration. Query both
    shapes and deduplicate by document id.
    """
    setlists = {}
    collection = db.collection('setlists')
    for snap in collection.where('shares', 'array_contains', group_share(band_id)).stream(**FIRESTORE_STREAM):
        setlists[snap.id] = snap
    for snap in collection.where('groupId', '==', band_id).stream(**FIRESTORE_STREAM):
        setlists[snap.id] = snap
    return [setlists[setlist_id] for setlist_id in sorted(setlists)]


def _load_owned_band(db, band_id, actor_uid, allow_disbanded=False, transaction=None):
    ref = db.collection('groups').document(band_id)
    snap = ref.get(transaction=transaction, **FIRESTORE_READ)
    if not snap.exists:
        raise BandOpError(404, 'Band not found')
    data = snap.to_dict() or {}
    if not data.get('ownerId'):
        raise BandOpError(409, 'This band has no recorded owner yet')
    if data['ownerId'] != actor_uid:
        raise BandOpError(403, "Only the band's owner can do that")
    if data.get('disbandedAt') and not allow_disbanded:
        raise BandOpError(409, 'This band is being deleted')
    return ref, data


def unshare_preview(db, band_id, actor_uid):
    """Return the authoritative set of setlists affected by group deletion."""
    _load_owned_band(db, band_id, actor_uid, allow_disbanded=True)
    rows = []
    for snap in setlists_for_band_unshare(db, band_id):
        data = snap.to_dict() or {}
        rows.append({
            'id': snap.id,
            'title': data.get('name') or 'Untitled setlist',
            'ownerId': data.get('ownerId') or '',
        })
    rows.sort(key=lambda row: (row['title'].casefold(), row['id']))
    return {'count': len(rows), 'setlists': rows}


def _remove_member(db, ref, band_id, uid, transaction=None):
    try:
        user_ref = db.collection('users').document(uid)
        update = {'groups': fb.ArrayRemove([band_id]), 'updatedAt': fb.SERVER_TIMESTAMP}
        profile = user_ref.get(transaction=transaction, **FIRESTORE_READ)
        if profile.exists and (profile.to_dict() or {}).get('lastUsedGroupId') == band_id:
            update['lastUsedGroupId'] = fb.DELETE_FIELD
        if profile.exists:
            if transaction is None:
                user_ref.update(update, **FIRESTORE_WRITE)
            else:
                transaction.update(user_ref, update)
    except NotFound:
        pass  # stale membership with no profile doc — still remove the member doc
    member_ref = ref.collection('members').document(uid)
    if transaction is None:
        member_ref.delete(**FIRESTORE_WRITE)
    else:
        transaction.delete(member_ref)


def leave_band(db, band_id, actor_uid):
    ref = db.collection('groups').document(band_id)

    @fb.transactional
    def leave(transaction):
        snap = ref.get(transaction=transaction, **FIRESTORE_READ)
        if not snap.exists:
            raise BandOpError(404, 'Band not found')
        band = snap.to_dict() or {}
        if not ref.collection('members').document(actor_uid).get(transaction=transaction, **FIRESTORE_READ).exists:
            raise BandOpError(404, 'Not a member of this band')
        if band.get('disbandedAt'):
            raise BandOpError(409, 'This band is being deleted')
        if band.get('ownerId') == actor_uid:
            if len(list(ref.collection('members').limit(2).stream(transaction=transaction, **FIRESTORE_STREAM))) > 1:
                raise BandOpError(400, 'Transfer ownership to another member before leaving.')
            raise BandOpError(400, 'Delete the band instead — you are its only member.')
        _remove_member(db, ref, band_id, actor_uid, transaction=transaction)

    leave(db.transaction())
    _audit(db, band_id, 'member_left', actor_uid, actor_uid)
    return {'removed': actor_uid}


def evict_member(db, band_id, actor_uid, target_uid):
    @fb.transactional
    def evict(transaction):
        ref, band = _load_owned_band(db, band_id, actor_uid, transaction=transaction)
        if target_uid == band['ownerId']:
            raise BandOpError(400, "The band's owner cannot be removed — transfer ownership first")
        if not ref.collection('members').document(target_uid).get(transaction=transaction, **FIRESTORE_READ).exists:
            raise BandOpError(404, 'That person is not a member of this band')
        _remove_member(db, ref, band_id, target_uid, transaction=transaction)

    evict(db.transaction())
    _audit(db, band_id, 'member_evicted', actor_uid, target_uid)
    print(f"🪓 band {band_id}: evicted {target_uid} by {actor_uid}", flush=True)
    return {'removed': target_uid}


def transfer_ownership(db, band_id, actor_uid, to_uid):
    @fb.transactional
    def transfer(transaction):
        ref, _ = _load_owned_band(db, band_id, actor_uid, transaction=transaction)
        if to_uid == actor_uid:
            raise BandOpError(400, 'You already own this band')
        target = ref.collection('members').document(to_uid)
        if not target.get(transaction=transaction, **FIRESTORE_READ).exists:
            raise BandOpError(400, 'The new owner must already be a member')
        transaction.update(ref, {'ownerId': to_uid, 'updatedAt': fb.SERVER_TIMESTAMP})
        transaction.update(target, {'role': 'admin'})

    transfer(db.transaction())
    _audit(db, band_id, 'ownership_transferred', actor_uid, to_uid, {'from': actor_uid})
    print(f"👑 band {band_id}: ownership {actor_uid} -> {to_uid}", flush=True)
    return {'ownerId': to_uid}


@fb.transactional
def _strip_mirrored_group_share(transaction, ref, band_id):
    """Reorder a surviving group share using a fresh, transactional read."""
    snap = ref.get(transaction=transaction, **FIRESTORE_READ)
    if not snap.exists:
        return
    data = snap.to_dict() or {}
    update = {}
    shares = data.get('shares')
    remaining = []
    if isinstance(shares, list):
        remaining = [share for share in shares if share != group_share(band_id)]
        if remaining != shares:
            update['shares'] = fb.ArrayRemove([group_share(band_id)])
    if data.get('groupId') == band_id:
        next_group = next((share for share in remaining
                           if isinstance(share, dict) and share.get('kind') == 'group'), None)
        if next_group:
            update['shares'] = [next_group] + [share for share in remaining if share is not next_group]
            update['groupId'] = next_group.get('id')
        else:
            update['groupId'] = fb.DELETE_FIELD
    if update:
        transaction.update(ref, update)


def disband_band(db, band_id, actor_uid):
    """Resumably delete a group without deleting any setlists.

    `disbandedAt` is written first. The exact preview set is then persisted on
    the group before any setlist mutation, so a retry can retain the complete
    audit trail after earlier rows have already stopped matching the queries.
    Each setlist loses only this group's share and repairs `groupId` to the
    first remaining group share, or removes the mirror when none remains.
    Members, live sessions, and the group document are removed last.
    """
    ref, band = _load_owned_band(db, band_id, actor_uid, allow_disbanded=True)
    resumed = bool(band.get('disbandedAt'))
    if not resumed:
        ref.update({'disbandedAt': fb.SERVER_TIMESTAMP, 'updatedAt': fb.SERVER_TIMESTAMP}, **FIRESTORE_WRITE)

    affected = setlists_for_band_unshare(db, band_id)
    cumulative_ids = sorted(set(band.get('unshareSetlistIds') or []) | {snap.id for snap in affected})
    if cumulative_ids != sorted(band.get('unshareSetlistIds') or []):
        # These ids land on the group doc, which the band's members can read
        # (`/groups` reads are members-only, #429 step 5) for the seconds
        # between this write and the group's deletion. Ids only, no titles
        # or contents, and reading a setlist still needs its own grant.
        ref.update({'unshareSetlistIds': cumulative_ids, 'updatedAt': fb.SERVER_TIMESTAMP}, **FIRESTORE_WRITE)

    for snap in affected:
        data = snap.to_dict() or {}
        if data.get('groupId') == band_id:
            _strip_mirrored_group_share(db.transaction(), snap.reference, band_id)
        else:
            # The stream is stale by the time we write. Remove only this
            # group's share so another owner's concurrent additions survive.
            snap.reference.update({'shares': fb.ArrayRemove([group_share(band_id)])}, **FIRESTORE_WRITE)

    members = [m.id for m in ref.collection('members').stream(**FIRESTORE_STREAM)]
    for uid in members:
        _remove_member(db, ref, band_id, uid)

    for s in ref.collection('session').stream(**FIRESTORE_STREAM):
        s.reference.delete(**FIRESTORE_WRITE)

    _audit(db, band_id, 'band_disbanded', actor_uid, band_id, {
        'name': band.get('name'), 'memberCount': len(members),
        'sharesStrippedCount': len(cumulative_ids),
        'sharesStrippedIds': cumulative_ids,
    })
    ref.delete(**FIRESTORE_WRITE)
    print(f"🗑️  band {band_id} disbanded by {actor_uid}: {len(members)} members, "
          f"0 setlists deleted, {len(cumulative_ids)} shares stripped, resumed={resumed}", flush=True)
    return {'bandId': band_id, 'membersRemoved': len(members), 'setlistsDeleted': 0,
            'sharesStripped': len(cumulative_ids), 'resumed': resumed}


def _normalize_code(code):
    return (code or '').strip().lower()


def _find_band_by_code(db, code):
    code = _normalize_code(code)
    if not code:
        return None
    for snap in db.collection('groups').where('code', '==', code).limit(1).stream(**FIRESTORE_STREAM):
        return snap
    return None


def lookup_band(db, code):
    snap = _find_band_by_code(db, code)
    return band_to_json(snap.id, snap.to_dict() or {}) if snap else None


def band_code_base(name):
    """The join code a band name asks for, before any conflict (#420).

    Returns 4 to 6 characters, lowercase ASCII letters and digits only. Rules,
    applied in order:

    1. Fold to ASCII: NFKD-decompose, drop the combining marks, drop whatever
       is still not ASCII ("Ólafur" -> "olafur", "Бэнд" -> ""). Lowercase.
    2. Delete apostrophes (', U+2018, U+2019, U+02BC) so "Ólafur's" stays one
       word, then split into words on every run of characters that is not a
       letter or digit. Digits count as letters from here on.
    3. If the first word is "the" and another word follows, drop it
       ("The Mellowtones" -> "mellowtones"; "The" alone stays "the").
    4. If the first word has 4 or more characters, the base is its first 6
       ("Swing Kings" -> "swing", "server buzz" -> "server",
       "Eric & Nico" -> "eric").
    5. Otherwise, if there are several words and their initials number 4 to
       6, the base is the initials ("Big Red Machine Band" -> "brmb").
    6. Otherwise, if all the words together have 4 or more characters, the
       base is the first 4 of them run together ("Sun Band" -> "sunb",
       "The Big Red Machine" -> "bigr").
    7. Otherwise pad what there is to 4 with the digits 1, 2, 3, 4 in order
       ("A B" -> "ab12", "The" -> "the1", a name of only punctuation or with
       no ASCII letters at all -> "1234").
    """
    folded = unicodedata.normalize('NFKD', name or '')
    folded = ''.join(ch for ch in folded if not unicodedata.combining(ch))
    folded = folded.encode('ascii', 'ignore').decode('ascii').lower()
    words = [w for w in _NOT_ALNUM.split(_APOSTROPHES.sub('', folded)) if w]
    if len(words) > 1 and words[0] == 'the':
        words = words[1:]
    letters = ''.join(words)
    if words and len(words[0]) >= BAND_CODE_MIN:
        return words[0][:BAND_CODE_MAX]
    initials = ''.join(w[0] for w in words)
    if len(words) > 1 and BAND_CODE_MIN <= len(initials) <= BAND_CODE_MAX:
        return initials
    if len(letters) >= BAND_CODE_MIN:
        return letters[:BAND_CODE_MIN]
    return letters + _CODE_PAD[:BAND_CODE_MIN - len(letters)]


def band_code_candidates(name):
    """Every code create_band may assign for `name`, in the order it tries
    them (#420): the base from band_code_base, then the base with 2 to 9
    appended, then 10 to 99, each time trimming the base from the right so
    the code stays at 6 characters or fewer ("swing", "swing2" ... "swing9",
    "swin10" ... "swin99"). A trimmed candidate that repeats an earlier one
    is skipped. create_band tries only the first MAX_CODE_ATTEMPTS.
    """
    base = band_code_base(name)
    candidates = [base]
    for n in range(2, 100):
        suffix = str(n)
        code = base[:BAND_CODE_MAX - len(suffix)] + suffix
        if code not in candidates:
            candidates.append(code)
    return candidates


def create_band(db, name, uid):
    if not isinstance(name, str) or not name.strip():
        raise BandOpError(400, 'name is required')
    name = name.strip()
    if len(name) > MAX_BAND_NAME_LENGTH:
        raise BandOpError(400, f'name must be {MAX_BAND_NAME_LENGTH} characters or fewer')
    for code in band_code_candidates(name)[:MAX_CODE_ATTEMPTS]:
        if not _find_band_by_code(db, code):
            break
    else:
        raise BandOpError(503, 'Failed to generate unique band code')

    ref = db.collection('groups').document()
    batch = db.batch()
    batch.set(ref, {
        'name': name, 'code': code, 'ownerId': uid,
        'createdAt': fb.SERVER_TIMESTAMP, 'updatedAt': fb.SERVER_TIMESTAMP,
    })
    batch.set(ref.collection('members').document(uid), {
        'role': 'admin', 'joinedAt': fb.SERVER_TIMESTAMP,
    })
    batch.set(db.collection('users').document(uid), {
        'groups': fb.ArrayUnion([ref.id]), 'lastUsedGroupId': ref.id,
        'updatedAt': fb.SERVER_TIMESTAMP,
    }, merge=True)
    batch.commit(**FIRESTORE_WRITE)
    _audit(db, ref.id, 'member_joined', uid, uid, {'role': 'admin', 'isCreator': True})
    return {'band': band_to_json(ref.id, ref.get(**FIRESTORE_READ).to_dict() or {})}


def join_band(db, code, uid):
    snap = _find_band_by_code(db, code)
    if not snap:
        raise BandOpError(404, 'Band not found')
    band = snap.to_dict() or {}
    if band.get('disbandedAt'):
        raise BandOpError(409, 'This band is being deleted')
    member_ref = snap.reference.collection('members').document(uid)
    profile_ref = db.collection('users').document(uid)
    if member_ref.get(**FIRESTORE_READ).exists:
        # #664: an earlier join may have written the member doc and stalled
        # before the profile, leaving the group off users/{uid}.groups. Repair
        # it here so the retry (which the join UIs read as success) heals it.
        profile_ref.set({'groups': fb.ArrayUnion([snap.id]), 'updatedAt': fb.SERVER_TIMESTAMP}, merge=True,
                        **FIRESTORE_WRITE)
        raise BandOpError(409, 'Already a member of this band')
    batch = db.batch()
    batch.set(member_ref, {'role': 'member', 'joinedAt': fb.SERVER_TIMESTAMP, 'grantedBy': 'join-code'})
    batch.set(profile_ref, {
        'groups': fb.ArrayUnion([snap.id]), 'lastUsedGroupId': snap.id, 'updatedAt': fb.SERVER_TIMESTAMP,
    }, merge=True)
    batch.commit(**FIRESTORE_WRITE)
    _audit(db, snap.id, 'member_joined', uid, uid, {'via': 'endpoint'})
    print(f"🎟️  band {snap.id}: {uid} joined by code", flush=True)
    return {'band': band_to_json(snap.id, band), 'alreadyMember': False}
