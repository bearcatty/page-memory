"""Local operator pages. Not packaged into the public static website."""
import argparse
from collections import OrderedDict
import getpass
import hashlib
import hmac
from html import escape
from http.cookies import SimpleCookie, CookieError
import json
import os
from pathlib import Path
import secrets
import threading
import time
from urllib.parse import parse_qs
from . import admin, progress

COOKIE = 'shiye_ops'
STATUS_LABELS = {'new': '待处理', 'triaged': '处理中', 'resolved': '已回复（人工标记）', 'rejected': '已归档'}


def password_hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()


def provision(path, username, role, password):
    if role not in {'metrics', 'feedback'} or not username.isascii() or not username.isalnum() or not 1 <= len(username) <= 64 or len(password) < 16:
        raise ValueError('ASCII alphanumeric username, valid role and >=16-character password required')
    path = Path(path).resolve()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.parent.stat().st_mode & 0o077: raise ValueError('Credential directory must be private (0700)')
    users = json.loads(path.read_text()) if path.exists() else {}
    salt = secrets.token_hex(16)
    users[username] = {'role': role, 'salt': salt, 'hash': password_hash(password, salt)}
    temp = path.with_suffix('.tmp')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as file: json.dump(users, file)
    os.replace(temp, path)


class Operators:
    def __init__(self, path):
        path = Path(path).resolve(strict=True)
        if path.stat().st_mode & 0o077: raise ValueError('Credentials must be private (0600)')
        self.users = json.loads(path.read_text())
        self.sessions = OrderedDict(); self.lock = threading.RLock()
        self.dummy_salt = secrets.token_hex(16)

    def login(self, username, password):
        # Hash unknown users too; never report whether an account exists.
        user = self.users.get(username)
        hashed = password_hash(password, user['salt'] if user else self.dummy_salt)
        if not user or not hmac.compare_digest(hashed, user['hash']): return None
        now = time.monotonic()
        with self.lock:
            self.expire(now)
            while len(self.sessions) >= 128: self.sessions.popitem(last=False)
            token = secrets.token_urlsafe(32)
            self.sessions[token] = {'role': user['role'], 'csrf': secrets.token_urlsafe(32), 'created': now, 'seen': now}
        return token

    def expire(self, now):
        for token, session in list(self.sessions.items()):
            if now - session['seen'] >= 1800 or now - session['created'] >= 28800: del self.sessions[token]

    def session(self, cookie):
        try:
            parsed = SimpleCookie(); parsed.load(cookie or '')
            token = parsed[COOKIE].value if COOKIE in parsed else ''
        except CookieError: return '', None
        with self.lock:
            self.expire(time.monotonic())
            session = self.sessions.get(token)
            if session: session['seen'] = time.monotonic()
            return token, session.copy() if session else None

    def logout(self, token):
        with self.lock: self.sessions.pop(token, None)


def page(handler, title, body, status=200):
    content = ('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + escape(title) + '</title><h1>' + escape(title) + '</h1>' + body + '</html>').encode()
    handler.send_response(status)
    for key, value in {'Content-Type': 'text/html; charset=utf-8', 'Content-Length': str(len(content)), 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}.items(): handler.send_header(key, value)
    handler.end_headers(); handler.wfile.write(content)


def redirect(handler, target, cookie=None):
    handler.send_response(303); handler.send_header('Location', target); handler.send_header('Cache-Control', 'no-store'); handler.send_header('Content-Length', '0')
    if cookie: handler.send_header('Set-Cookie', cookie)
    handler.end_headers()


def hidden(name, value):
    return f'<input type="hidden" name="{name}" value="{escape(value, quote=True)}">'


def handle(handler, post=False):
    operators = handler.server.operators
    if not operators: handler.error('not_found', 404); return
    if handler.path not in {'/ops', '/ops/login', '/ops/logout', '/ops/metrics', '/ops/feedback', '/ops/status', '/ops/delete', '/ops/note', '/ops/overview', '/ops/progress'}:
        handler.error('not_found', 404); return
    token, session = operators.session(handler.headers.get('Cookie'))
    values = {}
    if post:
        # Extension origins are deliberately excluded from operator access.
        own = {f'http://127.0.0.1:{handler.server.server_port}', f'http://localhost:{handler.server.server_port}'}
        if handler.headers.get('Origin') not in own: handler.error('origin_denied', 403); return
        if not handler.server.allow(handler.client_address[0], 'ops-login' if handler.path == '/ops/login' else 'ops-write'):
            handler.error('rate_limited', 429); return
        if handler.headers.get('Transfer-Encoding') or handler.headers.get('Content-Type', '').split(';')[0] != 'application/x-www-form-urlencoded':
            handler.error('form_required', 415); return
        try:
            length = int(handler.headers.get('Content-Length', '0'))
            if not 0 < length <= 24576: raise ValueError()
            values = parse_qs(handler.rfile.read(length).decode(), keep_blank_values=True, max_num_fields=5)
            if any(len(v) != 1 for v in values.values()): raise ValueError()
            values = {k: v[0] for k, v in values.items()}
        except (ValueError, UnicodeError): handler.error('invalid_form', 400); return
    if handler.path == '/ops/login':
        if not post:
            page(handler, '运营登录', '<p>仅限获授权运营人员。无公开注册，统计与反馈分别授权。</p><form method="post" action="/ops/login"><label>账号<input required name="username" autocomplete="username" maxlength="64"></label><label>口令<input required type="password" name="password" autocomplete="current-password" maxlength="256"></label><button>登录</button></form>'); return
        if set(values) != {'username', 'password'} or len(values['password']) > 256: handler.error('invalid_form', 400); return
        new_token = operators.login(values['username'], values['password'])
        if not new_token: handler.error('invalid_credentials', 401); return
        operators.logout(token)  # Rotate rather than retain a previously authenticated session.
        redirect(handler, '/ops', f'{COOKIE}={new_token}; HttpOnly; SameSite=Strict; Path=/ops; Max-Age=28800'); return
    if not session: handler.error('authentication_required', 401); return
    if post:
        if not hmac.compare_digest(values.get('csrf', ''), session['csrf']): handler.error('csrf_denied', 403); return
        if handler.path == '/ops/logout' and set(values) == {'csrf'}:
            operators.logout(token); redirect(handler, '/ops/login', f'{COOKIE}=; HttpOnly; SameSite=Strict; Path=/ops; Max-Age=0'); return
        if session['role'] != 'feedback': handler.error('forbidden', 403); return
        if handler.path not in {'/ops/status', '/ops/delete', '/ops/note'}: handler.error('not_found', 404); return
        expected = {'csrf', 'id', 'status'} if handler.path == '/ops/status' else {'csrf', 'id', 'note'} if handler.path == '/ops/note' else {'csrf', 'id', 'confirm'}
        if set(values) != expected or not values['id'].startswith('F-') or len(values['id']) != 38:
            handler.error('invalid_form', 400); return
        if handler.path == '/ops/delete' and values['confirm'] != 'delete': handler.error('confirmation_required', 422); return
        try:
            if handler.path == '/ops/note': result = admin.set_note(handler.server.store.directory / 'feedback.sqlite3', values['id'], values['note'])
            else: result = admin.change(handler.server.store.directory / 'feedback.sqlite3', values['id'], values.get('status'))
        except ValueError: handler.error('invalid_note' if handler.path == '/ops/note' else 'invalid_status', 422); return
        if not result['changed']: handler.error('not_found', 404); return
        redirect(handler, '/ops/feedback'); return
    role = session['role']
    if handler.path == '/ops': redirect(handler, '/ops/overview'); return
    if handler.path not in {'/ops/overview', '/ops/progress', '/ops/' + role}: handler.error('forbidden', 403); return
    logout = '<form method="post" action="/ops/logout">' + hidden('csrf', session['csrf']) + '<button>退出登录</button></form>'
    navigation = '<nav><a href="/ops/overview">运营总览</a> | <a href="/ops/progress">项目进展</a> | <a href="/ops/' + role + '">' + ('统计明细' if role == 'metrics' else '反馈工作台') + '</a></nav>'
    if handler.path == '/ops/overview':
        overview(handler, navigation + logout); return
    if handler.path == '/ops/progress':
        progress_page(handler, navigation + logout); return
    if role == 'metrics':
        summary = admin.metrics(handler.server.store.directory / 'metrics.sqlite3')
        page(handler, '同意样本统计', navigation + '<p>匿名实例不是人数；下载点击不是安装。仅含自愿同意且成功上报的样本，不是完整转化漏斗。保留90天。</p><pre>' + escape(json.dumps(summary, ensure_ascii=False, indent=2)) + '</pre>' + logout); return
    rows = admin.feedback(handler.server.store.directory / 'feedback.sqlite3', True)['feedback']
    field_labels = {'created_at': '提交时间', 'category': '类别', 'message': '反馈说明', 'email': '邮箱（自填未验证）', 'version': '版本', 'platform': '平台', 'status': '处理状态', 'note': '内部备注', 'updated_at': '处理更新时间'}
    parts = [navigation + '<p>仅显示最近100条。自填邮箱未验证；无自动邮件。90天保留，可按编号删除。反馈可能含私人信息，请勿复制到公开渠道。</p>']
    for row in rows:
        parts.append('<article><h2>' + escape(row['id']) + '</h2><dl>')
        for key in ['created_at', 'category', 'message', 'email', 'version', 'platform', 'status', 'note', 'updated_at']:
            parts.append('<dt>' + field_labels[key] + '</dt><dd><pre>' + escape(STATUS_LABELS.get(row[key], str(row[key])) if key == 'status' else str(row[key] or ('匿名（未留联系方式）' if key == 'email' else ''))) + '</pre></dd>')
        parts.append('</dl><form method="post" action="/ops/status">' + hidden('csrf', session['csrf']) + hidden('id', row['id']) + '<label>状态<select name="status">' + ''.join('<option value="' + s + '"' + (' selected' if s == row['status'] else '') + '>' + STATUS_LABELS[s] + '</option>' for s in ['new', 'triaged', 'resolved', 'rejected']) + '</select></label><button>更新</button></form>')
        parts.append('<form method="post" action="/ops/note">' + hidden('csrf', session['csrf']) + hidden('id', row['id']) + '<label>内部备注（最多2000字，不自动发送给反馈者）<textarea name="note" maxlength="2000" rows="3">' + escape(row['note']) + '</textarea></label><button>保存备注</button></form>')
        parts.append('<form method="post" action="/ops/delete">' + hidden('csrf', session['csrf']) + hidden('id', row['id']) + '<label><input required type="checkbox" name="confirm" value="delete">确认永久删除</label><button>删除此反馈</button></form></article>')
    page(handler, '反馈处理', ''.join(parts) + logout)


def overview(handler, navigation):
    summary = admin.overview(handler.server.store.directory)
    snapshot = progress.load(handler.server.progress_file)
    version = snapshot['snapshot']['public_version'] if snapshot['snapshot'] else '未核对（未配置有效进展快照）'
    totals = summary['totals']
    labels = {'download_clicks': '同意样本下载点击', 'consenting_instances': '新同意匿名实例', 'history_mode_instances': '模式首次开启实例', 'pending_feedback': '待处理反馈（待处理+处理中）'}
    parts = [navigation, '<p>当前对外版本（维护者手动核对）：' + escape(version) + '</p><p>页面更新时间：' + escape(summary['generated_at']) + '；手动刷新读取最新数据。实例不是人数，点击不是安装；只反映自报同意样本，不代表完整转化。无自动发信。</p><dl>']
    for key, label in labels.items(): parts.append('<dt>' + label + '</dt><dd>' + str(totals[key]) + '</dd>')
    parts.append('</dl><h2>数据源与接收时刻</h2><p>已连接表示本地接收库可读，不表示已接通生产流量；暂无样本与未连接分别展示。</p><table><tr><th>来源</th><th>连接</th><th>最近收到样本</th></tr>')
    names = {'website': '官网点击接收库', 'extension': '扩展同意样本接收库', 'feedback': '反馈接收库', 'cloudflare': 'Cloudflare', 'store': '浏览器商店', 'social': '社交平台'}
    for source in summary['sources']:
        connected = source['state'] == 'connected'
        parts.append('<tr><td>' + names[source['name']] + '</td><td>' + ('已连接（本地）' if connected else '未连接') + '</td><td>' + escape(source['last_received_at'] or ('暂无已接收样本' if connected else '—')) + '</td></tr>')
    parts.append('</table><details><summary>来源结构（不含个人信息）</summary><pre id="ops-source-data">' + escape(json.dumps(summary['sources'], ensure_ascii=False)) + '</pre></details>')
    # Only aggregates are shared across roles; no feedback text/contact/note here.
    page(handler, '运营总览', ''.join(parts))


def progress_page(handler, navigation):
    result = progress.load(handler.server.progress_file)
    if not result['snapshot']:
        page(handler, '项目进展', navigation + '<p>' + ('未连接：未配置手动进展快照。' if result['state'] == 'not_connected' else '快照不可用：请维护者核对私有文件权限与格式。') + '不会扫描或上传工作区。</p>'); return
    value = result['snapshot']
    states = {'planned': '计划中', 'in_progress': '进行中', 'blocked': '阻塞', 'done': '已完成'}
    parts = [navigation, '<p>手动维护快照，非实时自动同步。快照时间：' + escape(value['updated_at']) + '；维护来源：' + escape(value['maintainer']) + '</p><h2>当前目标</h2><p>' + escape(value['goal']) + '</p><ul>']
    for item in value['milestones']: parts.append('<li>' + escape(item['name']) + '：' + states[item['status']] + '</li>')
    parts.append('</ul><p>内部看板引用：' + escape(value['board_ref']) + '（仅引用，不读取工作区文件）</p>')
    if value.get('board_url'): parts.append('<a target="_blank" rel="noopener noreferrer" href="' + escape(value['board_url'], quote=True) + '">打开维护者指定内部看板</a>')
    page(handler, '项目进展', ''.join(parts))


def main():
    parser = argparse.ArgumentParser(description='Provision a local operator; no public signup')
    parser.add_argument('--credentials', required=True); parser.add_argument('--user', required=True); parser.add_argument('--role', choices=['metrics', 'feedback'], required=True)
    args = parser.parse_args()
    password = getpass.getpass('Password (>=16 chars): ')
    if password != getpass.getpass('Repeat password: '): parser.error('Passwords differ')
    provision(args.credentials, args.user, args.role, password)
    print('Local operator provisioned. Restart the local server to load changes.')


if __name__ == '__main__': main()
