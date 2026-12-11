import json, os, pathlib, secrets, socket, subprocess, sys, tempfile, time, urllib.request
with tempfile.TemporaryDirectory(prefix="orca-powertoys-") as tmp:
    root = pathlib.Path(tmp)
    spec = root / "kernels" / "orca-powertoys-test"
    spec.mkdir(parents=True)
    (spec / "kernel.json").write_text(json.dumps({
        "argv": [sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"],
        "display_name": "Orca fixture", "language": "python",
    }), encoding="utf-8")
    env = dict(os.environ, JUPYTER_PATH=tmp, JUPYTER_CONFIG_DIR=str(root/"config"),
               JUPYTER_RUNTIME_DIR=str(root/"runtime"), NOTEBOOK_TEST_SPEC=spec.name)
    subprocess.run(["node", "tests/verify-kernel.mjs"], env=env, check=True)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    token = secrets.token_urlsafe()
    env.update(JUPYTER_TOKEN=token, NOTEBOOK_TEST_TOKEN=token,
               NOTEBOOK_TEST_URL=f"http://127.0.0.1:{port}/")
    proc = subprocess.Popen([sys.executable, "-m", "jupyter_server",
        "--ServerApp.ip=127.0.0.1", f"--ServerApp.port={port}", "--ServerApp.port_retries=0",
        f"--ServerApp.root_dir={tmp}", "--ServerApp.open_browser=False",
        "--ServerApp.allow_remote_access=False"], env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            if proc.poll() is not None:
                raise RuntimeError("Isolated Jupyter Server exited")
            try:
                req = urllib.request.Request(env["NOTEBOOK_TEST_URL"]+"api/kernels", headers={"Authorization":"token "+token})
                with urllib.request.urlopen(req, timeout=1) as response:
                    assert json.load(response) == []
                break
            except OSError:
                time.sleep(.2)
        else:
            raise RuntimeError("Isolated Jupyter Server did not start")
        subprocess.run(["node", "tests/verify-kernel.mjs"], env=env, check=True)
    finally:
        proc.terminate()
        proc.wait(timeout=15)
