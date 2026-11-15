"""Isolated real Caddy -> real intake check; explicit test binary, no installation."""
import argparse
import http.client
import json
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import threading
import time
import uuid
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from beta_service.server import LimitedServer
from beta_service.store import Store

parser = argparse.ArgumentParser(); parser.add_argument('--caddy', required=True); args = parser.parse_args()
binary = str(Path(args.caddy).resolve())
with tempfile.TemporaryDirectory(prefix='shiye-proxy-') as temp:
    directory = Path(temp); token = secrets.token_hex(32)
    token_file = directory / 'token'; token_file.write_text(token); token_file.chmod(0o600)
    server = LimitedServer(('127.0.0.1', 0), Store(directory / 'data'), origins=['https://shiye.app'], proxy_token_file=token_file)
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    with socket.socket() as sock: sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
    template = Path('ops/pb1/Caddyfile.preparation').read_text()
    # Only transport/trust fixture values change: trusted edge is a loopback
    # address and public hostname/port becomes an isolated HTTP listener.
    lines = template.splitlines()
    lines = ['        trusted_proxies static 127.0.0.2/32' if line.strip().startswith('trusted_proxies static ') else line for line in lines]
    config = '\n'.join(lines).replace('shiye.app {', f'http://127.0.0.1:{port} {{').replace('127.0.0.1:8787', f'127.0.0.1:{server.server_port}')
    config = config.replace(f'http://127.0.0.1:{port} {{', f'http://127.0.0.1:{port} {{\n    log {{\n        output file {directory / chr(97)}\n        format json\n    }}')
    config = config.replace('{$SHIYE_PROXY_TOKEN}', token).replace('{\n    servers', '{\n    admin off\n    persist_config off\n    auto_https off\n    servers', 1)
    file = directory / 'Caddyfile'; file.write_text(config); file.chmod(0o600)
    process = subprocess.Popen([binary, 'run', '--config', str(file), '--adapter', 'caddyfile'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    def request(source='127.0.0.1', client='192.0.2.1', route='/api/v1/feedback', origin='https://shiye.app', method='POST'):
        conn = http.client.HTTPConnection('127.0.0.1', port, source_address=(source, 0), timeout=3)
        body = json.dumps({'schema_version': 1, 'request_id': str(uuid.uuid4()), 'category': 'problem', 'message': 'Synthetic chain fixture'})
        headers = {'Content-Type': 'application/json', 'Origin': origin, 'CF-Connecting-IP': client,
                   'X-Forwarded-For': '198.51.100.99', 'Forwarded': 'for=198.51.100.98',
                   'X-Shiye-Proxy-Token': 'forged', 'X-Shiye-Client-IP': '198.51.100.97'}
        conn.request(method, route, body if method == 'POST' else None, headers)
        reply = conn.getresponse(); status = reply.status; reply.read(); conn.close(); return status
    try:
        for _ in range(100):
            if process.poll() is not None: raise RuntimeError('Caddy fixture exited')
            try:
                with socket.create_connection(('127.0.0.1', port), timeout=.1): break
            except OSError: time.sleep(.05)
        else: raise RuntimeError('Caddy fixture did not start')
        # Untrusted external headers cannot create arbitrary buckets or replace token.
        for i in range(5):
            status = request(client=f'192.0.2.{i+1}'); assert status == 201, f'untrusted fixture status {status}'
        assert request(client='192.0.2.200') == 429
        # macOS does not bind arbitrary 127/8 aliases. Restart the isolated
        # fixture with only its actual loopback peer trusted (no OS network edit).
        process.terminate(); process.wait(timeout=5)
        file.write_text(config.replace('trusted_proxies static 127.0.0.2/32', 'trusted_proxies static 127.0.0.1/32'))
        process = subprocess.Popen([binary, 'run', '--config', str(file), '--adapter', 'caddyfile'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            if process.poll() is not None: raise RuntimeError('Trusted Caddy fixture exited')
            try:
                with socket.create_connection(('127.0.0.1', port), timeout=.1): break
            except OSError: time.sleep(.05)
        else: raise RuntimeError('Trusted Caddy fixture did not start')
        # Only a trusted transport edge can supply a different real client.
        for _ in range(5): assert request(source='127.0.0.1', client='203.0.113.1') == 201
        assert request(source='127.0.0.1', client='203.0.113.1') == 429
        assert request(source='127.0.0.1', client='203.0.113.2') == 201
        assert request(source='127.0.0.1', origin='https://shiye.app.evil.invalid') == 403
        assert request(source='127.0.0.1', method='OPTIONS') == 200
        # No request outside /api/v1/ yet: even errors/queries must be skipped.
        assert request(route='/api/v1/feedback?PRIVATE_QUERY_MARKER=1', method='GET') == 404
        assert request(route='/api/v1/unknown?PRIVATE_QUERY_MARKER=1') == 404
        time.sleep(.1)
        access = directory / 'a'
        assert not access.exists() or not access.read_text().strip(), 'API access log leaked'
        # Prove logging was actually enabled with a harmless non-API control.
        assert request(route='/non-api-control', method='GET') == 404
        for _ in range(20):
            if access.exists() and '/non-api-control' in access.read_text(): break
            time.sleep(.05)
        else: raise AssertionError('Access-log control did not appear')
        assert '/api/v1/' not in access.read_text() and 'PRIVATE_QUERY_MARKER' not in access.read_text()
        assert request(route='/ops/login') == 404
        assert request(route='/api/v1/feedback/extra') == 404
        assert request(route='/api/v1/feedback', method='GET') == 404
        for path in (directory / 'data').rglob('*'):
            if path.is_file():
                raw = path.read_bytes()
                for forbidden in (b'203.0.113.', b'198.51.100.', b'192.0.2.', token.encode()): assert forbidden not in raw
        assert '203.0.113.' not in repr(server.rates)
        print('PASS real Caddy chain: strip spoofed headers; untrusted peer cannot split rate bucket; trusted-edge visitors isolated; exact Origin; OPTIONS; no ops/wildcard route; no API access logs even with site logging enabled; no raw IP/token in DB')
    finally:
        process.terminate(); process.wait(timeout=5)
        server.shutdown(); server.server_close(); thread.join()
