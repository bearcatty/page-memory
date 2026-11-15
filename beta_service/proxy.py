"""Private loopback proxy contract. No forwarding header is trusted implicitly."""
import hashlib
import hmac
import ipaddress
import secrets
from pathlib import Path

TOKEN_HEADER = 'X-Shiye-Proxy-Token'
CLIENT_HEADER = 'X-Shiye-Client-IP'


def load_token(path):
    path = Path(path).resolve()
    if path.stat().st_mode & 0o077:
        raise ValueError('Proxy token file must be private (0600)')
    token = path.read_text().strip()
    if len(token) < 32 or not token.isascii() or not token.isalnum():
        raise ValueError('Proxy token must contain at least 32 ASCII alphanumeric characters')
    return token


class Attribution:
    def __init__(self, token=None):
        self.token = token
        self.salt = secrets.token_bytes(32)  # Restart-scoped, never persisted.

    def bucket(self, peer):
        return hmac.new(self.salt, ipaddress.ip_address(peer).packed, hashlib.sha256).hexdigest()

    def client(self, peer, headers):
        internal = headers.get_all(TOKEN_HEADER, []) + headers.get_all(CLIENT_HEADER, [])
        if self.token is None:
            if internal: raise ValueError('proxy_disabled')
            return peer  # XFF/Forwarded/CF headers are ignored.
        tokens, clients = headers.get_all(TOKEN_HEADER, []), headers.get_all(CLIENT_HEADER, [])
        if (not ipaddress.ip_address(peer).is_loopback or len(tokens) != 1 or len(clients) != 1
                or not hmac.compare_digest(tokens[0].encode('utf-8'), self.token.encode('ascii'))):
            raise ValueError('proxy_denied')
        # ip_address rejects comma chains, ports, whitespace and malformed values.
        value = clients[0]
        if '%' in value: raise ValueError('proxy_denied')
        return str(ipaddress.ip_address(value))
