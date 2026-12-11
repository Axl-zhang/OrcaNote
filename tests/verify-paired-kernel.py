"""Exercise real ipykernel control through the Linux paired endpoint's terminal protocol."""
import base64
import json
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zlib


src = Path(__file__).resolve().parents[1] / "src"
with tempfile.TemporaryDirectory() as directory:
    notebook = Path(directory) / "test.ipynb"
    notebook.write_text("{}")
    config = dict(root=directory, path=notebook.name, tag="test", kernelOnly=True,
                  bridge=(src / "local_kernel.py").read_text(encoding="utf8"))
    source = "CONFIG=" + repr(config) + "\n" + (src / "paired_agent.py").read_text(encoding="utf8")
    process = subprocess.Popen([sys.executable, "-u", "-c", source], text=True,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    lines = queue.Queue()

    def read_lines():
        for line in process.stdout:
            lines.put(line.rstrip())
        lines.put(None)

    threading.Thread(target=read_lines, daemon=True).start()

    def send(line):
        process.stdin.write(line + "\n")
        process.stdin.flush()

    def rpc(op, **fields):
        data = json.dumps(dict(op=op, **fields)).encode()
        send("Q|" + base64.b64encode(zlib.compress(data)).decode())
        block = ""
        while (line := lines.get(timeout=45)) != "END|test":
            assert line and line.startswith("NB|"), line
            block += line[3:]
        assert block.startswith("0")
        response = json.loads(zlib.decompress(base64.b64decode(block[1:])))
        assert "error" not in response, response
        return response["value"]

    def submit(op, **fields):
        job = str(uuid.uuid4())
        rpc("submit", request=dict(id=job, op=op, **fields))
        return job

    def result(job, seconds=25):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            reply = rpc("result", id=job)
            if reply is not None:
                return reply
            time.sleep(.1)
        raise AssertionError("Timed out waiting for " + job)

    try:
        assert lines.get(timeout=10) == "READY|test"
        original = rpc("start", python=sys.executable)["identity"]
        first = result(submit("execute", code="sample = ['值']\nlen(In)"))["value"]
        assert first["count"] == 1
        inspected = result(submit("query", code="sample[0]"))["value"]
        assert inspected["data"]["text/plain"] == "'值'"
        second = result(submit("execute", code="len(In)"))["value"]
        assert second["count"] == 2 and second["outputs"][0]["data"]["text/plain"] == "3"
        active = submit("execute", code="import time\ntime.sleep(60)")
        time.sleep(.5)
        result(submit("interrupt"), seconds=5)
        assert any(o.get("ename") == "KeyboardInterrupt" for o in result(active, seconds=7)["value"]["outputs"])
        active = submit("execute", code="time.sleep(60)")
        time.sleep(.5)
        next_identity = result(submit("restart"))["value"]["identity"]
        assert next_identity["pid"] != original["pid"] and next_identity["executable"] == original["executable"]
        assert result(active).get("error")
        restarted = result(submit("execute", code="'sample' in globals()"))["value"]
        assert restarted["count"] == 1 and restarted["outputs"][0]["data"]["text/plain"] == "False"
        print("Paired endpoint passed: read-only expression, Unicode, live interrupt, restart, PID and namespace.")
    finally:
        send("QUIT")
        process.wait(timeout=20)
