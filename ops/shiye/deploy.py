#!/usr/bin/python3
"""Root-owned, forced-command deploy endpoint. Never executes uploaded code."""
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile

BASE = Path('/srv/www/shiye.app')
CONFIG = Path('/etc/caddy/shiye-common.caddy')
RELEASE = re.compile(r'[0-9]{8}T[0-9]{6}Z-[0-9a-f]{40}-[0-9]+-[0-9]+')
MAX_BYTES = 100 * 1024 * 1024


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def unpack(stream, destination):
    # Buffer with a hard limit before parsing; no tar links, devices, or traversal.
    with tempfile.TemporaryFile() as archive:
        size = 0
        while chunk := stream.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_BYTES:
                raise ValueError('Archive exceeds 100 MiB')
            archive.write(chunk)
        archive.seek(0)
        with tarfile.open(fileobj=archive, mode='r:') as tar:
            members = tar.getmembers()
            names = set()
            if len(members) > 10000 or sum(m.size for m in members) > MAX_BYTES:
                raise ValueError('Too many files or expanded archive too large')
            for member in members:
                path = PurePosixPath(member.name)
                if (path.is_absolute() or '..' in path.parts or
                        not (member.isfile() or member.isdir()) or
                        (member.isfile() and (str(path) in names or str(path) == '.'))):
                    raise ValueError('Unsafe archive member')
                names.add(str(path))
            for member in members:
                path = destination / PurePosixPath(member.name)
                if member.isdir():
                    path.mkdir(parents=True, exist_ok=True, mode=0o755)
                else:
                    path.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
                    with tar.extractfile(member) as source, path.open('xb') as target:
                        shutil.copyfileobj(source, target)
                    path.chmod(0o644)
    verify(destination)


def verify(root):
    manifest = json.loads((root / 'deploy-manifest.json').read_text())
    if not isinstance(manifest, dict) or not manifest:
        raise ValueError('Empty manifest')
    actual = {str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()}
    if actual != set(manifest) | {'deploy-manifest.json'}:
        raise ValueError('Manifest file set mismatch')
    for name, expected in manifest.items():
        path = PurePosixPath(name)
        if path.is_absolute() or '..' in path.parts or not re.fullmatch(r'[0-9a-f]{64}', expected):
            raise ValueError('Invalid manifest entry')
        if digest(root / path) != expected:
            raise ValueError(f'Checksum mismatch: {name}')
    for name in ['index.html', '404.html', '_headers', 'download/index.html', 'privacy/index.html']:
        if name not in manifest:
            raise ValueError(f'Required site file missing: {name}')
    return manifest


def render_config(root):
    headers = {}
    lines = (root / '_headers').read_text().splitlines()
    if not lines or lines[0] != '/*':
        raise ValueError('Expected global _headers block')
    for line in lines[1:]:
        name, value = line.strip().split(': ', 1)
        if name not in {'X-Content-Type-Options', 'Referrer-Policy', 'Content-Security-Policy'} or name in headers:
            raise ValueError('Unexpected header')
        if any(ord(c) < 32 for c in value):
            raise ValueError('Invalid header value')
        headers[name] = value
    if set(headers) != {'X-Content-Type-Options', 'Referrer-Policy', 'Content-Security-Policy'}:
        raise ValueError('Missing security header')
    header_lines = '\n'.join(f'        {name} {json.dumps(value)}' for name, value in headers.items())
    # Bind both root and CSP to this exact release in one Caddy reload. The
    # current symlink is for operators; changing it cannot mix old/new policies.
    return f'''(shiye_headers) {{
    header {{
{header_lines}
        -Server
    }}
}}
(shiye_site) {{
    root * {root}
    encode zstd gzip
    import shiye_headers
    # Revalidate unhashed resources and preserve bytes for CSP/integrity checks.
    # Cloudflare otherwise rewrites mailto links and injects email-decode.min.js.
    header Cache-Control "no-cache, no-transform"
    file_server {{
        hide .htaccess _headers deploy-manifest.json
    }}
    handle_errors {{
        import shiye_headers
        @notfound expression {{err.status_code}} == 404
        handle @notfound {{
            rewrite * /404.html
            file_server
        }}
    }}
}}
'''


def atomic_write(path, data):
    temp = path.with_name(path.name + '.deploy-tmp')
    temp.write_bytes(data)
    temp.chmod(0o644)
    temp.replace(path)


def link_current(target):
    temp = BASE / '.current-deploy-tmp'
    temp.unlink(missing_ok=True)
    temp.symlink_to(target)
    temp.replace(BASE / 'current')


def reload_caddy():
    subprocess.run(['caddy', 'validate', '--config', '/etc/caddy/Caddyfile'], check=True)
    subprocess.run(['systemctl', 'reload', 'caddy'], check=True)


def request(path, *, public=False, hostname='shiye.app', scheme='https'):
    args = ['curl', '--silent', '--show-error', '--max-time', '20', '--retry', '2',
            '--retry-delay', '1', '--dump-header', '-', f'{scheme}://{hostname}{path}']
    if not public:
        args += ['--resolve', f'{hostname}:{443 if scheme == "https" else 80}:127.0.0.1', '--noproxy', '*']
    response = subprocess.run(args, check=True, capture_output=True).stdout
    # curl may use HTTP/2 but prints normal CRLF response headers.
    head, body = response.split(b'\r\n\r\n', 1)
    status = int(head.splitlines()[0].split()[1])
    headers = {}
    for line in head.splitlines()[1:]:
        key, value = line.decode().split(':', 1)
        headers[key.lower()] = value.strip()
    return status, headers, body


def health(root, *, public=False):
    # Use GET so a nominal HEAD response cannot conceal broken content.
    for path in ['/', '/download/', '/help/', '/privacy/', '/app/', '/demo/']:
        status, headers, body = request(path, public=public)
        filename = root / path.strip('/') / 'index.html'
        expected_hash, actual_hash = digest(filename), hashlib.sha256(body).hexdigest()
        if status != 200 or actual_hash != expected_hash:
            source = 'Cloudflare' if public else 'origin'
            raise RuntimeError(f'Wrong {source} content: {path} (HTTP {status}; '
                               f'expected SHA256 {expected_hash}, received {actual_hash})')
        directives = {v.strip().lower() for v in headers.get('cache-control', '').split(',')}
        if not {'no-cache', 'no-transform'} <= directives:
            raise RuntimeError(f'Missing cache/integrity directives: {path}')
        expected_csp = next(line.strip().split(': ', 1)[1] for line in (root / '_headers').read_text().splitlines() if line.strip().startswith('Content-Security-Policy:'))
        if headers.get('content-security-policy') != expected_csp:
            raise RuntimeError('Wrong CSP')
    for path in ['/does-not-exist', '/_headers', '/.htaccess', '/deploy-manifest.json']:
        status, headers, _ = request(path, public=public)
        if status != 404 or 'content-security-policy' not in headers:
            raise RuntimeError(f'Broken 404: {path}')
    for path in sorted((root / 'downloads').glob('*.zip')):
        status, headers, body = request('/downloads/' + path.name, public=public)
        if (status != 200 or headers.get('content-type') != 'application/zip' or
                hashlib.sha256(body).hexdigest() != digest(path)):
            raise RuntimeError('Download verification failed')
    for hostname, scheme, expected in [('www.shiye.app', 'https', 301), ('shiye.app', 'http', 308)]:
        status, headers, _ = request('/', public=public, hostname=hostname, scheme=scheme)
        if status != expected or headers.get('location') != 'https://shiye.app/':
            raise RuntimeError('Redirect verification failed')


def activate(root):
    old_config = CONFIG.read_bytes()
    old_target = (BASE / 'current').resolve(strict=True)
    try:
        atomic_write(CONFIG, render_config(root).encode())
        reload_caddy()
        health(root)
        health(root, public=True)
        link_current(root)
    except BaseException:
        # Restore the old policy and content, including on interrupted activation.
        atomic_write(CONFIG, old_config)
        link_current(old_target)
        reload_caddy()
        print(f'ROLLED_BACK {old_target.name}', flush=True)
        raise
    print(f'LIVE {root.name}', flush=True)


def interrupted(signum, frame):
    raise RuntimeError(f'Deployment interrupted by signal {signum}')


def main():
    for signum in [signal.SIGTERM, signal.SIGHUP, signal.SIGINT]:
        signal.signal(signum, interrupted)
    if len(sys.argv) != 2:
        raise ValueError('Expected one forced SSH command')
    parts = sys.argv[1].split()
    if len(parts) != 2 or parts[0] not in {'publish', 'rollback'} or not RELEASE.fullmatch(parts[1]):
        raise ValueError('Only publish/rollback with a valid release ID is allowed')
    operation, release = parts
    os.umask(0o022)
    with open('/run/lock/shiye-deploy.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        root = BASE / 'releases' / release
        if operation == 'publish':
            if root.exists():
                raise ValueError('Release already exists; use a new attempt')
            with tempfile.TemporaryDirectory(prefix='.incoming-', dir=BASE) as staging:
                unpack(sys.stdin.buffer, Path(staging))
                Path(staging).chmod(0o755)
                render_config(Path(staging))  # reject invalid headers before moving
                Path(staging).rename(root)
                # TemporaryDirectory tolerates an already moved staging directory.
        else:
            if not root.is_dir() or root.is_symlink():
                raise ValueError('Unknown release')
            verify(root)
        activate(root)


if __name__ == '__main__':
    main()
