import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('deploy', Path(__file__).with_name('deploy.py'))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

HEADERS = """/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-abc='
"""


def site(root):
    for name in ['index.html', '404.html', 'download/index.html', 'privacy/index.html']:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('<html>site</html>')
    (root / '_headers').write_text(HEADERS)
    manifest = {str(p.relative_to(root)): deploy.digest(p) for p in root.rglob('*') if p.is_file()}
    (root / 'deploy-manifest.json').write_text(json.dumps(manifest))


def archive(name, kind=tarfile.REGTYPE):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w') as tar:
        member = tarfile.TarInfo(name)
        member.type = kind
        member.linkname = '/etc/passwd'
        tar.addfile(member)
    buffer.seek(0)
    return buffer


class DeploymentTests(unittest.TestCase):
    def test_rejects_unsafe_tar_before_writing(self):
        for name, kind in [('../escape', tarfile.REGTYPE), ('/etc/bad', tarfile.REGTYPE),
                           ('link', tarfile.SYMTYPE), ('hardlink', tarfile.LNKTYPE),
                           ('pipe', tarfile.FIFOTYPE)]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temp:
                with self.assertRaises(ValueError):
                    deploy.unpack(archive(name, kind), Path(temp))
                self.assertEqual(list(Path(temp).iterdir()), [])

    def test_bundle_extracts_and_checks_every_file(self):
        with tempfile.TemporaryDirectory() as temp:
            source, target = Path(temp) / 'source', Path(temp) / 'target'
            source.mkdir(); target.mkdir(); site(source)
            buffer = io.BytesIO()
            with tarfile.open(fileobj=buffer, mode='w') as tar:
                tar.add(source, arcname='.')
            buffer.seek(0)
            deploy.unpack(buffer, target)
            self.assertEqual(deploy.verify(source), deploy.verify(target))
            self.assertEqual((target / 'index.html').stat().st_mode & 0o777, 0o644)

    def test_rejects_tampered_and_extra_files(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); site(root)
            (root / 'index.html').write_text('tampered')
            with self.assertRaisesRegex(ValueError, 'Checksum mismatch'):
                deploy.verify(root)
            site(root)
            (root / 'unexpected').write_text('extra')
            with self.assertRaisesRegex(ValueError, 'file set mismatch'):
                deploy.verify(root)

    def test_caddy_policy_and_root_belong_to_same_release(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); site(root)
            config = deploy.render_config(root)
            self.assertIn(f'root * {root}', config)
            self.assertNotIn('/current', config)
            self.assertIn('hide .htaccess _headers deploy-manifest.json', config)
            (root / '_headers').write_text(HEADERS + '  Server: injected\n')
            with self.assertRaisesRegex(ValueError, 'Unexpected header'):
                deploy.render_config(root)
            (root / '_headers').write_text(HEADERS + '}\n')
            with self.assertRaises(ValueError):
                deploy.render_config(root)

    def test_failed_activation_restores_config_and_current(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            old, new = base / 'old', base / 'new'
            old.mkdir(); new.mkdir(); site(new)
            config = base / 'common.caddy'; config.write_text('original configuration')
            (base / 'current').symlink_to(old)
            with patch.object(deploy, 'BASE', base), patch.object(deploy, 'CONFIG', config), \
                 patch.object(deploy, 'reload_caddy') as reload, \
                 patch.object(deploy, 'health', side_effect=RuntimeError('health failed')):
                with self.assertRaisesRegex(RuntimeError, 'health failed'):
                    deploy.activate(new)
                self.assertEqual(reload.call_count, 2)
                self.assertEqual(config.read_text(), 'original configuration')
                self.assertEqual((base / 'current').resolve(), old.resolve())

    def test_reload_failure_restores_config(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            old, new = base / 'old', base / 'new'
            old.mkdir(); new.mkdir(); site(new)
            config = base / 'common.caddy'; config.write_text('original')
            (base / 'current').symlink_to(old)
            with patch.object(deploy, 'BASE', base), patch.object(deploy, 'CONFIG', config), \
                 patch.object(deploy, 'reload_caddy', side_effect=[RuntimeError('invalid'), None]), \
                 patch.object(deploy, 'health') as health:
                with self.assertRaisesRegex(RuntimeError, 'invalid'):
                    deploy.activate(new)
                health.assert_not_called()
                self.assertEqual(config.read_text(), 'original')
                self.assertEqual((base / 'current').resolve(), old.resolve())


if __name__ == '__main__':
    unittest.main()
