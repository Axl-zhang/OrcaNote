// A user-invoked single-cell entry point for an agent working in the same folder.
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import activate, { deactivate } from "./jupyter-notebook/kernel.mjs";
const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: "boolean" },
    server: { type: "string" },
    kernel: { type: "string", default: "python3" },
    cell: { type: "string" },
  },
});
if (
  positionals.length !== 1 ||
  !v.cell ||
  Boolean(v.local) === Boolean(v.server)
)
  throw Error(
    "Usage: node run-cell.mjs FILE.ipynb --cell ID (--local | --server URL) [--kernel NAME]",
  );
const nb = JSON.parse(await fs.readFile(positionals[0], "utf8"));
const matches = nb.cells.filter((c) => c.id === v.cell);
if (
  nb.nbformat !== 4 ||
  matches.length !== 1 ||
  matches[0].cell_type !== "code"
)
  throw Error("Choose a unique code cell ID in an nbformat 4 notebook.");
const editorInstance = randomUUID(),
  handlers = new Map();
activate({ panels: { handle: (name, fn) => handlers.set(name, fn) } });
async function call(op, fields = {}) {
  const r = await handlers.get("notebook.kernel")(
    { op, editorInstance, ...fields },
    { panel: { id: editorInstance }, signal: new AbortController().signal },
  );
  if (r.error) throw Error(r.error);
  return r;
}
try {
  await call("start", {
    local: v.local === true,
    url: v.server,
    name: v.kernel,
    token: process.env.JUPYTER_TOKEN || "",
  });
  const source = matches[0].source,
    job = await call("run", {
      code: Array.isArray(source) ? source.join("") : source,
    });
  let result;
  do {
    await new Promise((r) => setTimeout(r, 180));
    result = await call("poll", { id: job.id });
  } while (!result.done);
  console.log(
    JSON.stringify({
      cell: v.cell,
      execution_count: result.value.count,
      outputs: result.value.outputs,
    }),
  );
  if (result.value.outputs.some((o) => o.output_type === "error"))
    process.exitCode = 1;
} finally {
  await deactivate();
}
