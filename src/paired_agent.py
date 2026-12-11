"""Transient stdio endpoint for one notebook in a paired Linux workspace."""
import base64
import fcntl
import getpass
import hashlib
import heapq
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import zlib
from pathlib import Path

# The desktop sends the endpoint source and its configuration as one bootstrap.
root = Path(CONFIG["root"]).resolve(strict=True)
path = (root / CONFIG["path"]).resolve(strict=True)
if not path.is_relative_to(root) or path.suffix.lower() != ".ipynb" or not path.is_file():
    raise ValueError("Choose an ipynb file inside the selected workspace.")
kernel_only = CONFIG.get("kernelOnly", False)
digest = lambda data: hashlib.sha256(data).hexdigest()
revision = ""
images = {}
def remember(outputs):
    for item in outputs:
        value = item.get('data', {}).get('image/png')
        if isinstance(value, str) and len(value) >= 4096:
            images[digest(value.encode())] = value
if not kernel_only:
    raw = path.read_bytes()
    document = json.loads(raw)
    if document.get("nbformat") != 4:
        raise ValueError("Expected nbformat 4.")
    revision = digest(raw)
    for cell in document['cells']:
        remember(cell.get('outputs', []))
child = None
replies = {}
ready = threading.Event()
spec = None
last_request = time.monotonic()
send_lock = threading.Lock()
def executable(candidate):
    try:
        return candidate.is_file() and os.access(candidate, os.X_OK)
    except OSError:
        return False

def listing(directory, entries, truncated=False):
    return dict(directory=str(directory), parent=str(directory.parent) if directory.parent != directory else None,
                entries=entries, truncated=truncated)

def interpreters():
    candidates = []
    for base in dict.fromkeys([root, path.parent]):
        for env in ('venv', '.venv'):
            for name in ('python', 'python3'):
                candidate = base / env / 'bin' / name
                if executable(candidate):
                    candidates.append(candidate)
                    break
    for location in (sys.executable, shutil.which('python3'), shutil.which('python'), '/usr/bin/python3'):
        if location:
            candidate = Path(location).absolute()
            if executable(candidate):
                candidates.append(candidate)
    # A venv's symlink and its system target select different Python environments.
    entries = [dict(name=str(p.relative_to(root)) if p.is_relative_to(root) else str(p), path=str(p), kind='python')
               for p in dict.fromkeys(candidates)]
    return listing(root, entries)

def browse_python(location):
    directory = root if location in (None, '') else Path(location)
    if not directory.is_absolute():
        raise ValueError("Choose an absolute path on this host.")
    if executable(directory):
        return listing(directory.parent, [dict(name=directory.name, path=str(directory), kind='python')])
    def available(items):
        for item in items:
            try:
                if item.is_dir():
                    kind = 'directory'
                elif re.fullmatch(r'python(?:\d+(?:\.\d+)*t?)?', item.name) and executable(Path(item.path)):
                    kind = 'python'
                else:
                    continue
            except OSError:
                continue
            yield dict(name=item.name, path=item.path, kind=kind)
    limit = 150
    with os.scandir(directory) as items:
        entries = heapq.nsmallest(limit + 1, available(items),
                                  key=lambda e: (e['kind'] != 'python', e['name'].casefold(), e['name']))
    return listing(directory, entries[:limit], len(entries) > limit)

def stop():
    global child
    p, child = child, None
    if p and p.poll() is None:
        p.stdin.close()
        try:
            p.wait(timeout=15)
        except subprocess.TimeoutExpired:
            p.terminate()
            p.wait(timeout=5)

def read_child(p):
    global spec
    try:
        for line in p.stdout:
            item = json.loads(line)
            if item.get("ready"):
                spec = item["value"]
                ready.set()
            elif "id" in item:
                replies[item['id']] = item
    finally:
        ready.set()

def start(interpreter):
    global child, spec
    exe = Path(interpreter)
    if not exe.is_absolute() or not exe.is_file() or not os.access(exe, os.X_OK):
        raise ValueError("Choose an executable Python interpreter on this host.")
    if child is not None:
        raise ValueError("Shut down the current kernel before choosing another.")
    ready.clear()
    spec = None
    replies.clear()
    env = os.environ.copy()
    env.setdefault("MPLBACKEND", "module://matplotlib_inline.backend_inline")
    child = subprocess.Popen([str(exe), "-u", "-c", CONFIG["bridge"], "--interpreter"],
                             cwd=path.parent, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, encoding="utf-8")
    threading.Thread(target=read_child, args=(child,), daemon=True).start()
    if not ready.wait(40) or not spec:
        stop()
        raise RuntimeError("Python could not start a kernel. Check the interpreter and its ipykernel and jupyter_client packages.")
    return spec

def save(text, expected, checksum):
    global raw, revision, document
    data = text.encode("utf-8")
    if digest(data) != checksum:
        raise ValueError("Remote upload checksum mismatch.")
    nb = json.loads(data)
    if nb.get("nbformat") != 4 or not isinstance(nb.get("cells"), list):
        raise ValueError("Invalid notebook.")
    fd, temp = tempfile.mkstemp(prefix=".orca-recovery-", suffix=".ipynb", dir=path.parent)
    with os.fdopen(fd, "wb") as staged:
        staged.write(data)
        staged.flush()
        os.fsync(staged.fileno())
    try:
        with path.open("rb") as original:
            fcntl.flock(original, fcntl.LOCK_EX | fcntl.LOCK_NB)
            initial = os.fstat(original.fileno())
            current_hash = digest(original.read())
            if current_hash != expected or expected != revision:
                raise ValueError("The remote notebook changed on disk.")
            shutil.copystat(path, temp)
            if os.stat(temp).st_gid != initial.st_gid:
                os.chown(temp, -1, initial.st_gid)
            os.utime(temp, None)
            current = path.stat()
            if not os.path.samestat(initial, current) or initial.st_ctime_ns != current.st_ctime_ns:
                raise ValueError("Concurrent remote edit detected.")
            os.replace(temp, path)
            folder = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(folder)
            finally:
                os.close(folder)
    except Exception as exc:
        if os.path.exists(temp):
            raise ValueError(f"{exc} Recovery file: {temp}") from exc
        raise
    raw, document, revision = data, nb, checksum
    return revision

def handle(r):
    op = r['op']
    if op == 'info':
        candidates = interpreters()['entries']
        return dict(path=str(path), cwd=str(path.parent), user=getpass.getuser(), host=socket.gethostname(),
                    sha=revision, python=candidates[0]['path'] if candidates else "")
    if op == 'interpreters':
        return interpreters()
    if op == 'browse-python':
        return browse_python(r.get('path'))
    if kernel_only and op in ('read', 'save'):
        raise ValueError("Orca manages this editor's notebook file.")
    if op == 'read':
        return raw.decode('utf-8-sig')
    if op == 'start':
        return start(r['python'])
    if op == 'stop':
        stop()
        return True
    if op == 'save':
        text = (''.join(piece if isinstance(piece, str) else images[piece['image']] for piece in r['pieces'])
                if 'pieces' in r else r['text'])
        return save(text, r['sha'], r['hash'])
    if not child or child.poll() is not None:
        raise RuntimeError("The remote kernel has stopped.")
    if op == 'submit':
        child.stdin.write(json.dumps(r['request']) + "\n")
        child.stdin.flush()
        return True
    if op == 'result':
        item = replies.pop(r['id'], None)
        if not kernel_only and item and isinstance(item.get('value'), dict):
            remember(item['value'].get('outputs', []))
        return item
    raise ValueError("Unknown operation.")

# Segment large replies to stay within Orca's terminal history and Windows argv limits.
def pack(value):
    data = json.dumps(value, ensure_ascii=False).encode('utf-8', 'backslashreplace')
    return base64.b64encode(zlib.compress(data, 3)).decode()
def emit(wire):
    for i in range(0,len(wire),180):
        print('NB|'+wire[i:i+180])
    print('END|'+CONFIG['tag'],flush=True)
def quit_session(*_):
    raise SystemExit
def expire():
    while True:
        time.sleep(15)
        if time.monotonic()-last_request > 900:
            os.kill(os.getpid(),signal.SIGHUP)
signal.signal(signal.SIGHUP,quit_session)
signal.signal(signal.SIGTERM,quit_session)
threading.Thread(target=expire,daemon=True).start()
parts = []
pending = ''
print('READY|'+CONFIG['tag'],flush=True)
try:
    for line in sys.stdin:
        last_request = time.monotonic()
        line = line.strip()
        if line.startswith('S|'):
            parts = [line[2:]]
            continue
        if line.startswith('P|'):
            parts.append(line[2:])
            continue
        if line == 'NEXT':
            pass
        elif line.startswith('Q|'):
            try:
                parts.append(line[2:])
                request=json.loads(zlib.decompress(base64.b64decode(''.join(parts))))
                pending=pack(dict(value=handle(request)))
            except Exception as exc:
                pending=pack(dict(error=str(exc)[:300]))
            finally:
                parts=[]
        elif line=='QUIT':
            break
        else:
            continue
        chunk,pending=pending[:45000],pending[45000:]
        emit(('1' if pending else '0') + chunk)
finally:
    stop()
