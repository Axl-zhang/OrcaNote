// Run the built worker from Orca's installed layout. Only the CLI transport is stubbed.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = await mkdtemp(join(tmpdir(), "orcanote-key-"));
const original = childProcess.execFile;
const home = process.env.LOCALAPPDATA;
const opened = [];
const transport = async (_, args) => {
  const command = args.slice(0, 2).join(" ");
  const fixtures = {
    "environment list": { environments: [
      { id: "test", connectionDependency: "ssh-tunnel", orcadDeployment: { sshTargetId: "test-host" } },
    ] },
    "host list": { hosts: [{ id: "test-host", kind: "ssh", connected: true }] },
    "worktree list": { worktrees: [{ id: "project", path: "/project" }] },
    "plugin open": { opened: true },
  };
  assert.ok(Object.hasOwn(fixtures, command), command);
  if (command === "plugin open") opened.push(args.slice(2, 4));
  return { stdout: JSON.stringify({ ok: true, result: fixtures[command] }) };
};
try {
  process.env.LOCALAPPDATA = root;
  childProcess.execFile = Object.assign(() => assert.fail("Unexpected subprocess"), {
    [promisify.custom]: transport,
  });
  syncBuiltinESMExports();
  for (const publisher of ["local", "axl-zhang"]) {
    const key = publisher + ".jupyter-workbook";
    const dir = join(root, "plugins", key, "a".repeat(64));
    await mkdir(dir, { recursive: true });
    const worker = join(dir, "kernel.mjs");
    await copyFile(process.argv[2] ? resolve(process.argv[2], "kernel.mjs")
      : new URL("../jupyter-notebook/kernel.mjs", import.meta.url), worker);
    const { default: activate, deactivate } = await import(pathToFileURL(worker));
    const handlers = new Map();
    activate({ panels: { handle: (name, handler) => handlers.set(name, handler) } });
    try {
      const result = await handlers.get("notebook.kernel")({
        op: "paired-open-tab", host: "test", workspace: "project",
        path: "example.ipynb", editorInstance: "fixture",
      }, { panel: { id: "test-panel" }, signal: new AbortController().signal });
      assert.deepEqual(result, { opened: true });
      assert.deepEqual(opened.pop(), [key, "--editor"]);
    } finally {
      await deactivate();
    }
  }
  console.log("Remote Notebook opens the correct editor for local and community installs.");
} finally {
  childProcess.execFile = original;
  syncBuiltinESMExports();
  if (home === undefined) delete process.env.LOCALAPPDATA;
  else process.env.LOCALAPPDATA = home;
  await rm(root, { recursive: true, force: true });
}
