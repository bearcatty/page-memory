"""PII-free deletion receipts; restored backups require a current external checkpoint."""
import datetime as dt
import hashlib
import json
from pathlib import Path
import uuid
from .lifecycle import atomic_private


def initialize(db):
    db.execute('CREATE TABLE IF NOT EXISTS deletions (seq INTEGER PRIMARY KEY AUTOINCREMENT, feedback_id TEXT UNIQUE NOT NULL, request_id TEXT UNIQUE NOT NULL, deleted_at TEXT NOT NULL)')


def dataset(directory):
    return hashlib.sha256((Path(directory) / 'instance.key').read_bytes()).hexdigest()


def export(db, directory):
    initialize(db)
    rows = db.execute('SELECT seq,feedback_id,request_id,deleted_at FROM deletions ORDER BY seq').fetchall()
    value = {'schema_version': 1, 'dataset_id': dataset(directory), 'exported_at': dt.datetime.now(dt.timezone.utc).isoformat(), 'high_watermark': db.execute("SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='deletions'),0)").fetchone()[0], 'entries': [dict(zip(['seq', 'feedback_id', 'request_id', 'deleted_at'], row)) for row in rows]}
    atomic_private(Path(directory) / 'deletion-ledger.json', json.dumps(value, sort_keys=True).encode())
    return value


def validate(value, expected_dataset):
    if type(value) is not dict or set(value) != {'schema_version', 'dataset_id', 'exported_at', 'high_watermark', 'entries'} or type(value['schema_version']) is not int or value['schema_version'] != 1 or value['dataset_id'] != expected_dataset: raise ValueError('invalid_ledger')
    if type(value['high_watermark']) is not int or value['high_watermark'] < 0 or type(value['entries']) is not list: raise ValueError('invalid_ledger')
    if type(value['exported_at']) is not str: raise ValueError('invalid_ledger')
    exported = dt.datetime.fromisoformat(value['exported_at'])
    if exported.tzinfo is None or exported > dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=5): raise ValueError('invalid_ledger')
    seqs, ids, requests = set(), set(), set()
    for item in value['entries']:
        if type(item) is not dict or set(item) != {'seq', 'feedback_id', 'request_id', 'deleted_at'}: raise ValueError('invalid_ledger')
        if type(item['seq']) is not int or not 0 < item['seq'] <= value['high_watermark'] or item['seq'] in seqs: raise ValueError('invalid_ledger')
        if type(item['feedback_id']) is not str or not item['feedback_id'].startswith('F-'): raise ValueError('invalid_ledger')
        if type(item['request_id']) is not str or type(item['deleted_at']) is not str: raise ValueError('invalid_ledger')
        for name, identifier in [('feedback_id', item['feedback_id'][2:]), ('request_id', item['request_id'])]:
            parsed = uuid.UUID(identifier)
            if parsed.version != 4 or str(parsed) != identifier: raise ValueError('invalid_ledger')
        if item['feedback_id'] in ids or item['request_id'] in requests: raise ValueError('invalid_ledger')
        deleted = dt.datetime.fromisoformat(item['deleted_at'])
        if deleted.tzinfo is None or deleted > exported: raise ValueError('invalid_ledger')
        seqs.add(item['seq']); ids.add(item['feedback_id']); requests.add(item['request_id'])
    return value


def replay(db, value):
    initialize(db)
    db.execute('PRAGMA secure_delete=ON')
    for item in value['entries']:
        old = db.execute('SELECT seq,feedback_id,request_id,deleted_at FROM deletions WHERE seq=? OR feedback_id=? OR request_id=?', (item['seq'], item['feedback_id'], item['request_id'])).fetchall()
        expected = (item['seq'], item['feedback_id'], item['request_id'], item['deleted_at'])
        if any(tuple(row) != expected for row in old): raise ValueError('ledger_conflict')
        db.execute('INSERT OR IGNORE INTO deletions VALUES (?,?,?,?)', expected)
        db.execute('DELETE FROM feedback WHERE id=? OR request_id=?', (item['feedback_id'], item['request_id']))
    # Keep a high watermark even when expired deletion IDs have been pruned.
    row = db.execute("SELECT seq FROM sqlite_sequence WHERE name='deletions'").fetchone()
    if row: db.execute("UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name='deletions'", (value['high_watermark'],))
    else: db.execute("INSERT INTO sqlite_sequence(name,seq) VALUES ('deletions',?)", (value['high_watermark'],))
