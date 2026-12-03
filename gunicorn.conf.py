"""gunicorn settings for the API, with a deadline on every response write (#846).

gthread (2026-09-24): 2 workers x 4 threads = 8 request slots, so a running
LilyPond compile (subprocess, up to 60s) no longer starves health checks and
API traffic. Per-request shared state must be thread-safe (see
ClientErrorRateLimiter's lock in app.py; native PDF work is capped by
pdf_concurrency.py).
`timeout` does NOT bound a request under gthread: the worker heartbeats from
its main loop, so a hung request thread is never killed; only a wedged event
loop trips the 120s timeout. Per-call timeouts (LilyPond's 60s,
outbound_timeouts.py) bound the outbound side.

The client side had no bound. gthread makes each client socket plain blocking,
so a response write to a peer that stops acknowledging sits in sendall until
the kernel's retransmission timeout, about 15 minutes. On 2026-10-29 four such
writes filled one worker; it kept accepting connections and queueing them
behind its stuck threads, so half of all requests hung while /api/health,
answered by the other worker, stayed green. TCP_USER_TIMEOUT on the listening
socket (accepted connections inherit it on Linux) fails such a write after
CLIENT_WRITE_DEADLINE_MS instead. It counts time with sent data
unacknowledged and, on kernels 5.11 and later, time stuck at a zero receive
window even when the window probes are acknowledged. The peer is fly-proxy,
which can hold the window shut while a slow end client (a large PDF on a bad
iPad link) catches up, so the deadline is generous: two minutes still bounds
the 15-minute stall without cutting a slow but live download.

The access log is on and prints the path only, never the query string (see the
comment at `accesslog`).
"""
import errno
import json
import socket
import sys
import time

bind = '0.0.0.0:5001'
workers = 2
worker_class = 'gthread'
threads = 4
timeout = 120

# Access log, to stdout so `fly logs` carries it. It exists to show which routes
# are still called before they are deleted (#913). The format is method, path
# without the query string, status, bytes, milliseconds and user agent. The
# query string, the referer and the remote address are left out on purpose: the
# Drive OAuth callback carries ?code=&state= and the band lookup ?code=, and
# behind fly-proxy the remote address is the proxy's. Grep `fly logs` for
# `^ACCESS `.
accesslog = '-'
access_log_format = 'ACCESS %(m)s %(U)s %(s)s %(b)s %(M)sms "%(a)s"'

CLIENT_WRITE_DEADLINE_MS = 120_000

# What gunicorn itself treats as a client hanging up (debug level, not an error).
_CLIENT_HANGUPS = (errno.EPIPE, errno.ECONNRESET, errno.ENOTCONN)


def post_worker_init(worker):
    # Set from each worker rather than once in when_ready: a HUP reload builds
    # new listeners without calling when_ready again. The option lives on the
    # shared listening socket, so setting it twice is harmless.
    option = getattr(socket, 'TCP_USER_TIMEOUT', None)
    if option is None:
        worker.log.warning('TCP_USER_TIMEOUT unavailable on this platform; client writes have no deadline')
        return
    for listener in worker.sockets:
        listener.setsockopt(socket.IPPROTO_TCP, option, CLIENT_WRITE_DEADLINE_MS)


def pre_request(worker, req):
    req.started_at = time.monotonic()


def post_request(worker, req, environ, resp):
    # gunicorn calls this from a finally block, so a failed write is still
    # propagating here. Its own "Socket error processing request" traceback
    # never names the route; this line does. Grep: EVENT response_write_failed
    exc = sys.exc_info()[1]
    if not isinstance(exc, OSError) or exc.errno in _CLIENT_HANGUPS:
        return
    started_at = getattr(req, 'started_at', None)
    payload = {
        'event': 'response_write_failed',
        'level': 'warning',
        'method': req.method,
        'path': req.path,
        'status': getattr(resp, 'status_code', None),
        'errno': exc.errno,
        # Bytes gunicorn handed to the socket, the failed chunk included
        # (Response.write counts before it writes); 0 on the sendfile path.
        'sent': getattr(resp, 'sent', None),
        'length': getattr(resp, 'response_length', None),
        'seconds': round(time.monotonic() - started_at, 1) if started_at is not None else None,
    }
    print(f"EVENT response_write_failed {json.dumps(payload, sort_keys=True)}", flush=True)
