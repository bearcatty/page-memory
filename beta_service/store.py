"""Local beta persistence. No request bodies or client IPs are logged."""
from contextlib import contextmanager
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import uuid
from .lifecycle import data_lock
from . import deletions

VERSIONS = {'0.3.2', '0.4.0'}
EVENTS = {'consent_enabled', 'history_mode_enabled'}
PLATFORMS = {'mac', 'windows', 'linux', 'other'}
RETENTION_DAYS = 90


class Rejected(Exception):
    def __init__(self, code, status=422):
        self.code, self.status = code, status


def fields(value, required, optional=()):
    if type(value) is not dict or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise Rejected('invalid_fields')


def identifier(value):
    try:
        parsed = uuid.UUID(value)
        if type(value) is not str or parsed.version != 4 or str(parsed) != value:
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise Rejected('invalid_id') from None
    return value


def version(value):
    if type(value) is not str or value not in VERSIONS:
        raise Rejected('invalid_version')
    return value


def platform(value):
    if type(value) is not str or value not in PLATFORMS:
        raise Rejected('invalid_platform')
    return value


def schema(value):
    if type(value) is not int or value != 1:
        raise Rejected('invalid_schema')


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class Store:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.directory.chmod(0o700)
        self.lock = data_lock(self.directory)
        with self.lock:
            self._initialize()

    def _initialize(self):
        key_path = self.directory / 'instance.key'
        try:
            fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, 'wb') as file:
                file.write(secrets.token_bytes(32))
        key_path.chmod(0o600)
        self.key = key_path.read_bytes()
        if len(self.key) != 32:
            raise ValueError('Invalid instance key')
        for name in ['feedback', 'metrics']:
            path = self.directory / f'{name}.sqlite3'
            fd = os.open(path, os.O_WRONLY | os.O_CREAT, 0o600)
            os.close(fd); path.chmod(0o600)
        with self.connect('feedback') as db:
            db.execute('CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, payload_hash TEXT NOT NULL, category TEXT NOT NULL, message TEXT NOT NULL, email TEXT, version TEXT, platform TEXT, instance_hash TEXT, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'new\')')
        with self.connect('feedback') as db:
            db.execute('BEGIN IMMEDIATE')
            columns = {row[1] for row in db.execute('PRAGMA table_info(feedback)')}
            if 'note' not in columns: db.execute("ALTER TABLE feedback ADD COLUMN note TEXT NOT NULL DEFAULT ''")
            if 'updated_at' not in columns: db.execute('ALTER TABLE feedback ADD COLUMN updated_at TEXT')
            db.execute('UPDATE feedback SET updated_at=created_at WHERE updated_at IS NULL')
            deletions.initialize(db)
        with self.connect('metrics') as db:
            db.execute('CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY, instance_hash TEXT NOT NULL, name TEXT NOT NULL, version TEXT NOT NULL, platform TEXT, created_at TEXT NOT NULL, payload_hash TEXT NOT NULL, UNIQUE(instance_hash,name))')
            db.execute('CREATE TABLE IF NOT EXISTS clicks (click_id TEXT PRIMARY KEY, version TEXT NOT NULL, created_at TEXT NOT NULL)')
            # Count semantics and acknowledged ID history are separate constraints.
            db.execute('CREATE TABLE IF NOT EXISTS event_receipts (event_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL, created_at TEXT NOT NULL)')
            db.execute('INSERT OR IGNORE INTO event_receipts SELECT event_id,payload_hash,created_at FROM events')
        self.purge()

    @contextmanager
    def connect(self, name):
        with self.lock:
            with self._connection(name) as db:
                yield db

    @contextmanager
    def _connection(self, name):
        db = sqlite3.connect(self.directory / f'{name}.sqlite3', timeout=3)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA journal_mode=WAL')
        try:
            with db:
                yield db
        finally:
            db.close()

    def instance(self, value):
        return hmac.new(self.key, identifier(value).encode(), hashlib.sha256).hexdigest()

    def quota(self):
        if sum(p.stat().st_size for p in self.directory.iterdir() if p.is_file()) >= 256 * 1024 * 1024:
            raise Rejected('capacity', 503)

    def feedback(self, data):
        fields(data, ['schema_version', 'request_id', 'category', 'message'], ['email', 'version', 'platform', 'link_instance', 'instance_id'])
        schema(data['schema_version']); identifier(data['request_id'])
        if type(data['category']) is not str or data['category'] not in {'problem', 'suggestion', 'other'}:
            raise Rejected('invalid_category')
        if type(data['message']) is not str or not 1 <= len(data['message']) <= 4000 or not data['message'].strip() or '\x00' in data['message']:
            raise Rejected('invalid_message')
        clean = {**data, 'message': data['message'].strip()}
        email = data.get('email')
        if email is not None:
            if type(email) is not str or len(email) > 254 or not re.fullmatch(r'[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+', email):
                raise Rejected('invalid_email')
        if 'version' in data: version(data['version'])
        if 'platform' in data: platform(data['platform'])
        linked = 'link_instance' in data or 'instance_id' in data
        if linked and (data.get('link_instance') is not True or 'instance_id' not in data):
            raise Rejected('explicit_link_required')
        linked_hash = self.instance(data['instance_id']) if linked else None
        clean.pop('instance_id', None)
        if linked: clean['instance_hash'] = linked_hash
        hashed = fingerprint(clean)
        with self.lock, self.connect('feedback') as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM deletions WHERE request_id=?', (data['request_id'],)).fetchone():
                raise Rejected('feedback_deleted', 410)
            old = db.execute('SELECT id,payload_hash FROM feedback WHERE request_id=?', (data['request_id'],)).fetchone()
            if old:
                if old['payload_hash'] != hashed: raise Rejected('idempotency_conflict', 409)
                return 200, {'ok': True, 'feedback_id': old['id'], 'duplicate': True}
            self.quota()
            if db.execute('SELECT COUNT(*) FROM feedback').fetchone()[0] >= 10000: raise Rejected('capacity', 503)
            new_id = 'F-' + str(uuid.uuid4())
            db.execute('INSERT INTO feedback (id,request_id,payload_hash,category,message,email,version,platform,instance_hash,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', (new_id, data['request_id'], hashed, data['category'], clean['message'], email, data.get('version'), data.get('platform'), linked_hash, dt.datetime.now(dt.timezone.utc).isoformat()))
            db.execute('UPDATE feedback SET updated_at=created_at WHERE id=?', (new_id,))
        return 201, {'ok': True, 'feedback_id': new_id, 'duplicate': False}

    def events(self, data):
        fields(data, ['schema_version', 'instance_id', 'events']); schema(data['schema_version'])
        instance = self.instance(data['instance_id'])
        if type(data['events']) is not list or not 1 <= len(data['events']) <= 8: raise Rejected('invalid_batch')
        clean = []
        for event in data['events']:
            fields(event, ['event_id', 'name', 'version'], ['platform'])
            identifier(event['event_id']); version(event['version'])
            if type(event['name']) is not str or event['name'] not in EVENTS: raise Rejected('invalid_event')
            if 'platform' in event: platform(event['platform'])
            clean.append((event, fingerprint({'instance_hash': instance, **event})))
        accepted = duplicates = 0
        with self.lock, self.connect('metrics') as db:
            db.execute('BEGIN IMMEDIATE'); self.quota()
            for event, hashed in clean:
                old = db.execute('SELECT payload_hash FROM event_receipts WHERE event_id=?', (event['event_id'],)).fetchone()
                if old and old[0] != hashed: raise Rejected('idempotency_conflict', 409)
                if old:
                    duplicates += 1
                    continue
                if db.execute('SELECT COUNT(*) FROM event_receipts').fetchone()[0] >= 100000: raise Rejected('capacity', 503)
                received = dt.datetime.now(dt.timezone.utc).isoformat()
                cursor = db.execute('INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?,?)', (event['event_id'], instance, event['name'], event['version'], event.get('platform'), received, hashed))
                # Also commit IDs acknowledged as semantic duplicates, atomically.
                db.execute('INSERT INTO event_receipts VALUES (?,?,?)', (event['event_id'], hashed, received))
                if cursor.rowcount: accepted += 1
                else: duplicates += 1
        return 200, {'ok': True, 'accepted': accepted, 'duplicates': duplicates}

    def click(self, data):
        fields(data, ['schema_version', 'click_id', 'version']); schema(data['schema_version']); identifier(data['click_id']); version(data['version'])
        with self.lock, self.connect('metrics') as db:
            db.execute('BEGIN IMMEDIATE'); self.quota()
            old = db.execute('SELECT version FROM clicks WHERE click_id=?', (data['click_id'],)).fetchone()
            if old and old[0] != data['version']: raise Rejected('idempotency_conflict', 409)
            if not old and db.execute('SELECT COUNT(*) FROM clicks').fetchone()[0] >= 100000: raise Rejected('capacity', 503)
            cursor = db.execute('INSERT OR IGNORE INTO clicks VALUES (?,?,?)', (data['click_id'], data['version'], dt.datetime.now(dt.timezone.utc).isoformat()))
        return 200, {'ok': True, 'duplicate': not bool(cursor.rowcount)}

    def purge(self):
        cutoff = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=RETENTION_DAYS)).isoformat()
        with self.lock:
            for name, tables in [('feedback', ['feedback']), ('metrics', ['events', 'clicks', 'event_receipts'])]:
                with self.connect(name) as db:
                    db.execute('PRAGMA secure_delete=ON')
                    for table in tables: db.execute(f'DELETE FROM {table} WHERE created_at < ?', (cutoff,))
                    if name == 'feedback':
                        db.execute('DELETE FROM deletions WHERE deleted_at < ?', (cutoff,))
                    db.commit()
                    if name == 'feedback': deletions.export(db, self.directory)
                    # Scrub deleted SQLite cells; historical backups have separate retention.
                    db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
