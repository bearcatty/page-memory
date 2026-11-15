import http.client
import json
from pathlib import Path
import re
import tempfile
import threading
import time
import unittest
from urllib.parse import urlencode
from unittest.mock import patch
from beta_service.ops import Operators, provision
from beta_service.server import LimitedServer
from beta_service.store import Store

PASSWORD = 'synthetic-test-password-only-1234'


class OperatorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'operators.json'
        provision(self.path, 'counter', 'metrics', PASSWORD)
        provision(self.path, 'reviewer', 'feedback', PASSWORD)
        self.store = Store(Path(self.temp.name) / 'data')
        import uuid
        self.receipt = self.store.feedback({'schema_version': 1, 'request_id': str(uuid.uuid4()), 'category': 'other', 'message': '<script>alert("PII")</script>', 'email': 'private@example.invalid'})[1]['feedback_id']
        self.server = LimitedServer(('127.0.0.1', 0), self.store, credentials=self.path)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close); self.addCleanup(self.server.shutdown)
        self.origin = f'http://127.0.0.1:{self.server.server_port}'

    def request(self, path, data=None, cookie=None, origin=True, host=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
        headers = {}
        if cookie: headers['Cookie'] = cookie
        if origin: headers['Origin'] = self.origin if origin is True else origin
        if host: headers['Host'] = host
        if data is not None: headers['Content-Type'] = 'application/x-www-form-urlencoded'
        try:
            conn.request('POST' if data is not None else 'GET', path, urlencode(data) if data is not None else None, headers)
            res = conn.getresponse(); return res.status, dict(res.headers), res.read().decode()
        finally: conn.close()

    def login(self, user):
        status, headers, _ = self.request('/ops/login', {'username': user, 'password': PASSWORD})
        self.assertEqual(status, 303)
        cookie = headers['Set-Cookie']
        for option in ['HttpOnly', 'SameSite=Strict', 'Path=/ops']: self.assertIn(option, cookie)
        return cookie.split(';')[0]

    def test_auth_role_separation_and_escape(self):
        for route in ['/ops', '/ops/metrics', '/ops/feedback']:
            self.assertEqual(self.request(route)[0], 401)
        counter = self.login('counter')
        status, headers, body = self.request('/ops/metrics', cookie=counter)
        self.assertEqual(status, 200); self.assertNotIn('private@example.invalid', body)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertIn("frame-ancestors 'none'", headers['Content-Security-Policy'])
        self.assertEqual(self.request('/ops/feedback', cookie=counter)[0], 403)
        reviewer = self.login('reviewer')
        self.assertEqual(self.request('/ops/metrics', cookie=reviewer)[0], 403)
        status, _, body = self.request('/ops/feedback', cookie=reviewer)
        self.assertEqual(status, 200); self.assertIn('private@example.invalid', body)
        self.assertNotIn('<script>', body); self.assertIn('&lt;script&gt;', body)

    def test_csrf_status_delete_and_logout(self):
        reviewer = self.login('reviewer')
        body = self.request('/ops/feedback', cookie=reviewer)[2]
        csrf = re.search('name="csrf" value="([^"]+)"', body)[1]
        update = {'csrf': csrf, 'id': self.receipt, 'status': 'resolved'}
        self.assertEqual(self.request('/ops/status', update, reviewer, origin=False)[0], 403)
        self.assertEqual(self.request('/ops/status', update, reviewer, origin='https://evil.invalid')[0], 403)
        self.assertEqual(self.request('/ops/status', {**update, 'csrf': 'wrong'}, reviewer)[0], 403)
        self.assertEqual(self.request('/ops/status', {**update, 'status': ''}, reviewer)[0], 422)
        self.assertIn(self.receipt, self.request('/ops/feedback', cookie=reviewer)[2])
        self.assertEqual(self.request('/ops/status', update, reviewer)[0], 303)
        self.assertIn('resolved', self.request('/ops/feedback', cookie=reviewer)[2])
        deletion = {'csrf': csrf, 'id': self.receipt, 'confirm': 'delete'}
        self.assertEqual(self.request('/ops/delete', deletion, reviewer)[0], 303)
        self.assertNotIn('private@example.invalid', self.request('/ops/feedback', cookie=reviewer)[2])
        self.assertEqual(self.request('/ops/logout', {'csrf': csrf}, reviewer)[0], 303)
        self.assertEqual(self.request('/ops/feedback', cookie=reviewer)[0], 401)

    def test_login_limits_host_cookie_and_expiry(self):
        data = {'username': 'unknown', 'password': PASSWORD}
        self.assertEqual(self.request('/ops/login', data, origin=False)[0], 403)
        self.assertEqual(self.request('/ops/login', host='evil.invalid')[0], 403)
        for _ in range(5): self.assertEqual(self.request('/ops/login', data)[0], 401)
        self.assertEqual(self.request('/ops/login', data)[0], 429)
        ops = Operators(self.path); token = ops.login('counter', PASSWORD)
        self.assertIsNotNone(ops.session('shiye_ops=' + token)[1])
        ops.sessions[token]['seen'] = time.monotonic() - 1801
        self.assertIsNone(ops.session('shiye_ops=' + token)[1])
        token = ops.login('counter', PASSWORD)
        ops.sessions[token]['created'] = time.monotonic() - 28801
        self.assertIsNone(ops.session('shiye_ops=' + token)[1])
        token = ops.login('counter', PASSWORD)
        self.assertIsNone(Operators(self.path).session('shiye_ops=' + token)[1])
        self.path.chmod(0o644)
        with self.assertRaises(ValueError): Operators(self.path)

    def test_persistence_failure_cannot_forge_receipt(self):
        import sqlite3
        with patch.object(self.store, 'feedback', side_effect=sqlite3.OperationalError('synthetic disk error')):
            conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
            try:
                conn.request('POST', '/api/v1/feedback', '{}', {'Content-Type': 'application/json'})
                response = conn.getresponse(); body = response.read()
                self.assertEqual(response.status, 503); self.assertNotIn(b'feedback_id', body); self.assertNotIn(b'disk error', body)
            finally: conn.close()

    def test_overview_progress_and_notes_remain_protected(self):
        from beta_service import admin
        from beta_service.store import Store
        for route in ['/ops/overview', '/ops/progress']:
            self.assertEqual(self.request(route)[0], 401)
        reviewer = self.login('reviewer'); counter = self.login('counter')
        body = self.request('/ops/feedback', cookie=reviewer)[2]
        csrf = re.search('name="csrf" value="([^"]+)"', body)[1]
        note = {'id': self.receipt, 'note': '<script>private note</script>', 'csrf': csrf}
        self.assertEqual(self.request('/ops/note', note)[0], 401)
        self.assertEqual(self.request('/ops/note', note, reviewer, origin='https://evil.invalid')[0], 403)
        self.assertEqual(self.request('/ops/note', {**note, 'csrf': ''}, reviewer)[0], 403)
        self.assertEqual(self.request('/ops/note', {**note, 'note': 'x' * 2001}, reviewer)[0], 422)
        counter_body = self.request('/ops/metrics', cookie=counter)[2]
        counter_csrf = re.search('name="csrf" value="([^"]+)"', counter_body)[1]
        self.assertEqual(self.request('/ops/note', {**note, 'csrf': counter_csrf}, counter)[0], 403)
        self.assertEqual(self.request('/ops/note', {**note, 'note': '备' * 2000}, reviewer)[0], 303)
        self.assertEqual(self.request('/ops/note', note, reviewer)[0], 303)
        Store(self.store.directory)  # Open/restart uses the migrated schema without losing the note.
        row = admin.feedback(self.store.directory / 'feedback.sqlite3')['feedback'][0]
        self.assertEqual(row['note'], note['note']); self.assertTrue(row['updated_at'])
        body = self.request('/ops/feedback', cookie=reviewer)[2]
        self.assertIn('&lt;script&gt;private note', body); self.assertNotIn('<script>', body)
        status, _, body = self.request('/ops/overview', cookie=counter)
        self.assertEqual(status, 200); self.assertNotIn('private@example.invalid', body); self.assertNotIn('private note', body)
        self.assertIn('未连接', body); self.assertIn('暂无已接收样本', body)
        self.assertIn('未连接', self.request('/ops/progress', cookie=counter)[2])
        summary = admin.overview(self.store.directory)
        self.assertEqual(summary['totals']['pending_feedback'], 1)
        for source in summary['sources']:
            if source['name'] in {'store', 'cloudflare', 'social'}:
                self.assertEqual(source['state'], 'not_connected'); self.assertIsNone(source['last_received_at'])
                self.assertNotIn('count', source)
        self.assertNotIn('private', json.dumps(summary))
