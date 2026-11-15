"""OS-protected local CLI; no admin endpoint or frontend credential."""
from contextlib import contextmanager, nullcontext
import argparse
import datetime as dt
import json
from pathlib import Path
import sqlite3
from .lifecycle import data_lock
from . import deletions


@contextmanager
def connection(path, writable=False):
    path = Path(path).resolve(strict=True)
    if path.stat().st_mode & 0o077:
        raise ValueError('Database must be private (0600); do not use a public export')
    with data_lock(path.parent) if writable else nullcontext():
        db = sqlite3.connect(path.as_uri() + ('?mode=rw' if writable else '?mode=ro'), uri=True)
        try:
            with db: yield db
        finally:
            db.close()


def metrics(path):
    with connection(path) as db:
        events = db.execute('SELECT substr(created_at,1,10),version,name,COUNT(*) FROM events GROUP BY 1,2,3 ORDER BY 1,2,3').fetchall()
        clicks = db.execute('SELECT substr(created_at,1,10),version,COUNT(*) FROM clicks GROUP BY 1,2 ORDER BY 1,2').fetchall()
    return {'scope': 'self-reported consenting instances, not people or installations',
            'events': [dict(zip(['date', 'version', 'event', 'instances'], row)) for row in events],
            'download_clicks': [dict(zip(['date', 'version', 'clicks'], row)) for row in clicks]}


def feedback(path, include_contact=False):
    with connection(path) as db:
        db.row_factory = sqlite3.Row
        rows = [dict(row) for row in db.execute('SELECT id,created_at,category,message,version,platform,status,note,updated_at' + (',email,instance_hash' if include_contact else '') + ' FROM feedback ORDER BY created_at DESC LIMIT 100')]
    return {'feedback': rows, 'contact_fields_included': include_contact}


def change(path, feedback_id, status=None):
    with connection(path, writable=True) as db:
        db.execute('PRAGMA secure_delete=ON')
        if status is not None:
            if status not in {'new', 'triaged', 'resolved', 'rejected'}: raise ValueError('Invalid status')
            count = db.execute('UPDATE feedback SET status=?,updated_at=? WHERE id=?', (status, dt.datetime.now(dt.timezone.utc).isoformat(), feedback_id)).rowcount
        else:
            deletions.initialize(db)
            row = db.execute('SELECT request_id FROM feedback WHERE id=?', (feedback_id,)).fetchone()
            if row:
                db.execute('INSERT INTO deletions(feedback_id,request_id,deleted_at) VALUES (?,?,?)', (feedback_id, row[0], dt.datetime.now(dt.timezone.utc).isoformat()))
            count = db.execute('DELETE FROM feedback WHERE id=?', (feedback_id,)).rowcount
        db.commit()
        if status is None: deletions.export(db, Path(path).parent)
        db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
    return {'changed': count}


def set_note(path, feedback_id, note):
    if type(note) is not str or len(note) > 2000 or '\x00' in note: raise ValueError('Invalid note')
    with connection(path, writable=True) as db:
        count = db.execute('UPDATE feedback SET note=?,updated_at=? WHERE id=?', (note, dt.datetime.now(dt.timezone.utc).isoformat(), feedback_id)).rowcount
    return {'changed': count}


def overview(directory):
    directory = Path(directory)
    summary = metrics(directory / 'metrics.sqlite3')
    with connection(directory / 'metrics.sqlite3') as db:
        last_event = db.execute('SELECT MAX(created_at) FROM events').fetchone()[0]
        last_click = db.execute('SELECT MAX(created_at) FROM clicks').fetchone()[0]
    with connection(directory / 'feedback.sqlite3') as db:
        states = dict(db.execute('SELECT status,COUNT(*) FROM feedback GROUP BY status').fetchall())
        last_feedback = db.execute('SELECT MAX(created_at) FROM feedback').fetchone()[0]
    return {'generated_at': dt.datetime.now(dt.timezone.utc).isoformat(), 'sources': [
        {'name': 'website', 'state': 'connected', 'last_received_at': last_click},
        {'name': 'extension', 'state': 'connected', 'last_received_at': last_event},
        {'name': 'feedback', 'state': 'connected', 'last_received_at': last_feedback},
        *[{'name': name, 'state': 'not_connected', 'last_received_at': None} for name in ['cloudflare', 'store', 'social']]],
        'totals': {'download_clicks': sum(r['clicks'] for r in summary['download_clicks']),
                   'consenting_instances': sum(r['instances'] for r in summary['events'] if r['event'] == 'consent_enabled'),
                   'history_mode_instances': sum(r['instances'] for r in summary['events'] if r['event'] == 'history_mode_enabled'),
                   'pending_feedback': states.get('new', 0) + states.get('triaged', 0)},
        'feedback_states': {s: states.get(s, 0) for s in ['new', 'triaged', 'resolved', 'rejected']}}


def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--db', required=True, help='metrics.sqlite3 or feedback.sqlite3; OS access required')
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('metrics')
    listing = sub.add_parser('feedback'); listing.add_argument('--include-contact', action='store_true')
    status = sub.add_parser('status'); status.add_argument('id'); status.add_argument('status', choices=['new', 'triaged', 'resolved', 'rejected'])
    deletion = sub.add_parser('delete'); deletion.add_argument('id')
    args = parser.parse_args()
    if args.command == 'metrics': result = metrics(args.db)
    elif args.command == 'feedback': result = feedback(args.db, args.include_contact)
    elif args.command == 'status': result = change(args.db, args.id, args.status)
    else: result = change(args.db, args.id)
    # JSON escapes untrusted text; do not render descriptions as HTML.
    print(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__': main()
