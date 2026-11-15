import datetime as dt
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
import uuid
from beta_service import admin, progress
from beta_service.store import Store


class ProgressTests(unittest.TestCase):
    def test_allowlisted_private_snapshot_no_workspace_scan(self):
        self.assertEqual(progress.load(None)['state'], 'not_connected')
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'snapshot.json'
            value = {'schema_version': 1, 'updated_at': dt.datetime.now(dt.timezone.utc).isoformat(), 'maintainer': 'Reviewed CTO snapshot', 'public_version': '0.3.2', 'goal': 'Close and recall tabs', 'milestones': [{'name': 'PB1', 'status': 'in_progress'}], 'board_ref': 'shiye-control/BOARD.md'}
            def save(v): path.write_text(json.dumps(v)); path.chmod(0o600)
            save(value); self.assertEqual(progress.load(path)['snapshot'], value)
            for invalid in [{**value, 'password': 'never render'}, {**value, 'board_ref': '../private/AGENTS.md'}, {**value, 'board_url': 'javascript:alert(1)'}, {**value, 'board_url': 'https://internal.invalid/?token=secret'}, {**value, 'schema_version': True}, {**value, 'milestones': [{'name': 'x', 'status': 'fake'}]}]:
                save(invalid); self.assertEqual(progress.load(path), {'state': 'unavailable', 'snapshot': None})
            save(value); path.chmod(0o644); self.assertEqual(progress.load(path)['state'], 'unavailable')
            path.unlink(); self.assertEqual(progress.load(path)['state'], 'unavailable')

    def test_existing_feedback_database_migrates_without_data_loss(self):
        with tempfile.TemporaryDirectory() as temp:
            # Original PB1 schema before notes, preserving existing request IDs and receipts.
            db_path = Path(temp) / 'feedback.sqlite3'
            with sqlite3.connect(db_path) as db:
                db.execute("CREATE TABLE feedback (id TEXT PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, payload_hash TEXT NOT NULL, category TEXT NOT NULL, message TEXT NOT NULL, email TEXT, version TEXT, platform TEXT, instance_hash TEXT, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new')")
                receipt = 'F-' + str(uuid.uuid4()); now = dt.datetime.now(dt.timezone.utc).isoformat()
                db.execute('INSERT INTO feedback (id,request_id,payload_hash,category,message,email,created_at) VALUES (?,?,?,?,?,?,?)', (receipt, str(uuid.uuid4()), 'old-hash', 'other', 'Existing feedback', 'old@example.invalid', now))
            db.close()
            Store(temp)
            record = admin.feedback(db_path, True)['feedback'][0]
            self.assertEqual(record['id'], receipt); self.assertEqual(record['message'], 'Existing feedback')
            self.assertEqual(record['email'], 'old@example.invalid'); self.assertEqual(record['note'], '')
            self.assertEqual(record['updated_at'], now)
