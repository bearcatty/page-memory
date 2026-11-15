import concurrent.futures
import datetime as dt
import io
import http.client
import re
from urllib.parse import urlencode
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
import unittest
import uuid
from unittest.mock import patch
from beta_service import admin, backup, deletions
from beta_service.ops import Operators, provision
from beta_service.store import Store, Rejected


def uid(): return str(uuid.uuid4())
def feedback(text='Synthetic backup-only feedback', **extra): return {'schema_version': 1, 'request_id': uid(), 'category': 'other', 'message': text, **extra}


@unittest.skipUnless(shutil.which('gpg'), 'GnuPG required for actual encryption drill')
class BackupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.keys = tempfile.TemporaryDirectory(prefix='sb-keys-', dir='/tmp')
        cls.private_home = Path(cls.keys.name) / 'recovery'; cls.private_home.mkdir(mode=0o700)
        cls.public_home = Path(cls.keys.name) / 'encrypt-only'; cls.public_home.mkdir(mode=0o700)
        def run(home, args, data=None):
            return subprocess.run(['gpg', '--no-options', '--homedir', str(home), '--batch', '--pinentry-mode', 'loopback', '--passphrase', '', *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=30).stdout
        run(cls.private_home, ['--quick-generate-key', 'PB1 Synthetic Recovery <synthetic@example.invalid>', 'future-default', 'default', '1d'])
        keys = run(cls.private_home, ['--with-colons', '--list-keys'])
        cls.recipient = next(line.split(b':')[9].decode() for line in keys.splitlines() if line.startswith(b'fpr:'))
        run(cls.public_home, ['--import'], run(cls.private_home, ['--export', cls.recipient]))

    @classmethod
    def tearDownClass(cls):
        for home in [cls.private_home, cls.public_home]:
            subprocess.run(['gpgconf', '--homedir', str(home), '--kill', 'gpg-agent'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.keys.cleanup()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='sb-test-', dir='/tmp'); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name); self.data = self.root / 'live'; self.store = Store(self.data)
        self.archive = self.root / 'snapshot.gpg'

    def create(self, **extra): return backup.create(self.data, self.archive, self.public_home, self.recipient, **extra)
    def restore(self, result, ledger=None, destination=None, **extra):
        ledger = ledger or self.data / 'deletion-ledger.json'
        return backup.restore(self.archive, result['sha256'], self.private_home, destination or self.root / 'recovered', ledger, backup.digest(ledger), **extra)

    def test_live_http_cli_encrypted_restore_replays_deletion_before_serving(self):
        credentials = self.root / 'operators.json'
        password = 'synthetic-http-recovery-password'
        provision(credentials, 'reviewer', 'feedback', password)
        processes = []
        def start(directory, credentials):
            process = subprocess.Popen(['python3', '-m', 'beta_service.server', '--data-dir', str(directory), '--credentials', str(credentials), '--port', '0'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            processes.append(process)
            line = process.stdout.readline()
            port = int(re.search(r'127.0.0.1:(\d+)', line)[1])
            return process, port
        def request(port, path, data=None, cookie=None, form=False):
            conn = http.client.HTTPConnection('127.0.0.1', port, timeout=4)
            headers = {'Origin': f'http://127.0.0.1:{port}'}
            if cookie: headers['Cookie'] = cookie
            if data is not None: headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
            body = urlencode(data) if form else json.dumps(data) if data is not None else None
            try:
                conn.request('POST' if data is not None else 'GET', path, body, headers)
                response = conn.getresponse(); raw = response.read().decode()
                return response.status, dict(response.headers), raw
            finally: conn.close()
        def command(args):
            result = subprocess.run(['python3', '-m', 'beta_service.backup', *map(str, args)], capture_output=True, text=True, check=True, timeout=30)
            return json.loads(result.stdout)
        try:
            process, port = start(self.data, credentials)
            deleted = feedback('Synthetic HTTP deletion replay', email='erase@example.invalid'); keep = feedback('Synthetic HTTP keeper')
            status, _, body = request(port, '/api/v1/feedback', deleted); self.assertEqual(status, 201); old = json.loads(body)['feedback_id']
            status, _, body = request(port, '/api/v1/feedback', keep); self.assertEqual(status, 201); retained = json.loads(body)['feedback_id']
            event = {'schema_version': 1, 'instance_id': uid(), 'events': [{'event_id': uid(), 'name': 'consent_enabled', 'version': '0.4.0'}]}
            self.assertEqual(request(port, '/api/v1/events', event)[0], 200)
            encrypted = command(['create', '--data-dir', self.data, '--output', self.archive, '--gpg-home', self.public_home, '--recipient', self.recipient, '--credentials', credentials])
            self.assertEqual(encrypted['deletion_watermark'], 0)
            status, headers, _ = request(port, '/ops/login', {'username': 'reviewer', 'password': password}, form=True)
            self.assertEqual(status, 303); cookie = headers['Set-Cookie'].split(';')[0]
            body = request(port, '/ops/feedback', cookie=cookie)[2]
            csrf = re.search('name="csrf" value="([^"]+)"', body)[1]
            self.assertEqual(request(port, '/ops/delete', {'csrf': csrf, 'id': old, 'confirm': 'delete'}, cookie, True)[0], 303)
            checkpoint = self.root / 'latest-ledger.json'
            latest = command(['export-ledger', '--data-dir', self.data, '--output', checkpoint])
            process.terminate(); process.wait(timeout=5)
            restored = self.root / 'restored-cli'
            recovered = command(['restore', '--archive', self.archive, '--sha256', encrypted['sha256'], '--gpg-home', self.private_home, '--destination', restored, '--ledger', checkpoint, '--ledger-sha256', latest['sha256']])
            self.assertEqual(recovered['deletion_watermark'], 1)
            _, recovered_port = start(restored / 'data', restored / 'private-config/operators.json')
            self.assertEqual(request(recovered_port, '/api/v1/feedback', deleted)[0], 410)
            status, _, body = request(recovered_port, '/api/v1/feedback', keep)
            self.assertEqual(status, 200); self.assertEqual(json.loads(body)['feedback_id'], retained)
            self.assertEqual(json.loads(request(recovered_port, '/api/v1/events', event)[2])['duplicates'], 1)
            status, _, body = request(recovered_port, '/ops/feedback', cookie=cookie)
            self.assertEqual(status, 401)  # Old management sessions are never part of a backup.
            rows = admin.feedback(restored / 'data/feedback.sqlite3', True)['feedback']
            self.assertEqual(len(rows), 1); self.assertNotIn('erase@example.invalid', json.dumps(rows))
            evidence = {'scope': 'synthetic same-machine CLI and real HTTP drill; not off-host completion', 'status': 'passed', 'encrypted_sha256': encrypted['sha256'], 'archive_deletion_watermark': 0, 'current_and_replayed_watermark': 1, 'feedback_rows_after_restore': 1, 'deleted_request_http': 410, 'retained_request_http': 200, 'retained_id_unchanged': True, 'event_retry_duplicates': 1, 'old_session_http': 401, 'keys_and_plaintext': 'temporary synthetic inputs cleaned by test teardown', 'public_backup_keyring_has_private_key': False}
            if os.environ.get('PB1_BACKUP_EVIDENCE'):
                output = Path(os.environ['PB1_BACKUP_EVIDENCE'])
                output.write_text(json.dumps(evidence, indent=2)); output.chmod(0o600)
        finally:
            for process in processes:
                if process.poll() is None: process.terminate(); process.wait(timeout=5)
                process.stdout.close(); process.stderr.close()

    def test_encrypted_old_backup_replays_new_deletion_and_keeps_live_data(self):
        deleted = feedback(email='must-not-resurrect@example.invalid'); keep = feedback('Retained synthetic feedback')
        instance = uid(); keep.update(link_instance=True, instance_id=instance)
        _, old_receipt = self.store.feedback(deleted); _, kept_receipt = self.store.feedback(keep)
        event = {'event_id': uid(), 'name': 'consent_enabled', 'version': '0.4.0'}
        self.store.events({'schema_version': 1, 'instance_id': instance, 'events': [event]})
        credentials = self.root / 'operators.json'; provision(credentials, 'reviewer', 'feedback', 'synthetic-recovery-password-only')
        result = self.create(credentials=credentials)
        archived_ledger = self.root / 'older-ledger.json'; shutil.copyfile(self.data / 'deletion-ledger.json', archived_ledger); archived_ledger.chmod(0o600)
        ciphertext = self.archive.read_bytes()
        self.assertNotIn(deleted['email'].encode(), ciphertext); self.assertNotIn(self.store.key, ciphertext)
        self.assertEqual(self.archive.stat().st_mode & 0o777, 0o600)
        admin.change(self.data / 'feedback.sqlite3', old_receipt['feedback_id'])
        with self.assertRaisesRegex(Rejected, 'feedback_deleted'): self.store.feedback(deleted)
        checkpoint = self.root / 'current-ledger.json'; exported = backup.export_ledger(self.data, checkpoint)
        self.assertEqual(exported['high_watermark'], 1)
        restored = self.restore(result, checkpoint)
        recovered = self.root / 'recovered/data'; reopened = Store(recovered)
        rows = admin.feedback(recovered / 'feedback.sqlite3', True)['feedback']
        self.assertEqual([row['id'] for row in rows], [kept_receipt['feedback_id']])
        self.assertNotIn(deleted['email'], json.dumps(rows))
        self.assertEqual(reopened.feedback(keep)[1]['feedback_id'], kept_receipt['feedback_id'])
        with self.assertRaisesRegex(Rejected, 'feedback_deleted'): reopened.feedback(deleted)
        self.assertEqual(reopened.events({'schema_version': 1, 'instance_id': instance, 'events': [event]})[1]['duplicates'], 1)
        self.assertIsNotNone(Operators(self.root / 'recovered/private-config/operators.json').login('reviewer', 'synthetic-recovery-password-only'))
        self.assertEqual(self.store.feedback(keep)[1]['feedback_id'], kept_receipt['feedback_id'])
        for path in recovered.iterdir():
            if path.is_file(): self.assertEqual(path.stat().st_mode & 0o077, 0)
        self.assertEqual(restored['deletion_watermark'], 1)
        self.assertFalse(any(path.name.startswith(('.beta-backup-', '.beta-restore-')) for path in self.root.iterdir()))

    def test_missing_wrong_dataset_stale_or_untrusted_inputs_never_publish(self):
        self.store.feedback(feedback()); result = self.create()
        other = self.root / 'other'; Store(other)
        with self.assertRaisesRegex(ValueError, 'invalid_ledger'): self.restore(result, other / 'deletion-ledger.json')
        self.assertFalse((self.root / 'recovered').exists())
        with self.assertRaisesRegex(ValueError, 'trusted_digest_mismatch'):
            backup.restore(self.archive, '0' * 64, self.private_home, self.root / 'recovered', self.data / 'deletion-ledger.json', backup.digest(self.data / 'deletion-ledger.json'))
        self.assertFalse((self.root / 'recovered').exists())
        with self.assertRaises(ValueError):
            backup.restore(self.archive, result['sha256'], self.private_home, self.root / 'recovered', self.root / 'missing.json', '0' * 64)
        # A checkpoint older than the snapshot (not merely a lower file hash) is refused.
        ledger = json.loads((self.data / 'deletion-ledger.json').read_text())
        ledger['exported_at'] = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1)).isoformat()
        stale = self.root / 'stale.json'; stale.write_text(json.dumps(ledger)); stale.chmod(0o600)
        with self.assertRaisesRegex(ValueError, 'stale_ledger'): self.restore(result, stale)
        existing = self.root / 'existing'; existing.mkdir(mode=0o700); (existing / 'keep').write_text('untouched')
        with self.assertRaisesRegex(ValueError, 'destination_must_be_new'): self.restore(result, destination=existing)
        self.assertEqual((existing / 'keep').read_text(), 'untouched')

    def test_tampered_ciphertext_wrong_key_and_unsafe_plaintext_are_refused(self):
        self.store.feedback(feedback()); result = self.create()
        value = bytearray(self.archive.read_bytes()); value[len(value) // 2] ^= 255; self.archive.write_bytes(value)
        # Even if someone supplied the changed transport hash, GPG integrity must fail.
        with self.assertRaisesRegex(ValueError, 'gpg_operation_failed'): self.restore({'sha256': backup.digest(self.archive)})
        self.assertFalse((self.root / 'recovered').exists())
        with self.assertRaisesRegex(ValueError, 'gpg_operation_failed'):
            backup.restore(self.archive, backup.digest(self.archive), self.public_home, self.root / 'recovered', self.data / 'deletion-ledger.json', backup.digest(self.data / 'deletion-ledger.json'))
        # No generic extractall: links/absolute names/traversal never touch outside paths.
        for name, link in [('../escaped', False), ('data/feedback.sqlite3', True)]:
            payload = self.root / 'unsafe.tar'
            with tarfile.open(payload, 'w') as archive:
                entry = tarfile.TarInfo(name); entry.type = tarfile.SYMTYPE if link else tarfile.REGTYPE; entry.linkname = '../../escaped'; entry.size = 0; archive.addfile(entry, io.BytesIO())
            target = self.root / 'unpack'; target.mkdir(mode=0o700, exist_ok=True)
            with self.assertRaisesRegex(ValueError, 'invalid_archive_members'): backup.unpack(payload, target)
        self.assertFalse((self.root / 'escaped').exists())

    def test_recovery_purges_expired_records_instead_of_republishing_them(self):
        data = feedback(); self.store.feedback(data)
        real_datetime = dt.datetime
        with self.store.connect('feedback') as db:
            db.execute('UPDATE feedback SET created_at=?', ((real_datetime.now(dt.timezone.utc) - dt.timedelta(days=89)).isoformat(),))
        result = self.create()
        class Future(real_datetime):
            @classmethod
            def now(cls, tz=None): return real_datetime.now(tz) + dt.timedelta(days=2)
        with patch('beta_service.store.dt.datetime', Future): self.restore(result)
        self.assertEqual(admin.feedback(self.root / 'recovered/data/feedback.sqlite3')['feedback'], [])

    def test_encryption_host_rejects_private_keys_and_does_not_clobber_archive(self):
        self.store.feedback(feedback())
        with self.assertRaisesRegex(ValueError, 'public_keyring_required'):
            backup.create(self.data, self.archive, self.private_home, self.recipient)
        result = self.create()
        with self.assertRaisesRegex(ValueError, 'invalid_output'): self.create()
        self.assertEqual(backup.digest(self.archive), result['sha256'])


class DeletionLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='sb-delete-', dir='/tmp'); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name); self.store = Store(self.root)

    def test_deletion_is_atomic_and_checkpoint_rebuilt_after_export_failure(self):
        data = feedback(email='synthetic-only@example.invalid'); _, result = self.store.feedback(data)
        with patch.object(deletions, 'atomic_private', side_effect=OSError('synthetic checkpoint failure')):
            with self.assertRaises(OSError): admin.change(self.root / 'feedback.sqlite3', result['feedback_id'])
        self.assertEqual(admin.feedback(self.root / 'feedback.sqlite3')['feedback'], [])
        reopened = Store(self.root)
        ledger = json.loads((self.root / 'deletion-ledger.json').read_text())
        self.assertEqual(ledger['high_watermark'], 1); self.assertEqual(ledger['entries'][0]['feedback_id'], result['feedback_id'])
        self.assertNotIn('synthetic-only@example.invalid', json.dumps(ledger))
        with self.assertRaisesRegex(Rejected, 'feedback_deleted'): reopened.feedback(data)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(list(pool.map(lambda _: admin.change(self.root / 'feedback.sqlite3', result['feedback_id'])['changed'], range(4))), [0] * 4)

    def test_maintenance_lock_coordinates_another_process(self):
        from beta_service.lifecycle import data_lock
        marker = self.root / 'entered'
        code = 'from beta_service.lifecycle import data_lock; from pathlib import Path; import sys;\nwith data_lock(sys.argv[1]): Path(sys.argv[2]).touch()'
        process = None
        try:
            with data_lock(self.root):
                process = subprocess.Popen(['python3', '-c', code, str(self.root), str(marker)])
                with self.assertRaises(subprocess.TimeoutExpired): process.wait(timeout=0.3)
                self.assertFalse(marker.exists())
        finally:
            if process is not None: process.wait(timeout=3)
        self.assertTrue(marker.exists())
