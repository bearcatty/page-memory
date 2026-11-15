"""One reentrant advisory lock shared by service writes and local maintenance tools."""
import fcntl
import os
from pathlib import Path
import threading

_registry = {}
_registry_guard = threading.Lock()


class DataLock:
    def __init__(self, directory):
        self.path = Path(directory) / '.maintenance.lock'
        self.mutex = threading.RLock()
        self.depth = 0
        self.fd = None

    def __enter__(self):
        self.mutex.acquire()
        try:
            if self.depth == 0:
                self.fd = os.open(self.path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
                os.fchmod(self.fd, 0o600)
                fcntl.flock(self.fd, fcntl.LOCK_EX)
            self.depth += 1
            return self
        except BaseException:
            if self.fd is not None:
                os.close(self.fd); self.fd = None
            self.mutex.release()
            raise

    def __exit__(self, *args):
        self.depth -= 1
        if self.depth == 0:
            fcntl.flock(self.fd, fcntl.LOCK_UN)
            os.close(self.fd); self.fd = None
        self.mutex.release()


def data_lock(directory):
    key = str(Path(directory).resolve())
    with _registry_guard:
        return _registry.setdefault(key, DataLock(key))


def atomic_private(path, content):
    """Publish only a complete, fsynced private checkpoint."""
    import tempfile
    path = Path(path)
    fd, name = tempfile.mkstemp(prefix='.' + path.name + '-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as file:
            file.write(content); file.flush(); os.fsync(file.fileno())
        os.replace(name, path)
        directory_fd = os.open(path.parent, os.O_RDONLY)
        try: os.fsync(directory_fd)
        finally: os.close(directory_fd)
    finally:
        if os.path.exists(name): os.unlink(name)
