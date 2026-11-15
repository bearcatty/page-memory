"""Read one manually maintained, private, allowlisted snapshot; never scan a workspace."""
import datetime as dt
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


def load(path):
    if path is None: return {'state': 'not_connected', 'snapshot': None}
    try:
        file = Path(path).resolve(strict=True)
        if file.stat().st_mode & 0o077 or file.stat().st_size > 16384: raise ValueError()
        value = json.loads(file.read_text())
        required = {'schema_version', 'updated_at', 'maintainer', 'public_version', 'goal', 'milestones', 'board_ref'}
        if type(value) is not dict or set(value) - required - {'board_url'} or not required <= value.keys(): raise ValueError()
        if type(value['schema_version']) is not int or value['schema_version'] != 1: raise ValueError()
        for key, limit in [('updated_at', 64), ('maintainer', 80), ('goal', 500), ('board_ref', 200)]:
            if type(value[key]) is not str or not 1 <= len(value[key]) <= limit or any(ord(c) < 32 for c in value[key]): raise ValueError()
        timestamp = dt.datetime.fromisoformat(value['updated_at'].replace('Z', '+00:00'))
        if timestamp.tzinfo is None or timestamp > dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=5): raise ValueError()
        if type(value['public_version']) is not str or not re.fullmatch(r'\d{1,3}\.\d{1,3}\.\d{1,3}', value['public_version']): raise ValueError()
        if not re.fullmatch(r'[A-Za-z0-9_/-]+\.md', value['board_ref']) or '..' in value['board_ref'] or value['board_ref'].startswith('/'): raise ValueError()
        if type(value['milestones']) is not list or len(value['milestones']) > 12: raise ValueError()
        for item in value['milestones']:
            if type(item) is not dict or set(item) != {'name', 'status'} or type(item['name']) is not str or not 1 <= len(item['name']) <= 120 or type(item['status']) is not str or item['status'] not in {'planned', 'in_progress', 'blocked', 'done'}: raise ValueError()
        if 'board_url' in value:
            if type(value['board_url']) is not str or len(value['board_url']) > 500 or any(ord(c) < 32 for c in value['board_url']): raise ValueError()
            url = urlsplit(value['board_url'])
            if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment: raise ValueError()
        return {'state': 'connected', 'snapshot': value}
    except (OSError, ValueError, TypeError, UnicodeError, RecursionError):
        return {'state': 'unavailable', 'snapshot': None}
