// Integration against a real kernel. Start Jupyter Server separately for server mode.
import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";
import activate, { deactivate } from "../jupyter-notebook/kernel.mjs";
const handlers = new Map();
activate({ panels: { handle: (name, fn) => handlers.set(name, fn) } });
const call = async (op, input = {}) => {
  const result = await handlers.get("notebook.kernel")(
    { op, ...input, editorInstance: "sample" },
    { panel: { id: "verification" }, signal: new AbortController().signal },
  );
  if (result.error) throw Error(result.error);
  return result;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Only the temporary loopback server fixture opts into transport interruption.
async function temporaryForward(target) {
  const upstream = new URL(target);
  assert.equal(upstream.hostname, "127.0.0.1");
  assert.equal(upstream.protocol, "http:");
  const sockets = new Set();
  let paused = false;
  const server = net.createServer((client) => {
    if (paused) return client.destroy();
    const peer = net.connect(Number(upstream.port), upstream.hostname);
    for (const [socket, other] of [[client, peer], [peer, client]]) {
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        sockets.delete(socket);
        other.destroy();
      });
    }
    client.pipe(peer).pipe(client);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  function interrupt() {
    paused = true;
    for (const socket of sockets) socket.destroy();
  }
  return {
    url: "http://127.0.0.1:" + server.address().port,
    interrupt,
    restore: () => { paused = false; },
    close: () => { interrupt(); server.close(); },
  };
}

async function waitForConnection(connected) {
  for (let i = 0; i < 150; i++) {
    const status = await call("status");
    if (status.connected === connected) return status.state;
    await sleep(200);
  }
  throw Error("Kernel connection status did not change");
}
async function finish(id) {
  for (let i = 0; i < 300; i++) {
    const job = await call("poll", { id });
    if (job.done) return job.value;
    await sleep(160);
  }
  throw Error("Execution timed out");
}
const url = process.env.NOTEBOOK_TEST_URL;
const forward = url && process.env.NOTEBOOK_TEST_INTERRUPT_TRANSPORT === "1"
  ? await temporaryForward(url)
  : undefined;
const params = url
  ? { url: forward?.url || url, token: process.env.NOTEBOOK_TEST_TOKEN || "", name: "python3" }
  : { local: true, name: "python3" };
try {
  if (!url) {
    const { specs } = await call("local-specs");
    assert.ok(specs.python3);
    if (process.env.NOTEBOOK_TEST_SPEC) {
      const name = process.env.NOTEBOOK_TEST_SPEC;
      const original = (await call("local-spec", { name })).spec;
      assert.equal(original.display_name, "Orca fixture");
      await call("edit-local-spec", {name, displayName: "Orca fixture edited", language: "python"});
      assert.equal((await call("local-spec", { name })).spec.display_name, "Orca fixture edited");
    }
  }
  if (url) {
    const specs = await call("specs", params);
    assert.ok(specs.names.includes("python3"));
  }
  const { spec } = await call("start", params);
  assert.equal(spec.name, params.name);
  assert.ok(spec.display_name);
  await call("message-capture", { enabled: true });
  for (const detail of [0, 1]) {
    const help = await call("inspect", { code: "len(", offset: 3, detail });
    assert.match(help.text, /Return the number of items/);
  }
  const result = await finish(
    (await call("run", { code: "x=17\nprint(x)\nx**2" })).id,
  );
  const trace = (await call("message-list")).messages;
  for (const type of ["inspect_request", "inspect_reply", "execute_request", "stream"])
    assert.ok(trace.some((message) => message.type === type), type);
  assert.ok(trace.every((message) => !("content" in message)));
  await call("message-clear");
  assert.deepEqual((await call("message-list")).messages, []);
  assert.equal(result.outputs[0].text, "17\n");
  assert.ok(Date.parse(result.execution["iopub.execute_input"]));
  assert.ok(Date.parse(result.execution["iopub.status.idle"]));
  assert.equal(result.outputs[1].data["text/plain"], "289");
  const sampleData = await finish((await call("run", {
    code: "records = [{'label': '值', 'count': x}]\nsnapshot = (len(In), set(globals()) | {'snapshot'})",
  })).id);
  const variables = await call("variables");
  assert.ok(variables.variables.some(v => v.name === "x" && v.preview === "17"));
  const tables = await call("variables", {tabularOnly: true});
  assert.ok(tables.variables.some(v => v.name === "records"));
  assert.ok(tables.variables.every(v => v.tabular));
  const table = await call("variable-data", {name: "records"});
  assert.deepEqual(table.columns, ["label", "count"]);
  assert.deepEqual(table.rows, [["值", "17"]]);
  await assert.rejects(call("variable-data", {name: "missing"}));
  const afterQuery = await finish((await call("run", {
    code: "(len(In) == snapshot[0] + 1, {k for k in globals() if k not in snapshot[1] and not k.startswith('_')})",
  })).id);
  assert.equal(afterQuery.count, sampleData.count + 1);
  assert.equal(afterQuery.outputs[0].data["text/plain"], "(True, set())");
  if (forward) {
    assert.equal(await waitForConnection(true), "connected");
    forward.interrupt();
    assert.ok(["connecting", "disconnected"].includes(await waitForConnection(false)));
    await assert.rejects(call("variables"), /Reconnect/);
    forward.restore();
    assert.equal(await waitForConnection(true), "connected");
    const resumed = await finish((await call("run", { code: "x ** 2" })).id);
    assert.equal(resumed.outputs[0].data["text/plain"], "289");
    assert.equal(resumed.count, afterQuery.count + 1);
    console.log("Transport interrupted and restored with the original kernel state.");
  }
  const sleepJob = await call("run", { code: "import time\nend = time.monotonic()+50\nwhile time.monotonic() < end:\n    pass" });
  await sleep(1000);
  await assert.rejects(call("variables"), /finish running/);
  const interruptedAt = Date.now();
  await call("interrupt");
  const stopped = await finish(sleepJob.id);
  assert.ok(stopped.outputs.some((o) => o.ename === "KeyboardInterrupt"));
  assert.ok(Date.now() - interruptedAt < 12000, "Interrupt must preempt running Python");
  const active = await call("run", {code: "time.sleep(60)"});
  await sleep(700);
  const restartedAt = Date.now();
  await call("restart");
  assert.ok(Date.now() - restartedAt < 30000, "Restart must preempt a running cell");
  await assert.rejects(finish(active.id), /restart/i);
  const check = await finish(
    (await call("run", { code: "'x' in globals()" })).id,
  );
  assert.equal(check.outputs[0].data["text/plain"], "False");
  assert.equal(check.count, 1);
  if (url) {
    const { running } = await call("specs", params);
    assert.equal(running.length, 1);
    for (const action of ["interrupt", "restart", "shutdown"])
      await call("server-kernel", { ...params, id: running[0].id, action });
    assert.deepEqual((await call("specs", params)).running, []);
  } else {
    await call("close");
  }
  console.log(
    (url ? "Jupyter Server" : "Local Python") +
      " passed: execution, read-only variable and table queries, interrupt, restart during execution.",
  );
} finally {
  forward?.restore();
  try {
    await deactivate();
  } finally {
    forward?.close();
  }
}
