"""Offline maintenance only: bounded encrypted backups and restore into a NEW directory."""
import argparse
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
from . import deletions, progress
from .lifecycle import atomic_private, data_lock
from .store import Store

LIMIT = 300 * 1024 * 1024
LEDGER_LIMIT = 32 * 1024 * 1024
REQUIRED = {'data/feedback.sqlite3', 'data/metrics.sqlite3', 'data/instance.key', 'data/deletion-ledger.json'}
OPTIONAL = {'private-config/operators.json', 'private-config/progress.json'}


def digest(path):
    with open(path, 'rb') as file: return hashlib.file_digest(file, 'sha256').hexdigest()


def private(path, directory=False):
    path = Path(path)
    if path.is_symlink() or not (path.is_dir() if directory else path.is_file()) or path.stat().st_mode & 0o077:
        raise ValueError('private_path_required')
    return path.resolve()


def checked_json(path, maximum=LEDGER_LIMIT):
    path = private(path)
    if path.stat().st_size > maximum: raise ValueError('size_limit')
    return json.loads(path.read_text())


def now(): return dt.datetime.now(dt.timezone.utc)


def gpg(home, args, source=None, output=None):
    home = private(home, True)
    command = ['gpg', '--no-options', '--homedir', str(home), '--batch', '--no-tty', '--no-auto-key-retrieve', '--auto-key-locate', 'clear', *args]
    try:
        result = subprocess.run(command, stdin=source, stdout=output if output is not None else subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60, check=True)
        return result.stdout or b''
    except (OSError, subprocess.SubprocessError):
        raise ValueError('gpg_operation_failed') from None


def export_ledger(directory, output=None):
    directory = private(directory, True)
    with data_lock(directory):
        store = Store(directory)
        with store.connect('feedback') as db: value = deletions.export(db, directory)
        content = json.dumps(value, sort_keys=True).encode()
        if output:
            output = Path(output).absolute()
            private(output.parent, True)
            if output.exists(): raise ValueError('output_exists')
            with open(output, 'xb') as file:
                os.chmod(output, 0o600); file.write(content); file.flush(); os.fsync(file.fileno())
        return {'sha256': hashlib.sha256(content).hexdigest(), 'high_watermark': value['high_watermark'], 'dataset_id': value['dataset_id']}


def validate_config(name, path):
    value = checked_json(path, 16384)
    if name == 'private-config/progress.json':
        if progress.load(path)['state'] != 'connected': raise ValueError('invalid_progress')
    else:
        if type(value) is not dict: raise ValueError('invalid_operators')
        for user, fields in value.items():
            if not user.isascii() or not user.isalnum() or type(fields) is not dict or set(fields) != {'role', 'salt', 'hash'} or fields['role'] not in {'metrics', 'feedback'} or not re.fullmatch('[a-f0-9]{32}', fields['salt']) or not re.fullmatch('[a-f0-9]{128}', fields['hash']): raise ValueError('invalid_operators')


def create(directory, output, home, recipient, credentials=None, progress_file=None):
    directory = private(directory, True)
    output = Path(output).absolute(); private(output.parent, True)
    if output.exists() or output.is_relative_to(directory): raise ValueError('invalid_output')
    if not re.fullmatch(r'[A-Fa-f0-9]{40}|[A-Fa-f0-9]{64}', recipient): raise ValueError('full_fingerprint_required')
    # The encryption host must only have public keys, never the recovery private key.
    secret = gpg(home, ['--with-colons', '--list-secret-keys'])
    if any(line.startswith((b'sec:', b'ssb:')) for line in secret.splitlines()): raise ValueError('public_keyring_required')
    keys = gpg(home, ['--with-colons', '--fingerprint', '--list-keys', recipient])
    if recipient.upper().encode() not in [line.split(b':')[9].upper() for line in keys.splitlines() if line.startswith(b'fpr:')]: raise ValueError('recipient_not_found')
    with tempfile.TemporaryDirectory(prefix='.beta-backup-', dir=output.parent) as scratch:
        root = Path(scratch); (root / 'data').mkdir(mode=0o700)
        created = now().isoformat()
        with data_lock(directory):
            store = Store(directory)
            for name in ['feedback', 'metrics']:
                path = root / 'data' / (name + '.sqlite3')
                path.touch(mode=0o600)
                with store.connect(name) as source:
                    destination = sqlite3.connect(path)
                    try: source.backup(destination)
                    finally: destination.close()
            shutil.copyfile(directory / 'instance.key', root / 'data/instance.key')
            os.chmod(root / 'data/instance.key', 0o600)
            with store.connect('feedback') as db: ledger = deletions.export(db, directory)
            atomic_private(root / 'data/deletion-ledger.json', json.dumps(ledger, sort_keys=True).encode())
        # Encryption, and optional config validation, do not hold the intake lock.
        files = set(REQUIRED)
        for name, source in [('private-config/operators.json', credentials), ('private-config/progress.json', progress_file)]:
            if source:
                validate_config(name, source)
                (root / 'private-config').mkdir(mode=0o700, exist_ok=True)
                shutil.copyfile(source, root / name); os.chmod(root / name, 0o600); files.add(name)
        manifest = {'schema_version': 1, 'created_at': created, 'dataset_id': ledger['dataset_id'], 'deletion_watermark': ledger['high_watermark'], 'files': {name: {'size': (root / name).stat().st_size, 'sha256': digest(root / name)} for name in sorted(files)}}
        if sum(value['size'] for value in manifest['files'].values()) > LIMIT: raise ValueError('size_limit')
        plaintext = root / 'snapshot.tar'
        with tarfile.open(plaintext, 'w') as archive:
            raw = json.dumps(manifest, sort_keys=True).encode(); entry = tarfile.TarInfo('manifest.json'); entry.size = len(raw); entry.mode = 0o600
            archive.addfile(entry, io.BytesIO(raw))
            for name in sorted(files): archive.add(root / name, arcname=name, recursive=False)
        if plaintext.stat().st_size > LIMIT: raise ValueError('size_limit')
        encrypted = root / 'encrypted.gpg'; encrypted.touch(mode=0o600)
        with plaintext.open('rb') as source, encrypted.open('wb') as destination:
            gpg(home, ['--trust-model', 'always', '--compress-algo', 'none', '--recipient', recipient, '--encrypt', '--output', '-'], source, destination)
            destination.flush(); os.fsync(destination.fileno())
        with data_lock(output.parent):
            if output.exists(): raise ValueError('output_exists')
            os.link(encrypted, output)  # Exclusive publication; never overwrite an old archive.
            parent_fd = os.open(output.parent, os.O_RDONLY)
            try: os.fsync(parent_fd)
            finally: os.close(parent_fd)
        return {'sha256': digest(output), 'created_at': created, 'deletion_watermark': ledger['high_watermark'], 'files': len(files), 'scope': 'local encrypted artifact; off-host copy not verified'}


def unpack(plaintext, root):
    with tarfile.open(plaintext, 'r:') as archive:
        members = archive.getmembers(); names = [entry.name for entry in members]
        if len(names) != len(set(names)) or len(names) > 7 or not set(names) <= REQUIRED | OPTIONAL | {'manifest.json'} or not REQUIRED | {'manifest.json'} <= set(names): raise ValueError('invalid_archive_members')
        if any(not entry.isfile() or entry.size < 0 for entry in members) or sum(entry.size for entry in members) > LIMIT: raise ValueError('invalid_archive_members')
        entry = archive.getmember('manifest.json')
        if entry.size > 16384: raise ValueError('invalid_manifest')
        manifest = json.load(archive.extractfile(entry))
        if type(manifest) is not dict or set(manifest) != {'schema_version', 'created_at', 'dataset_id', 'deletion_watermark', 'files'} or type(manifest['schema_version']) is not int or manifest['schema_version'] != 1 or type(manifest['deletion_watermark']) is not int or manifest['deletion_watermark'] < 0 or type(manifest['files']) is not dict or set(manifest['files']) != set(names) - {'manifest.json'}: raise ValueError('invalid_manifest')
        created = dt.datetime.fromisoformat(manifest['created_at'])
        if created.tzinfo is None or not now() - dt.timedelta(days=35) <= created <= now() + dt.timedelta(minutes=5): raise ValueError('backup_expired_or_future')
        for entry in members:
            if entry.name == 'manifest.json': continue
            details = manifest['files'][entry.name]
            if type(details) is not dict or set(details) != {'size', 'sha256'} or type(details['size']) is not int or details['size'] != entry.size: raise ValueError('manifest_mismatch')
            path = root / entry.name; path.parent.mkdir(mode=0o700, exist_ok=True)
            with archive.extractfile(entry) as source, path.open('xb') as target:
                os.chmod(path, 0o600); shutil.copyfileobj(source, target)
            if digest(path) != details['sha256']: raise ValueError('manifest_mismatch')
        return manifest


def integrity(path):
    db = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
    try:
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]: raise ValueError('sqlite_integrity_failed')
        if db.execute("SELECT 1 FROM sqlite_master WHERE type IN ('trigger','view')").fetchone(): raise ValueError('unexpected_sqlite_schema')
    finally: db.close()


def restore(archive, expected_sha256, home, destination, ledger_path, ledger_sha256):
    archive = private(archive); ledger_path = private(ledger_path)
    destination = Path(destination).absolute(); private(destination.parent, True)
    if destination.exists() or destination.is_symlink(): raise ValueError('destination_must_be_new')
    for value in [expected_sha256, ledger_sha256]:
        if not re.fullmatch('[a-f0-9]{64}', value): raise ValueError('trusted_sha256_required')
    if archive.stat().st_size > LIMIT + 1024 * 1024 or digest(archive) != expected_sha256 or digest(ledger_path) != ledger_sha256: raise ValueError('trusted_digest_mismatch')
    # Snapshot ledger bytes now; do not accept a racing changed checkpoint.
    ledger_raw = ledger_path.read_bytes()
    if len(ledger_raw) > LEDGER_LIMIT or hashlib.sha256(ledger_raw).hexdigest() != ledger_sha256: raise ValueError('trusted_digest_mismatch')
    with tempfile.TemporaryDirectory(prefix='.beta-restore-', dir=destination.parent) as scratch:
        scratch = Path(scratch); plaintext = scratch / 'snapshot.tar'; plaintext.touch(mode=0o600)
        with archive.open('rb') as source, plaintext.open('wb') as target:
            gpg(home, ['--max-output', str(LIMIT), '--decrypt', '--output', '-'], source, target)
        if plaintext.stat().st_size > LIMIT: raise ValueError('size_limit')
        root = scratch / 'candidate'; root.mkdir(mode=0o700)
        manifest = unpack(plaintext, root)
        if len((root / 'data/instance.key').read_bytes()) != 32 or deletions.dataset(root / 'data') != manifest['dataset_id']: raise ValueError('dataset_mismatch')
        latest = deletions.validate(json.loads(ledger_raw), manifest['dataset_id'])
        archived = deletions.validate(checked_json(root / 'data/deletion-ledger.json'), manifest['dataset_id'])
        if archived['high_watermark'] != manifest['deletion_watermark'] or latest['high_watermark'] < archived['high_watermark'] or dt.datetime.fromisoformat(latest['exported_at']) < dt.datetime.fromisoformat(archived['exported_at']): raise ValueError('stale_ledger')
        for name in ['feedback', 'metrics']: integrity(root / 'data' / (name + '.sqlite3'))
        for name in OPTIONAL & manifest['files'].keys(): validate_config(name, root / name)
        store = Store(root / 'data')
        with store.connect('feedback') as db:
            deletions.replay(db, latest)
            db.commit(); deletions.export(db, root / 'data'); db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
        store.purge()  # Never make expired records visible on recovery.
        for name in ['feedback', 'metrics']: integrity(root / 'data' / (name + '.sqlite3'))
        # Flush every staged file and directory before atomic publication.
        for path in root.rglob('*'):
            if path.is_file():
                with path.open('rb') as file: os.fsync(file.fileno())
        for directory in [root / 'data', root / 'private-config', root]:
            if directory.is_dir():
                directory_fd = os.open(directory, os.O_RDONLY)
                try: os.fsync(directory_fd)
                finally: os.close(directory_fd)
        with data_lock(destination.parent):
            if destination.exists() or destination.is_symlink(): raise ValueError('destination_must_be_new')
            os.rename(root, destination)  # No service activation, no existing data overwritten.
            parent_fd = os.open(destination.parent, os.O_RDONLY)
            try: os.fsync(parent_fd)
            finally: os.close(parent_fd)
        return {'ok': True, 'dataset_id': manifest['dataset_id'], 'deletion_watermark': latest['high_watermark'], 'scope': 'new local directory only; no production activation or off-host verification'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    create_parser = sub.add_parser('create'); create_parser.add_argument('--data-dir', required=True); create_parser.add_argument('--output', required=True); create_parser.add_argument('--gpg-home', required=True); create_parser.add_argument('--recipient', required=True); create_parser.add_argument('--credentials'); create_parser.add_argument('--progress-file')
    ledger_parser = sub.add_parser('export-ledger'); ledger_parser.add_argument('--data-dir', required=True); ledger_parser.add_argument('--output', required=True)
    restore_parser = sub.add_parser('restore'); restore_parser.add_argument('--archive', required=True); restore_parser.add_argument('--sha256', required=True); restore_parser.add_argument('--gpg-home', required=True); restore_parser.add_argument('--destination', required=True); restore_parser.add_argument('--ledger', required=True); restore_parser.add_argument('--ledger-sha256', required=True)
    args = parser.parse_args()
    try:
        if args.command == 'create': result = create(args.data_dir, args.output, args.gpg_home, args.recipient, args.credentials, args.progress_file)
        elif args.command == 'export-ledger': result = export_ledger(args.data_dir, args.output)
        else: result = restore(args.archive, args.sha256, args.gpg_home, args.destination, args.ledger, args.ledger_sha256)
    except (ValueError, OSError, sqlite3.Error, tarfile.TarError, TypeError, KeyError):
        parser.exit(1, 'Backup/restore refused; verify private inputs, trusted hashes and current deletion checkpoint. No destination activated.\n')
    print(json.dumps(result))


if __name__ == '__main__': main()
