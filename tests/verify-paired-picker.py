"""Verify interpreter discovery and browsing over the Linux paired stdio protocol."""
import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zlib


def frame(request):
    data = zlib.compress(json.dumps(request).encode())
    return 'Q|' + base64.b64encode(data).decode() + '\n'


source = (Path(__file__).resolve().parents[1] / 'src/paired_agent.py').read_text()
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    notebook = root / 'nested' / 'test.ipynb'
    notebook.parent.mkdir()
    # Native editing owns the contents, so binding must even work mid-edit.
    notebook.write_bytes(b'incomplete notebook')
    venvs = [root / 'venv', root / '.venv', notebook.parent / 'venv']
    for env in venvs:
        (env / 'bin').mkdir(parents=True)
        (env / 'bin/python').symlink_to(sys.executable)
    bin_dir = venvs[0] / 'bin'
    (bin_dir / 'alternative').symlink_to(sys.executable)
    (bin_dir / 'python3.9').write_bytes(b'not executable')
    for i in range(155):
        (bin_dir / f'folder{i}').mkdir()
    config = dict(root=folder, path=str(notebook), tag='picker', bridge='', kernelOnly=True)
    requests = [
        dict(op='info'), dict(op='interpreters'), dict(op='browse-python', path=''),
        dict(op='browse-python', path=str(bin_dir)), dict(op='browse-python', path=str(bin_dir / 'alternative')),
        dict(op='browse-python', path='/'), dict(op='browse-python', path='relative'),
        dict(op='read'), dict(op='save'),
    ]
    result = subprocess.run([sys.executable, '-u', '-c', 'CONFIG=' + repr(config) + '\n' + source],
                            input=''.join(map(frame, requests)) + 'QUIT\n', text=True,
                            capture_output=True, check=True, timeout=10)
    lines = result.stdout.splitlines()
    assert lines.pop(0) == 'READY|picker'
    replies, pending = [], ''
    for line in lines:
        if line == 'END|picker':
            assert pending.startswith('0')
            replies.append(json.loads(zlib.decompress(base64.b64decode(pending[1:]))))
            pending = ''
        else:
            assert line.startswith('NB|')
            pending += line[3:]
    info, found, initial, bounded, pasted, top, relative, read, save = replies
    preferred = [str(env / 'bin/python') for env in venvs]
    assert info['value']['python'] == preferred[0] and info['value']['sha'] == ''
    paths = [e['path'] for e in found['value']['entries']]
    assert paths[:3] == preferred and sys.executable in paths and len(paths) == len(set(paths))
    assert initial['value']['directory'] == folder and initial['value']['parent'] == str(root.parent)
    assert {e['name'] for e in initial['value']['entries']} == {'.venv', 'venv', 'nested'}
    visible = bounded['value']['entries']
    assert bounded['value']['truncated'] and len(visible) == 150
    assert visible[0] == dict(kind='python', name='python', path=preferred[0])
    assert all(e['kind'] == 'directory' for e in visible[1:])
    assert pasted['value']['entries'] == [dict(kind='python', name='alternative', path=str(bin_dir/'alternative'))]
    assert top['value']['parent'] is None
    assert all('error' in r for r in (relative, read, save))
    assert notebook.read_bytes() == b'incomplete notebook'
    print('Kernel-only binding, venv priority and preserved symlinks, bounded browsing and root navigation passed.')
