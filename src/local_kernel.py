"""Private stdin/stdout bridge owned by one editor. No notebook-derived commands."""
import json
import queue
import sys
import threading
import site
import ast
import os
import time

site.addsitedir(site.getusersitepackages())
from jupyter_client import KernelManager

output_lock = threading.Lock()

def send(value):
    with output_lock:
        sys.stdout.write(json.dumps(value, ensure_ascii=True) + "\n")
        sys.stdout.flush()

def envelope(direction, channel, kind, identifier, parent=None, content=None):
    send({"message": [direction, channel, kind, identifier, parent, content]})

def check_active(cancelled):
    if cancelled.is_set():
        raise RuntimeError("Kernel operation cancelled")

def shell_reply(client, msg_id, cancelled, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        check_active(cancelled)
        try:
            reply = client.get_shell_msg(timeout=.2)
        except queue.Empty:
            continue
        parent = reply.get("parent_header", {}).get("msg_id")
        fields = {k: reply["content"][k] for k in ("status", "found", "execution_count") if k in reply["content"]}
        envelope("recv", "shell", reply["msg_type"], reply["msg_id"], parent, fields)
        if parent == msg_id:
            return reply
    raise RuntimeError("Kernel reply timed out")

def query(client, name, expression, cancelled):
    mid = client.execute("", silent=True, store_history=False, allow_stdin=False,
                         user_expressions={name:expression})
    envelope("send", "shell", "execute_request", mid)
    reply = shell_reply(client, mid, cancelled)
    return reply["content"]["user_expressions"][name]

def identity(client, cancelled):
    expr = "(__import__('socket').gethostname(),__import__('sys').executable,__import__('sys').prefix,__import__('os').getcwd(),__import__('platform').python_version(),__import__('os').getpid())"
    values = ast.literal_eval(query(client, "identity", expr, cancelled)["data"]["text/plain"])
    if values[1] != sys.executable or values[2] != sys.prefix or values[3] != os.getcwd():
        raise RuntimeError("Unexpected remote interpreter or working directory")
    return dict(zip(("host","executable","prefix","cwd","python","pid"),values))

def collect(client, code, cancelled):
    msg_id = client.execute(code, allow_stdin=False, stop_on_error=True)
    envelope("send", "shell", "execute_request", msg_id)
    outputs, size, count, clear = [], 0, None, False
    truncated = False
    display_ids = {}
    execution = {}
    while True:
        check_active(cancelled)
        try:
            msg = client.get_iopub_msg(timeout=.25)
        except queue.Empty:
            if not client.is_alive():
                raise RuntimeError("Kernel stopped")
            continue
        if msg.get("parent_header", {}).get("msg_id") != msg_id:
            continue
        kind, data = msg["msg_type"], msg["content"]
        if kind == "execute_input" or (kind == "status" and data["execution_state"] in ("busy", "idle")):
            key = "iopub.execute_input" if kind == "execute_input" else "iopub.status." + data["execution_state"]
            execution[key] = msg["header"]["date"].isoformat()
        envelope("recv", "iopub", kind, msg["msg_id"], msg_id, {k: data[k] for k in ("execution_state", "execution_count", "name", "ename") if k in data})
        if kind == "status" and data["execution_state"] == "idle":
            reply = shell_reply(client, msg_id, cancelled)
            execution["shell.execute_reply"] = reply["header"]["date"].isoformat()
            return {"outputs": outputs, "count": count, "execution": execution}
        if kind == "execute_input":
            count = data["execution_count"]
        if kind == "clear_output":
            clear = data.get("wait", False)
            if not clear:
                outputs, size, display_ids, truncated = [], 0, {}, False
        if kind not in ("stream","error","execute_result","display_data","update_display_data"):
            continue
        if clear:
            outputs, size, display_ids, clear, truncated = [], 0, {}, False, False
        if truncated:
            continue
        item = {k: v for k, v in data.items() if k in ("text","name","data","metadata","execution_count","ename","evalue","traceback")}
        item["output_type"] = "display_data" if kind == "update_display_data" else kind
        size += len(json.dumps(item))
        if sys.argv[1] != "--interpreter" and size > 820000:
            outputs.append({"output_type":"stream","name":"stderr","text":"[Output exceeds editor transport limit.]"})
            truncated = True
            continue
        display = data.get("transient", {}).get("display_id")
        if kind == "update_display_data":
            for index in display_ids.get(display, []):
                outputs[index] = item
        else:
            if display:
                display_ids.setdefault(display, []).append(len(outputs))
            outputs.append(item)

def main():
    sys.stdin.reconfigure(encoding="utf-8")
    explicit = sys.argv[1] == "--interpreter"
    manager = KernelManager(kernel_name="python3" if explicit else sys.argv[1])
    if explicit:
        manager.kernel_spec.argv = [sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"]
    manager.start_kernel(stdout=sys.stderr, stderr=sys.stderr)
    client = manager.blocking_client()
    client.start_channels()
    jobs = queue.Queue()
    initial_generation = threading.Event()
    def listen():
        generation = initial_generation
        try:
            for line in sys.stdin:
                request = json.loads(line)
                if request["op"] == "interrupt":
                    try:
                        manager.interrupt_kernel()
                        send({"id":request["id"], "value":True})
                    except Exception:
                        send({"id":request["id"], "error":"Kernel interrupt failed"})
                    continue
                if request["op"] == "restart":
                    generation.set()
                    generation = threading.Event()
                jobs.put((request, generation))
        finally:
            generation.set()
            jobs.put(None)
    try:
        client.wait_for_ready(timeout=30)
        spec = manager.kernel_spec
        metadata = {"name":manager.kernel_name, "display_name":spec.display_name, "language":spec.language}
        if explicit:
            location = identity(client, initial_generation)
            from jupyter_client.kernelspec import KernelSpecManager
            for key, item in KernelSpecManager().get_all_specs().items():
                registered = item["spec"]
                if registered.get("argv", [None])[0] == sys.executable:
                    metadata = {"name":key, "display_name":registered["display_name"], "language":registered["language"]}
                    break
            metadata = {"spec":metadata,"identity":location,"argv":spec.argv}
        send({"ready":True, "value":metadata})
        threading.Thread(target=listen, daemon=True).start()
        while True:
            job = jobs.get()
            if job is None: break
            request, cancelled = job
            try:
                check_active(cancelled)
                if request["op"] == "restart":
                    manager.restart_kernel(now=True)
                    client.wait_for_ready(timeout=30)
                    result = {"identity":identity(client, cancelled)} if explicit else {}
                elif request["op"] == "inspect":
                    msg_id = client.inspect(request["code"], request["offset"], request["detail"])
                    envelope("send", "shell", "inspect_request", msg_id)
                    result = shell_reply(client, msg_id, cancelled)["content"]
                elif request["op"] == "query":
                    result = query(client, "orca_variables", request["code"], cancelled)
                elif request["op"] == "execute":
                    result = collect(client, request["code"], cancelled)
                else:
                    raise ValueError("Unknown kernel operation")
                send({"id":request["id"], "value":result})
            except Exception:
                send({"id":request["id"], "error":"Kernel communication failed"})
    finally:
        client.stop_channels()
        manager.shutdown_kernel(now=True)

if __name__ == "__main__":
    main()
