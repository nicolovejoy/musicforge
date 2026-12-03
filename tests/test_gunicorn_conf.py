"""gunicorn.conf.py: a client write that stops being acknowledged fails fast and names its route (#846).

Under gthread a client socket is plain blocking with no timeout, so a response
write to a peer that stops acknowledging sits in sendall until the kernel gives
up (about 15 minutes). Four of those filled one worker on 2026-10-29 and half
of all requests hung behind it. These tests pin the write deadline on the
listening socket, that accepted connections inherit it (Linux only, which is
where CI and Fly run), and the EVENT line that names the stalled route.
"""
import errno
import importlib.util
import io
import socket
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

REPO = Path(__file__).resolve().parent.parent

_spec = importlib.util.spec_from_file_location('gunicorn_conf', REPO / 'gunicorn.conf.py')
conf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(conf)


class Settings(unittest.TestCase):
    def test_server_shape_is_unchanged(self):
        self.assertEqual(conf.bind, '0.0.0.0:5001')
        self.assertEqual(conf.worker_class, 'gthread')
        self.assertEqual((conf.workers, conf.threads, conf.timeout), (2, 4, 120))

    def test_access_log_goes_to_stdout(self):
        self.assertEqual(conf.accesslog, '-')

    def test_access_log_names_the_route_and_never_a_query_string(self):
        # %(r)s is the request line and %(q)s the query: the Drive callback
        # carries ?code=&state= and the band lookup ?code=. %(f)s is the referer.
        self.assertEqual(conf.access_log_format, 'ACCESS %(m)s %(U)s %(s)s %(b)s %(M)sms "%(a)s"')
        for atom in ('%(r)s', '%(q)s', '%(f)s', '%(h)s'):
            self.assertNotIn(atom, conf.access_log_format)

    def test_gunicorn_is_pinned(self):
        # The write-failure event relies on gthread internals; a bump must be deliberate.
        self.assertIn('gunicorn==26.2.0', (REPO / 'requirements.txt').read_text().splitlines())

    def test_dockerfile_ships_and_uses_the_config(self):
        dockerfile = (REPO / 'Dockerfile').read_text()
        self.assertIn('COPY gunicorn.conf.py .', dockerfile)
        self.assertIn('CMD ["gunicorn", "-c", "gunicorn.conf.py", "app:app"]', dockerfile)


class WriteDeadline(unittest.TestCase):
    def test_every_listener_gets_the_deadline(self):
        listeners = [MagicMock(), MagicMock()]
        worker = SimpleNamespace(sockets=listeners, log=MagicMock())
        with patch.object(conf.socket, 'TCP_USER_TIMEOUT', 18, create=True):
            conf.post_worker_init(worker)
        for listener in listeners:
            listener.setsockopt.assert_called_once_with(
                socket.IPPROTO_TCP, 18, conf.CLIENT_WRITE_DEADLINE_MS)

    def test_a_platform_without_the_option_warns_and_serves(self):
        listener = MagicMock()
        worker = SimpleNamespace(sockets=[listener], log=MagicMock())
        with patch.object(conf, 'socket', SimpleNamespace(IPPROTO_TCP=socket.IPPROTO_TCP)):
            conf.post_worker_init(worker)
        listener.setsockopt.assert_not_called()
        worker.log.warning.assert_called_once()

    @unittest.skipUnless(sys.platform.startswith('linux'), 'TCP_USER_TIMEOUT is Linux-only')
    def test_an_accepted_connection_inherits_the_deadline(self):
        listener = socket.socket()
        self.addCleanup(listener.close)
        listener.bind(('127.0.0.1', 0))
        listener.listen()
        conf.post_worker_init(SimpleNamespace(sockets=[listener], log=MagicMock()))
        client = socket.create_connection(listener.getsockname())
        self.addCleanup(client.close)
        accepted, _ = listener.accept()
        self.addCleanup(accepted.close)
        self.assertEqual(
            accepted.getsockopt(socket.IPPROTO_TCP, socket.TCP_USER_TIMEOUT),
            conf.CLIENT_WRITE_DEADLINE_MS)


def _request(path='/api/v2/generate', method='POST'):
    req = SimpleNamespace(path=path, method=method)
    conf.pre_request(MagicMock(), req)
    return req


class WriteFailureEvent(unittest.TestCase):
    def _post_request(self, req, raising=None):
        resp = SimpleNamespace(status_code=200, sent=65536, response_length=412000)
        out = io.StringIO()
        with redirect_stdout(out):
            if raising is None:
                conf.post_request(MagicMock(), req, {}, resp)
            else:
                # gunicorn calls post_request from a finally block, so the
                # failed write is still propagating when the hook runs.
                try:
                    try:
                        raise raising
                    finally:
                        conf.post_request(MagicMock(), req, {}, resp)
                except OSError:
                    pass
        return out.getvalue()

    def test_a_timed_out_write_logs_its_route(self):
        line = self._post_request(_request(), TimeoutError(errno.ETIMEDOUT, 'Connection timed out'))
        self.assertTrue(line.startswith('EVENT response_write_failed {'), line)
        for fragment in ('"method": "POST"', '"path": "/api/v2/generate"', '"status": 200',
                         f'"errno": {errno.ETIMEDOUT}', '"sent": 65536', '"length": 412000', '"seconds": '):
            self.assertIn(fragment, line)

    def test_a_completed_request_logs_nothing(self):
        self.assertEqual(self._post_request(_request()), '')

    def test_a_client_hanging_up_logs_nothing(self):
        # gunicorn itself treats these as routine (debug level); so do we.
        for exc in (BrokenPipeError(errno.EPIPE, 'pipe'), ConnectionResetError(errno.ECONNRESET, 'reset'),
                    OSError(errno.ENOTCONN, 'not connected')):
            self.assertEqual(self._post_request(_request(), exc), '')

    def test_a_request_that_never_reached_pre_request_still_logs(self):
        line = self._post_request(SimpleNamespace(path='/x', method='GET'),
                                  TimeoutError(errno.ETIMEDOUT, 'Connection timed out'))
        self.assertIn('"seconds": null', line)


if __name__ == '__main__':
    unittest.main()
