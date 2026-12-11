// Exercises the shipped worker (or a supplied test build) on a real Python kernel.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
const { default: activate, deactivate } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href :
  new URL("../jupyter-notebook/kernel.mjs", import.meta.url).href);
const handlers = new Map();
activate({ panels: { handle: (name, fn) => handlers.set(name, fn) } });
async function call(op, fields = {}) {
  const reply = await handlers.get("notebook.kernel")({ editorInstance: "variables-test", op, ...fields },
    { panel: { id: "verification" }, signal: new AbortController().signal });
  if (reply.error) throw Error(reply.error);
  return reply;
}
async function execute(code) {
  const { id } = await call("run", { code });
  for (let i = 0; i < 300; i++) {
    const job = await call("poll", { id });
    if (job.done) {
      assert.ok(!job.value.outputs.some(o => o.output_type === "error"), JSON.stringify(job.value.outputs));
      return job.value;
    }
    await wait(160);
  }
  throw Error("Kernel execution timed out");
}
const data = (name, fields = {}) => call("variable-data", { name, ...fields });
try {
  const url = process.env.NOTEBOOK_TEST_URL;
  await call("start", url ? { url, name: "python3", token: process.env.NOTEBOOK_TEST_TOKEN || "" } :
    { local: true, name: "python3" });
  const tricky = "x'); raise Exception('quoted 🚀 <tag>";
  const first = await execute([
    "import numpy as np, pandas as pd",
    "cube = np.arange(50 * 2 * 5).reshape(50, 2, 5)",
    "frame = pd.DataFrame([[1, 2], [3, 4]], columns=['x', 'x'], index=['α', 'β'])",
    "series = pd.Series(['<script>encoded</script>'], name='值', index=['key'])",
    "ragged = [[1, 2], [3]]",
    "records = [{'a': 1}, {'b': '東京'}]",
    "a_dict = {'π': '猫', 0: False}",
    "class Quiet:",
    "    def __repr__(self):",
    "        raise RuntimeError('repr must not run')",
    "a_object = Quiet()",
    "globals()[" + JSON.stringify(tricky) + "] = [999]",
    "globals()['ab' * 40000] = [111]",
    "globals()['ab' * 40000 + 'x'] = [222]",
    "for i in range(40): globals()['z' + str(i)] = [i]",
    "saved = 'preserved'",
    "snapshot = set(globals())",
  ].join("\n"));
  const firstPage = await call("variables");
  assert.ok(firstPage.total > firstPage.pageSize);
  assert.equal(firstPage.variables.find(v => v.name === "frame")?.shape, "2 × 2");
  assert.equal(firstPage.variables.find(v => v.name === "a_object")?.preview, "<Quiet>");
  assert.ok(!firstPage.variables.some(v => v.name === "In"));
  const longNames = firstPage.variables.filter(v => v.nameRef);
  assert.equal(longNames.length, 2);
  assert.equal(longNames[0].name, longNames[1].name);
  assert.ok(longNames[0].name.length <= 128);
  assert.deepEqual((await data(longNames[1].name, { nameRef: longNames[1].nameRef })).rows, [["222"]]);
  const later = await call("variables", { offset: firstPage.pageSize });
  assert.ok(later.offset > 0 && !later.variables.some(v => firstPage.variables.some(x => x.name === v.name)));
  const choices = await call("variables", { tabularOnly: true });
  assert.ok(choices.variables.every(v => v.tabular));
  const frame = await data("frame");
  assert.deepEqual(frame.columns, ["x", "x"]);
  assert.deepEqual(frame.rows, [["1", "2"], ["3", "4"]]);
  assert.deepEqual(frame.rowLabels, ["α", "β"]);
  const series = await data("series");
  assert.deepEqual(series.columns, ["值"]);
  assert.deepEqual(series.rows, [["<script>encoded</script>"]]);
  assert.deepEqual(series.rowLabels, ["key"]);
  const array = await data("cube");
  const last = await data("cube", { offset: 10000, columnOffset: array.columnPageSize });
  assert.equal(last.offset + last.rows.length, 50);
  assert.equal(last.columns.at(-1), "1, 4");
  assert.equal(last.rows.at(-1).at(-1), "499");
  assert.deepEqual((await data("records")).rows, [["1", ""], ["", "東京"]]);
  assert.deepEqual((await data("ragged")).rows, [["1", "2"], ["3", ""]]);
  assert.deepEqual((await data("a_dict")).rows, [["π", "猫"], ["0", "False"]]);
  assert.deepEqual((await data(tricky)).rows, [["999"]]);
  await assert.rejects(data("missing"), /no longer/);
  await assert.rejects(data("saved"), /no tabular/);
  await assert.rejects(data("cube", { offset: -1 }), /offset/);
  const second = await execute("print(saved, set(globals()) - snapshot - {'snapshot', '_i2'})");
  assert.equal(second.count, first.count + 1);
  assert.equal(second.outputs[0].text.trim(), "preserved set()");
  console.log("Variables, structured data, paging, Unicode, namespace and execution history passed.");
} finally {
  await call("close").catch(() => {});
  await deactivate();
}
