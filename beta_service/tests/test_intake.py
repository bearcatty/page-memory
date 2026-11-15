import concurrent.futures
import datetime as dt
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import uuid
from beta_service import admin
from beta_service.server import LimitedServer
from beta_service.store import Store, Rejected


def uid(): return str(uuid.uuid4())
def fb(**extra): return {'schema_version': 1, 'request_id': uid(), 'category': 'problem', 'message': 'Synthetic local test only', **extra}
def events(instance=None, **extra): return {'schema_version': 1, 'instance_id': instance or uid(), 'events': [{'event_id': uid(), 'name': 'consent_enabled', 'version': '0.4.0'}], **extra}


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.store = Store(self.temp.name)

    def test_feedback_durable_anonymous_and_idempotent(self):
        data = fb(); status, result = self.store.feedback(data)
        self.assertEqual(status, 201); self.assertTrue(result['feedback_id'].startswith('F-'))
        other = Store(self.temp.name); status2, retry = other.feedback(data)
        self.assertEqual(status2, 200); self.assertEqual(result['feedback_id'], retry['feedback_id'])
        row = admin.feedback(Path(self.temp.name) / 'feedback.sqlite3', True)['feedback'][0]
        self.assertIsNone(row['email']); self.assertIsNone(row['instance_hash'])
        with self.assertRaisesRegex(Rejected, 'idempotency_conflict'): other.feedback({**data, 'message': 'changed'})

    def test_parallel_feedback_has_one_commit_and_one_receipt(self):
        data = fb(email='tester@example.invalid')
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.store.feedback(data), range(16)))
        self.assertEqual(len({result['feedback_id'] for _, result in results}), 1)
        self.assertEqual(sum(status == 201 for status, _ in results), 1)

    def test_feedback_rejects_extra_pii_payload_and_invalid_values(self):
        for extra in [{'url': 'https://private.invalid'}, {'metadata': {'text': 'private'}}, {'category': ['other']}, {'email': 'a\nb@example.invalid'}, {'version': '999.0.0'}, {'message': 'a' * 4001}, {'schema_version': True}, {'instance_id': uid()}, {'link_instance': False}]:
            with self.subTest(extra=extra), self.assertRaises(Rejected): self.store.feedback(fb(**extra))

    def test_linking_is_explicit_and_stored_without_raw_instance(self):
        instance = uid(); self.store.feedback(fb(link_instance=True, instance_id=instance))
        record = admin.feedback(Path(self.temp.name) / 'feedback.sqlite3', True)['feedback'][0]
        self.assertEqual(record['instance_hash'], self.store.instance(instance))
        self.assertNotIn(instance, json.dumps(record))

    def test_event_first_semantics_strict_batch_and_idempotency(self):
        first = events(); self.assertEqual(self.store.events(first)[1]['accepted'], 1)
        self.assertEqual(self.store.events(first)[1]['duplicates'], 1)
        again = events(first['instance_id']); self.assertEqual(self.store.events(again)[1]['duplicates'], 1)
        invalid = events(); invalid['events'].append({'event_id': uid(), 'name': 'history_mode_enabled', 'version': '0.4.0', 'url': 'private'})
        with self.assertRaises(Rejected): self.store.events(invalid)
        summary = admin.metrics(Path(self.temp.name) / 'metrics.sqlite3')
        self.assertEqual(sum(r['instances'] for r in summary['events']), 1)
        collision = events(); collision['events'][0]['event_id'] = first['events'][0]['event_id']
        with self.assertRaisesRegex(Rejected, 'idempotency_conflict'): self.store.events(collision)
        # A late conflict must roll back the earlier valid item in the same batch.
        batch = events(); batch['events'].append({**first['events'][0], 'name': 'history_mode_enabled'})
        with self.assertRaisesRegex(Rejected, 'idempotency_conflict'): self.store.events(batch)
        self.assertEqual(sum(r['instances'] for r in admin.metrics(Path(self.temp.name) / 'metrics.sqlite3')['events']), 1)
        for extra in [{'title': 'private'}, {'schema_version': True}, {'instance_id': 'hardware-fingerprint'}]:
            with self.assertRaises(Rejected): self.store.events(events(**extra))

    def test_event_id_history_migration_and_retention(self):
        original = events(); self.store.events(original)
        # Upgrade an old metrics DB: existing counted IDs retain conflict protection.
        with self.store.connect('metrics') as db: db.execute('DROP TABLE event_receipts')
        self.store = Store(self.temp.name)
        other = events(); other['events'] = original['events']
        with self.assertRaisesRegex(Rejected, 'idempotency_conflict'): self.store.events(other)
        alias = events(original['instance_id']); self.store.events(alias)
        with self.store.connect('metrics') as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM event_receipts').fetchone()[0], 2)
            old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=91)).isoformat()
            db.execute('UPDATE events SET created_at=?', (old,))
            db.execute('UPDATE event_receipts SET created_at=?', (old,))
        self.store.purge()
        with self.store.connect('metrics') as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM event_receipts').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM events').fetchone()[0], 0)

    def test_click_idempotency_and_metrics_dont_expose_feedback(self):
        self.store.feedback(fb(email='secret@example.invalid', message='PII synthetic'))
        click = {'schema_version': 1, 'click_id': uid(), 'version': '0.4.0'}
        self.assertFalse(self.store.click(click)[1]['duplicate']); self.assertTrue(self.store.click(click)[1]['duplicate'])
        summary = json.dumps(admin.metrics(Path(self.temp.name) / 'metrics.sqlite3'))
        self.assertNotIn('secret', summary); self.assertNotIn('PII', summary); self.assertIn('not people', summary)
        self.assertEqual(sum(r['clicks'] for r in json.loads(summary)['download_clicks']), 1)

    def test_protected_cli_status_deletion_and_retention(self):
        _, result = self.store.feedback(fb(email='secret@example.invalid'))
        path = Path(self.temp.name) / 'feedback.sqlite3'
        self.assertNotIn('email', admin.feedback(path)['feedback'][0])
        admin.change(path, result['feedback_id'], 'resolved'); self.assertEqual(admin.feedback(path)['feedback'][0]['status'], 'resolved')
        admin.change(path, result['feedback_id']); self.assertEqual(admin.feedback(path)['feedback'], [])
        self.store.feedback(fb())
        with self.store.connect('feedback') as db:
            db.execute('UPDATE feedback SET created_at=?', ((dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=91)).isoformat(),))
        self.store.purge(); self.assertEqual(admin.feedback(path)['feedback'], [])
        path.chmod(0o644)
        with self.assertRaisesRegex(ValueError, 'private'): admin.feedback(path)


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.server = LimitedServer(('127.0.0.1', 0), Store(self.temp.name), origins=['chrome-extension://' + 'a' * 32])
        thread = threading.Thread(target=self.server.serve_forever, daemon=True); thread.start()
        self.addCleanup(self.server.server_close); self.addCleanup(self.server.shutdown)
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def request(self, path, data=None, headers=None):
        raw = json.dumps(data).encode() if isinstance(data, dict) else data
        req = urllib.request.Request(self.base + path, data=raw, headers={'Content-Type': 'application/json', **(headers or {})})
        try: response = urllib.request.urlopen(req, timeout=3)
        except urllib.error.HTTPError as error: response = error
        with response:
            return response.status, dict(response.headers), json.loads(response.read())

    def test_no_public_admin_get_or_feedback_lookup(self):
        for path in ['/api/v1/feedback', '/api/v1/events', '/admin', '/metrics', '/api/v1/feedback?email=secret']:
            status, _, data = self.request(path); self.assertEqual(status, 404); self.assertNotIn('feedback', data)

    def test_origin_size_json_and_private_data_guard(self):
        self.assertEqual(self.request('/api/v1/feedback', fb(), {'Origin': 'https://evil.invalid'})[0], 403)
        self.assertEqual(self.request('/api/v1/feedback', b'x' * 17000)[0], 413)
        self.assertEqual(self.request('/api/v1/feedback', b'{"schema_version":1,"schema_version":2}')[0], 400)
        status, headers, _ = self.request('/api/v1/feedback', fb(), {'Origin': 'chrome-extension://' + 'a' * 32})
        self.assertEqual(status, 201); self.assertEqual(headers['Access-Control-Allow-Origin'], 'chrome-extension://' + 'a' * 32)
        with self.assertRaisesRegex(ValueError, 'outside'):
            LimitedServer(('127.0.0.1', 0), self.server.store, self.temp.name)

    def test_semantic_duplicate_id_cannot_be_reused_after_restart_or_partial_batch(self):
        first = events(); alias = events(first['instance_id'])
        self.assertEqual(self.request('/api/v1/events', first)[2]['accepted'], 1)
        self.assertEqual(self.request('/api/v1/events', alias)[2]['duplicates'], 1)
        self.server.store = Store(self.temp.name)  # Durable ID history, not process-local memory.
        self.assertEqual(self.request('/api/v1/events', alias)[2]['duplicates'], 1)
        other = events(); reused = {**other, 'events': alias['events']}
        self.assertEqual(self.request('/api/v1/events', reused)[0], 409)
        for change in [{'name': 'history_mode_enabled'}, {'version': '0.3.2'}, {'platform': 'mac'}]:
            altered = {**alias, 'events': [{**alias['events'][0], **change}]}
            self.assertEqual(self.request('/api/v1/events', altered)[0], 409)
        batch = {**other, 'events': [other['events'][0], alias['events'][0]]}
        self.assertEqual(self.request('/api/v1/events', batch)[0], 409)
        # Earlier item and its receipt must both roll back after a late conflict.
        self.assertEqual(self.request('/api/v1/events', other)[2]['accepted'], 1)
        summary = admin.metrics(Path(self.temp.name) / 'metrics.sqlite3')
        self.assertEqual(sum(r['instances'] for r in summary['events']), 2)

    def test_rate_limit_and_real_receipt(self):
        for _ in range(5): self.assertEqual(self.request('/api/v1/feedback', fb())[0], 201)
        status, headers, body = self.request('/api/v1/feedback', fb())
        self.assertEqual(status, 429); self.assertEqual(headers['Retry-After'], '60'); self.assertTrue(body['error']['retryable'])
        self.assertEqual(len(admin.feedback(Path(self.temp.name) / 'feedback.sqlite3')['feedback']), 5)


if __name__ == '__main__': unittest.main()
