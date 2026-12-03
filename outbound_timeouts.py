"""Deadlines for every outbound Firestore and S3 call (#632).

Why these exist: the API runs gunicorn with `--worker-class gthread`. Under
gthread, `--timeout` is a heartbeat from the worker's main loop, not a limit
on a request: the main loop keeps beating while a request thread sits blocked
on a socket, so gunicorn never kills or replaces that thread. Under the old
sync workers a hung request was killed and the worker respawned after 120 s;
under gthread it holds its thread until the machine is restarted by hand, and
once every thread in a worker is stuck, the requests routed to it (Fly's own
health check included) hang too. So the deadline has to come from each call.

Firestore: the library's default retry keeps going for 60 s (300 s on queries
and batch reads) and retries DeadlineExceeded itself, so passing `timeout=`
alone would not bound a call. Each kwargs set below pairs the timeout with a
retry that has the same overall deadline. Splat it into the call:
`ref.get(**FIRESTORE_READ)`. A call ends within about its timeout, and at
worst about twice it: api-core gives an attempt that starts with under a
second left a fresh full timeout. @transactional takes no timeout, so a
transaction's begin and commit keep the library's 60 s default.

S3: one botocore Config, applied by `make_s3_client`, the only place a boto3
client is built (tools/ included). The AWS SDK is imported only when present,
so band_ops and drive_oauth import without it (the CI emulator job installs
firebase-admin alone).
"""
from types import MappingProxyType

from google.api_core import exceptions as gexc
from google.api_core import retry as gretry

try:
    from botocore.config import Config
    from botocore.exceptions import ConnectTimeoutError, ReadTimeoutError
except ImportError:
    Config = None
    _S3_TIMEOUT_ERRORS = ()
else:
    _S3_TIMEOUT_ERRORS = (ConnectTimeoutError, ReadTimeoutError)

FIRESTORE_READ_TIMEOUT_S = 10.0     # one document get, or get_all of a few
FIRESTORE_WRITE_TIMEOUT_S = 10.0    # set / update / delete / add / batch commit
FIRESTORE_STREAM_TIMEOUT_S = 30.0   # a query stream over a collection

S3_CONNECT_TIMEOUT_S = 5
S3_READ_TIMEOUT_S = 30
S3_MAX_ATTEMPTS = 2  # botocore counts retries after the first try: 3 tries in all


def _retry(timeout, *retryable):
    return gretry.Retry(
        initial=0.1, maximum=timeout, multiplier=1.3,
        predicate=gretry.if_exception_type(*retryable),
        timeout=timeout,
    )


# Retry lists follow the library's defaults for BatchGetDocuments (which
# document.get and get_all use), Commit and RunQuery, in
# google.cloud.firestore_v1 transports/base.py, with two departures:
# - A write never retries DeadlineExceeded (the library agrees): the first
#   attempt may have landed.
# - A stream never retries DeadlineExceeded: Query.stream reopens the query
#   after a mid-stream error its predicate accepts, with a fresh deadline each
#   time, so a stream that stalls after its first documents would never end.
FIRESTORE_READ = MappingProxyType({
    'timeout': FIRESTORE_READ_TIMEOUT_S,
    'retry': _retry(FIRESTORE_READ_TIMEOUT_S, gexc.DeadlineExceeded, gexc.InternalServerError,
                    gexc.ServiceUnavailable),
})
FIRESTORE_WRITE = MappingProxyType({
    'timeout': FIRESTORE_WRITE_TIMEOUT_S,
    'retry': _retry(FIRESTORE_WRITE_TIMEOUT_S, gexc.ResourceExhausted, gexc.ServiceUnavailable),
})
FIRESTORE_STREAM = MappingProxyType({
    'timeout': FIRESTORE_STREAM_TIMEOUT_S,
    'retry': _retry(FIRESTORE_STREAM_TIMEOUT_S, gexc.InternalServerError, gexc.ServiceUnavailable),
})

S3_CONFIG = Config(
    connect_timeout=S3_CONNECT_TIMEOUT_S,
    read_timeout=S3_READ_TIMEOUT_S,
    retries={'max_attempts': S3_MAX_ATTEMPTS},
) if Config else None


def make_s3_client(**kwargs):
    """The one way to build an S3 client: boto3.client('s3') with S3_CONFIG."""
    import boto3
    return boto3.client('s3', config=S3_CONFIG, **kwargs)


# What a request handler sees when one of the deadlines above fires. A
# Firestore retry that runs out of time raises RetryError, not DeadlineExceeded.
OUTBOUND_TIMEOUT_ERRORS = (gexc.DeadlineExceeded, gexc.RetryError) + _S3_TIMEOUT_ERRORS


def outbound_timeout_cause(exc):
    """The deadline error behind `exc`, or None.

    @transactional rolls back when its body or begin fails; after a begin that
    timed out there is no transaction to roll back, so it raises ValueError
    with the RetryError as its context. This digs the timeout back out.
    """
    while exc is not None:
        if isinstance(exc, OUTBOUND_TIMEOUT_ERRORS):
            return exc
        exc = exc.__cause__ or exc.__context__
    return None
