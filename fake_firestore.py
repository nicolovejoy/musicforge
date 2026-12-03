"""In-memory Firestore stand-in for band_ops tests. Supports:
collection(name).document(id).get()/set()/create()/update()/delete()/collection(sub),
collection(name).where(field, '==' | 'array_contains', value).stream()/limit(n),
collection.stream(), batch set/update/delete, transaction set/update/delete,
and the ArrayUnion/ArrayRemove/SERVER_TIMESTAMP
sentinels. Nothing else. Calls that reach the network in the real SDK take
(and ignore) its retry= and timeout= keywords, which the backend always
passes (#632, outbound_timeouts.py)."""
from datetime import datetime, timezone
from copy import deepcopy
from firebase_admin import firestore as fb
from google.api_core.exceptions import AlreadyExists, NotFound


def _array_values(v):
    # firebase-admin 7.5.0's ArrayUnion/ArrayRemove expose the list via
    # `.values`; fall back to `_values` only when `.values` is absent.
    values = getattr(v, 'values', None)
    if values is None:
        values = getattr(v, '_values', None)
    return values if values is not None else []


def _matches(data, field, op, value):
    """One where() clause against one document.

    `array_contains` mirrors the real SDK: it matches only when the field IS
    an array and one of its elements equals `value` (map elements compare by
    deep equality, which is `==` on the decoded dicts). A missing field, a
    scalar field, or a doc where the value only appears nested inside an
    element does NOT match — and, unlike `==`, an array field is never
    matched whole.
    """
    actual = data.get(field)
    if op == 'array_contains':
        return isinstance(actual, list) and any(e == value for e in actual)
    return actual == value


class _Snap:
    def __init__(self, ref, data):
        self.reference = ref; self.id = ref.id; self._data = data
    @property
    def exists(self): return self._data is not None
    def to_dict(self): return dict(self._data) if self._data is not None else None
    def get(self, key):
        # Mirrors google.cloud.firestore_v1.base_document.DocumentSnapshot.get:
        # a missing document returns None, but a missing field on an existing
        # doc raises KeyError, rather than returning None like dict.get.
        if self._data is None:
            return None
        if key not in self._data:
            raise KeyError(f'{key!r} is not contained in the data')
        return self._data[key]

class _DocRef:
    def __init__(self, store, path):
        self._store = store; self.path = path; self.id = path.split('/')[-1]
    def get(self, transaction=None, retry=None, timeout=None): return _Snap(self, self._store.docs.get(self.path))
    def set(self, data, merge=False, retry=None, timeout=None):
        base = self._store.docs.get(self.path, {}) if merge else {}
        self._store.docs[self.path] = self._store._resolve(base, data)
    def create(self, data):
        if self.path in self._store.docs:
            raise AlreadyExists(self.path)
        self.set(data)
    def update(self, data, retry=None, timeout=None):
        if self.path not in self._store.docs: raise NotFound(self.path)
        self._store.docs[self.path] = self._store._resolve(self._store.docs[self.path], data)
    def delete(self, retry=None, timeout=None): self._store.docs.pop(self.path, None)
    def collection(self, name): return _ColRef(self._store, f'{self.path}/{name}')

class _ColRef:
    def __init__(self, store, path, filters=None, cap=None):
        self._store = store; self.path = path; self._filters = filters or []; self._cap = cap
    def document(self, doc_id=None):
        if doc_id is None:
            self._store.next_id += 1
            doc_id = f'auto{self._store.next_id}'
        return _DocRef(self._store, f'{self.path}/{doc_id}')
    def where(self, field, op, value):
        assert op in ('==', 'array_contains'), f'unsupported operator {op!r}'
        return _ColRef(self._store, self.path, self._filters + [(field, op, value)], self._cap)
    def limit(self, n): return _ColRef(self._store, self.path, self._filters, n)
    def stream(self, transaction=None, retry=None, timeout=None):
        out = []
        for path, data in list(self._store.docs.items()):
            if path.rsplit('/', 1)[0] != self.path: continue
            if all(_matches(data, f, op, v) for f, op, v in self._filters):
                out.append(_Snap(_DocRef(self._store, path), data))
        return out[:self._cap] if self._cap else out
    def add(self, data, retry=None, timeout=None):
        ref = self.document(); ref.set(data); return None, ref

class _Batch:
    """set (plain or merging), update and delete, applied at commit. update on
    a missing doc raises NotFound at commit, as the SDK's batch does. Not SDK
    evidence beyond that."""
    def __init__(self, store):
        self._store = store
        self._ops = []

    def set(self, ref, data, merge=False):
        self._ops.append(('set', ref.path, data, merge))

    def update(self, ref, data):
        self._ops.append(('update', ref.path, data, False))

    def delete(self, ref):
        self._ops.append(('delete', ref.path, None, False))

    def commit(self, retry=None, timeout=None):
        staged = deepcopy(self._store.docs)
        for op, path, data, merge in self._ops:
            if op == 'delete':
                staged.pop(path, None)
            elif op == 'update':
                if path not in staged:
                    raise NotFound(path)
                staged[path] = self._store._resolve(staged[path], data)
            else:
                staged[path] = self._store._resolve(staged.get(path, {}) if merge else {}, data)
        self._store.docs = staged


class _Transaction:
    """Decorator-compatible staging only; no locks/retries/isolation simulation.

    Concurrency correctness belongs to the emulator suites —
    test_band_unshare_emulator.py and test_band_ops_emulator.py — not this fake.
    """
    _max_attempts = 1
    _read_only = False
    _id = b'fake-transaction'

    def __init__(self, store):
        self._store = store
        self._pending = []

    def _clean_up(self): self._pending.clear()
    def _begin(self, retry_id=None): pass
    def _rollback(self): self._pending.clear()
    def set(self, ref, data, merge=False): self._pending.append(lambda: ref.set(data, merge=merge))
    def update(self, ref, data): self._pending.append(lambda: ref.update(data))
    def delete(self, ref): self._pending.append(ref.delete)

    def _commit(self):
        before = deepcopy(self._store.docs)
        try:
            for write in self._pending:
                write()
        except Exception:
            self._store.docs = before
            raise


class FakeFirestore:
    def __init__(self): self.docs = {}; self.next_id = 0
    def collection(self, name): return _ColRef(self, name)
    def batch(self): return _Batch(self)
    def transaction(self): return _Transaction(self)
    def _resolve(self, existing, patch):
        out = dict(existing)
        for k, v in patch.items():
            if v is fb.SERVER_TIMESTAMP: out[k] = datetime.now(timezone.utc)
            elif isinstance(v, fb.ArrayUnion): out[k] = list(dict.fromkeys(list(out.get(k, [])) + list(_array_values(v))))
            elif isinstance(v, fb.ArrayRemove): out[k] = [x for x in out.get(k, []) if x not in _array_values(v)]
            elif v is fb.DELETE_FIELD: out.pop(k, None)
            else: out[k] = v
        return out
