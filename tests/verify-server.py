"""Run the worker integration test against a temporary authenticated loopback server."""
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

repo = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    token = secrets.token_urlsafe(32)
    url = f"http://127.0.0.1:{port}/"
    script = """from jupyter_server.serverapp import ServerApp
import sys
s=ServerApp.instance()
s.initialize(['--no-browser','--ServerApp.ip=127.0.0.1','--ServerApp.port='+sys.argv[1],'--ServerApp.port_retries=0'])
s.identity_provider.token=sys.stdin.readline().strip()
s.start()
"""
    env = dict(os.environ, JUPYTER_RUNTIME_DIR=temp, JUPYTER_CONFIG_DIR=temp)
    proc = subprocess.Popen([sys.executable, "-c", script, str(port)], cwd=temp, env=env, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        proc.stdin.write((token+"\n").encode()); proc.stdin.close()
        for _ in range(100):
            try:
                with urlopen(Request(url+"api/status",headers={"Authorization":"token "+token}),timeout=1): break
            except OSError:
                if proc.poll() is not None: raise RuntimeError("Jupyter Server exited")
                time.sleep(.25)
        else: raise RuntimeError("Jupyter Server startup timeout")
        subprocess.run(["node","tests/verify-kernel.mjs"],cwd=repo,env=dict(os.environ, NOTEBOOK_TEST_URL=url, NOTEBOOK_TEST_TOKEN=token, NOTEBOOK_TEST_INTERRUPT_TRANSPORT="1"),check=True,timeout=100)
    finally:
        try:
            with urlopen(Request(url+"api/shutdown",data=b"{}",headers={"Authorization":"token "+token,"Content-Type":"application/json"}),timeout=5): pass
        except OSError: pass
        try: proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.terminate(); proc.wait()

