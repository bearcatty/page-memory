"""Loopback-only local candidate; production installation requires separate approval."""
import argparse
from collections import OrderedDict, deque
import json
import mimetypes
from pathlib import Path
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit
from .store import Store, Rejected
from . import ops
from .proxy import Attribution, load_token

MAX_BODY = 16384


class LimitedServer(ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, address, store, site=None, origins=(), credentials=None, progress_file=None, proxy_token_file=None):
        self.store, self.site = store, Path(site).resolve() if site else None
        if self.site and store.directory.is_relative_to(self.site):
            raise ValueError('Private data must be outside the static site')
        if credentials and self.site and Path(credentials).resolve().is_relative_to(self.site):
            raise ValueError('Credentials must be outside the static site')
        if progress_file and self.site and Path(progress_file).resolve().is_relative_to(self.site):
            raise ValueError('Progress snapshot must be outside the static site')
        if proxy_token_file and self.site and Path(proxy_token_file).resolve().is_relative_to(self.site):
            raise ValueError("Proxy token must be outside the static site")
        self.attribution = Attribution(load_token(proxy_token_file) if proxy_token_file else None)
        self.progress_file = progress_file
        self.operators = ops.Operators(credentials) if credentials else None
        self.origins = {f'http://127.0.0.1:{address[1]}', f'http://localhost:{address[1]}', *origins}
        self.slots = threading.BoundedSemaphore(16)
        self.rate_lock = threading.Lock(); self.rates = OrderedDict(); self.total = deque()
        self.last_purge = time.monotonic()
        super().__init__(address, Handler)
        # Port zero is useful for isolated integration tests.
        self.origins.update({f'http://127.0.0.1:{self.server_port}', f'http://localhost:{self.server_port}'})

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            request.close(); return
        try: super().process_request(request, address)
        except BaseException:
            self.slots.release(); raise

    def process_request_thread(self, request, address):
        try: super().process_request_thread(request, address)
        finally: self.slots.release()

    def allow(self, peer, route):
        now = time.monotonic(); limit = 5 if route.endswith('/feedback') or route == 'ops-login' else 30
        with self.rate_lock:
            while self.total and self.total[0] <= now - 60: self.total.popleft()
            key = (self.attribution.bucket(peer), route); entries = self.rates.pop(key, deque())
            while entries and entries[0] <= now - 60: entries.popleft()
            self.rates[key] = entries
            while len(self.rates) > 2048: self.rates.popitem(last=False)
            if len(entries) >= limit or len(self.total) >= 120: return False
            entries.append(now); self.total.append(now); return True

    def service_actions(self):
        if time.monotonic() - self.last_purge > 60:
            try: self.store.purge()
            except sqlite3.Error: pass  # Never emit records/PII in error logs.
            self.last_purge = time.monotonic()


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup(); self.connection.settimeout(5)

    def log_message(self, *args): pass

    def respond(self, status, value, extra=None):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        for key, value in {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': str(len(body)), **(extra or {})}.items(): self.send_header(key, value)
        origin = self.headers.get('Origin')
        if origin in self.server.origins:
            self.send_header('Access-Control-Allow-Origin', origin); self.send_header('Vary', 'Origin')
        self.end_headers(); self.wfile.write(body)

    def error(self, code, status=422):
        self.respond(status, {'ok': False, 'error': {'code': code, 'retryable': status in {429, 503}}}, {'Retry-After': '60'} if status == 429 else None)

    def valid_host(self):
        return self.headers.get('Host') in {f'127.0.0.1:{self.server.server_port}', f'localhost:{self.server.server_port}'}

    def proxy_client(self):
        try: return self.server.attribution.client(self.client_address[0], self.headers)
        except ValueError:
            self.error("proxy_denied", 403)
            return None

    def do_OPTIONS(self):
        if not self.valid_host(): return self.error('host_denied', 403)
        if self.headers.get('Origin') not in self.server.origins: return self.error('origin_denied', 403)
        if self.proxy_client() is None: return
        self.respond(200, {'ok': True}, {'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600'})

    def do_POST(self):
        if not self.valid_host(): return self.error('host_denied', 403)
        if self.path.startswith('/ops'):
            try: return ops.handle(self, post=True)
            except (sqlite3.Error, OSError): return self.error('unavailable', 503)
        routes = {'/api/v1/feedback': self.server.store.feedback, '/api/v1/events': self.server.store.events, '/api/v1/download-clicks': self.server.store.click}
        if self.path not in routes: return self.error('not_found', 404)
        origin = self.headers.get('Origin')
        if origin is not None and origin not in self.server.origins: return self.error('origin_denied', 403)
        peer = self.proxy_client()
        if peer is None: return
        if not self.server.allow(peer, self.path): return self.error('rate_limited', 429)
        if self.headers.get('Transfer-Encoding') or self.headers.get('Content-Type', '').split(';')[0].lower() != 'application/json': return self.error('json_required', 415)
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= MAX_BODY: return self.error('body_limit', 413)
            raw = self.rfile.read(length)
            if len(raw) != length: return self.error('incomplete_body', 400)
            # Duplicate JSON keys are ambiguous; reject instead of last-key-wins.
            def pairs(items):
                out = {}
                for key, value in items:
                    if key in out: raise Rejected('invalid_json', 400)
                    out[key] = value
                return out
            data = json.loads(raw, object_pairs_hook=pairs)
            status, result = routes[self.path](data)
        except Rejected as error: return self.error(error.code, error.status)
        except (UnicodeError, ValueError, RecursionError): return self.error('invalid_json', 400)
        except (sqlite3.Error, OSError): return self.error('unavailable', 503)
        self.respond(status, result)

    def do_GET(self):
        if not self.valid_host(): return self.error('host_denied', 403)
        if self.path.startswith('/ops'):
            try: return ops.handle(self)
            except (sqlite3.Error, OSError): return self.error('unavailable', 503)
        if self.path.startswith('/api/') or not self.server.site: return self.error('not_found', 404)
        requested = unquote(urlsplit(self.path).path)
        if any(part.startswith('.') or part in {'_headers', 'deploy-manifest.json'} for part in Path(requested).parts): return self.error('not_found', 404)
        path = (self.server.site / requested.lstrip('/')).resolve()
        if not path.is_relative_to(self.server.site): return self.error('not_found', 404)
        if path.is_dir(): path /= 'index.html'
        if not path.is_file(): return self.error('not_found', 404)
        body = path.read_bytes(); self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(path)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(len(body))); self.send_header('Cache-Control', 'no-cache, no-transform'); self.send_header('X-Content-Type-Options', 'nosniff')
        headers_file = self.server.site / '_headers'
        if headers_file.is_file():
            for line in headers_file.read_text().splitlines():
                if line.strip().startswith('Content-Security-Policy: '): self.send_header('Content-Security-Policy', line.strip().split(': ', 1)[1])
        self.end_headers(); self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--data-dir', required=True); parser.add_argument('--site-dir'); parser.add_argument('--port', type=int, default=8787); parser.add_argument('--origin', action='append', default=[]); parser.add_argument('--credentials'); parser.add_argument('--progress-file'); parser.add_argument('--proxy-token-file')
    args = parser.parse_args()
    if args.site_dir and Path(args.data_dir).resolve().is_relative_to(Path(args.site_dir).resolve()):
        parser.error('Private data must be outside the static site')
    with LimitedServer(('127.0.0.1', args.port), Store(args.data_dir), args.site_dir, args.origin, args.credentials, args.progress_file, args.proxy_token_file) as server:
        print(f'Local candidate on 127.0.0.1:{server.server_port}; production not enabled', flush=True)
        server.serve_forever()


if __name__ == '__main__': main()
