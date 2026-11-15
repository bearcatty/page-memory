import json
from email.message import Message
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.request
import urllib.error
import uuid
from beta_service.server import LimitedServer
from beta_service.store import Store
from beta_service.proxy import Attribution, load_token

TOKEN = 'a' * 64

def headers(**values):
    h = Message()
    for k, v in values.items(): h[k.replace('_', '-')] = v
    return h

class ProxyTests(unittest.TestCase):
    def test_no_implicit_forwarding_and_fail_closed_contract(self):
        plain = Attribution()
        self.assertEqual(plain.client('127.0.0.1', headers(X_Forwarded_For='192.0.2.1')), '127.0.0.1')
        with self.assertRaises(ValueError): plain.client('127.0.0.1', headers(X_Shiye_Client_IP='192.0.2.1'))
        proxy = Attribution(TOKEN)
        good = headers(X_Shiye_Proxy_Token=TOKEN, X_Shiye_Client_IP='2001:db8::1')
        self.assertEqual(proxy.client('127.0.0.1', good), '2001:db8::1')
        for peer, h in [('192.0.2.1', good), ('127.0.0.1', Message()), ('127.0.0.1', headers(X_Shiye_Proxy_Token='é', X_Shiye_Client_IP='192.0.2.1'))]:
            with self.assertRaises(ValueError): proxy.client(peer, h)
        for value in ['192.0.2.1, 192.0.2.2', '192.0.2.1:80', 'garbage', 'fe80::1%lo0']:
            with self.assertRaises(ValueError): proxy.client('::1', headers(X_Shiye_Proxy_Token=TOKEN, X_Shiye_Client_IP=value))
        good['X-Shiye-Client-IP'] = '192.0.2.2'
        with self.assertRaises(ValueError): proxy.client('::1', good)
        self.assertNotEqual(proxy.bucket('192.0.2.1'), Attribution(TOKEN).bucket('192.0.2.1'))

    def test_private_token_file_and_http_rate_isolation_origin(self):
        with tempfile.TemporaryDirectory() as directory:
            token = Path(directory) / 'proxy-token'; token.write_text(TOKEN); token.chmod(0o644)
            with self.assertRaises(ValueError): load_token(token)
            token.chmod(0o600)
            server = LimitedServer(('127.0.0.1', 0), Store(Path(directory) / 'data'), origins=['https://shiye.app'], proxy_token_file=token)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            try:
                def request(ip, origin='https://shiye.app', secret=TOKEN, method='POST', external=None):
                    body = json.dumps({'schema_version': 1, 'request_id': str(uuid.uuid4()), 'category': 'problem', 'message': 'Synthetic proxy test'}).encode()
                    h = {'Content-Type': 'application/json', 'Origin': origin, 'X-Shiye-Proxy-Token': secret, 'X-Shiye-Client-IP': ip, **(external or {})}
                    req = urllib.request.Request(f'http://127.0.0.1:{server.server_port}/api/v1/feedback', data=body if method == 'POST' else None, headers=h, method=method)
                    try:
                        with urllib.request.urlopen(req) as res: return res.status
                    except urllib.error.HTTPError as error:
                        error.close(); return error.code
                self.assertEqual(request('192.0.2.1', secret='spoof'), 403)
                self.assertEqual(request('192.0.2.1', origin='https://evil.invalid'), 403)
                self.assertEqual(request('192.0.2.1', origin='https://shiye.app.evil.invalid', method='OPTIONS'), 403)
                self.assertEqual(request('192.0.2.1', method='OPTIONS'), 200)
                for _ in range(5): self.assertEqual(request('192.0.2.1'), 201)
                self.assertEqual(request('192.0.2.1', external={'X-Forwarded-For': '192.0.2.99', 'CF-Connecting-IP': '192.0.2.98'}), 429)
                self.assertEqual(request('192.0.2.2'), 201)
                self.assertNotIn('192.0.2.', repr(server.rates))
                for path in (Path(directory) / 'data').rglob('*'):
                    if path.is_file(): self.assertNotIn(b'192.0.2.', path.read_bytes())
                # Global cap is retained across all independently attributed clients.
                for i in range(114): self.assertTrue(server.allow(f'198.51.100.{i + 1}', '/api/v1/events'))
                self.assertFalse(server.allow('203.0.113.1', '/api/v1/events'))
            finally:
                server.shutdown(); server.server_close(); thread.join()
