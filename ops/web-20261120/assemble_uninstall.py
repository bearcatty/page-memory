"""Compose only the approved uninstall overlay and privacy disclosures on live bytes."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import shutil
import tarfile

OVERLAY_SHA = '9b28c67c309bbe7a91689800f58a3d61da3e414a3467010b275024a0554f7c63'
NEW = {'feedback/uninstall/index.html', 'feedback/uninstall/feedback.js', 'feedback/uninstall/feedback.css', 'feedback/uninstall/icon.png'}
ZH = '<section class="shell small-section" id="optional-uninstall-feedback"><h2>可选卸载反馈</h2><p>卸载支持此功能的版本后，浏览器可能打开<a href="/feedback/uninstall/">可选卸载反馈页</a>。固定网址不带实例编号、版本、浏览记录或个人参数。打开页面会产生普通网站请求，基础设施可能保留网络日志。</p><p>原因选填，最多500字符，也可以直接关闭页面。输入只留在当前页面内存中，不持久保存，不自动上传，不加统计埋点；只有你主动打开邮件客户端并确认发送，hello@shiye.app 才会收到反馈内容和发信邮箱。请勿填写私人网址、网页正文或敏感信息。</p></section>'
EN = '<section class="shell small-section" id="optional-uninstall-feedback"><h2>Optional uninstall feedback</h2><p>When you uninstall a version that supports this feature, your browser may open an <a href="/feedback/uninstall/">optional uninstall feedback page</a>. Its fixed URL carries no instance ID, version, browsing records or personal parameters. Opening the page makes an ordinary website request; infrastructure may retain network logs.</p><p>The reason is optional, up to 500 characters, and you can simply close the page. Input stays in the current page memory, is not persisted or automatically uploaded, and has no analytics events. Only after you choose to open your email app and confirm sending will hello@shiye.app receive the message and your sending email address. Do not include private URLs, page text or sensitive information.</p></section>'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pack(site, package):
    package.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(package, 'w', format=tarfile.USTAR_FORMAT) as archive:
        for path in sorted(p for p in site.rglob('*') if p.is_file()):
            data = path.read_bytes()
            info = tarfile.TarInfo(str(path.relative_to(site)))
            info.mode, info.size, info.mtime = 0o644, len(data), 0
            archive.addfile(info, io.BytesIO(data))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', type=Path, required=True)
    parser.add_argument('--overlay', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--package', type=Path, required=True)
    args = parser.parse_args()
    before = json.loads((args.base / 'deploy-manifest.json').read_text())
    assert len(before) == 62
    assert digest(args.overlay.read_bytes()) == OVERLAY_SHA
    shutil.copytree(args.base, args.output)
    with tarfile.open(args.overlay) as archive:
        files = {m.name: m for m in archive.getmembers() if m.isfile() and not any(part.startswith('._') for part in Path(m.name).parts)}
        assert set(files) == NEW
        for name, member in files.items():
            assert not member.issym() and not member.islnk()
            path = args.output / name
            assert not path.exists()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(archive.extractfile(member).read())
    modified = {'privacy/index.html', 'privacy.html', 'en/privacy/index.html', 'en/privacy.html'}
    for name in modified:
        path = args.output / name
        html = path.read_text()
        assert html.count('</main>') == 1 and 'id="optional-uninstall-feedback"' not in html
        disclosure = EN if name.startswith('en/') else ZH
        path.write_text(html.replace('</main>', disclosure + '</main>'))
    after = {str(p.relative_to(args.output)): digest(p.read_bytes()) for p in args.output.rglob('*') if p.is_file() and p.name != 'deploy-manifest.json'}
    assert set(after) - set(before) == NEW
    assert {n for n in before if before[n] != after[n]} == modified
    assert after['downloads/page-memory-0.4.0.zip'] == 'd93f4353259a9ba4c0ab874467459249ad2d6f13e67cb24f11971f41f7ffd25a'
    assert after['_headers'] == before['_headers'] and after['sitemap.xml'] == before['sitemap.xml']
    (args.output / 'deploy-manifest.json').write_text(json.dumps(after, indent=2, sort_keys=True) + '\n')
    pack(args.output, args.package)
    print(json.dumps({'base_members': len(before), 'manifest_members': len(after), 'new': sorted(NEW), 'modified': sorted(modified), 'package': str(args.package), 'sha256': digest(args.package.read_bytes()), 'bytes': args.package.stat().st_size}))


if __name__ == '__main__':
    main()
