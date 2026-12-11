import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const app = await readFile(new URL("../jupyter-notebook/editor/app.js", import.meta.url), "utf8");
const target = {host: "ssh-dev", hostName: "Development", workspace: "worktree-7", path: "/work/analysis.ipynb"};
const python = "/work/.venv/bin/python";
const otherPython = "/usr/bin/python3";
const source = "import sys\nprint(sys.executable)";
const spec = {name: "python3", display_name: "Python 3", language: "python"};
const cells = ["identity", "grouped"].map(id => ({id, cell_type: "code", execution_count: null,
  source: id === "identity" ? source : "from sys import executable\nprint(executable)",
  metadata: id === "grouped" ? {notebookRunGroups: {groupValue: "1"}} : {}, outputs: []}));
let file = {nbformat: 4, nbformat_minor: 5, metadata: {project: "demo"}, cells};
let savedPython, nextPid = 0;
const instances = new Set();
const paired = {kind: "paired", candidates: [target]};

// The document and worker preference survive closing the editor. Window state,
// kernel identity, RPC history and pending executions belong to a single frame.
async function withFrame(mode, check) {
  const {window} = new JSDOM('<!DOCTYPE html><button class="editor-header-path"></button><div id="root"></div>', {
    runScripts: "outside-only", pretendToBeVisual: true,
  });
  const document = window.document;
  const nativeHeader = document.querySelector(".editor-header-path");
  nativeHeader.textContent = "analysis.ipynb";
  nativeHeader.title = mode === "local" ? "C:/work/analysis.ipynb" : target.path;
  const button = label => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === label);
  const cellButton = id => document.querySelector('[data-cell="' + id + '"] [aria-label="Run cell"]');
  const operations = [], runs = [], edits = [];
  let pickerShown = false, sessionCount = 0, editorInstance, bound = false, identity, uiError;
  const dialogs = 'dialog,[role="dialog"],[aria-label="Jupyter Kernel Management"]';
  const observer = new window.MutationObserver(changes => {
    for (const change of changes) for (const node of change.addedNodes)
      if (node.matches?.(dialogs) || node.querySelector?.(dialogs)) pickerShown = true;
  });
  observer.observe(document.body, {subtree: true, childList: true});
  window.addEventListener("error", e => { uiError = e.error; });
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; }
    observe() { this.callback([{isIntersecting: true}]); }
    disconnect() {}
  };
  window.structuredClone = structuredClone;
  function start(executable) {
    assert.equal(identity, undefined, "Second start in a live kernel");
    identity = {host: "dev", executable, pid: ++nextPid};
    return {label: "tester@dev · " + executable, spec, identity};
  }
  window.orca = {
    document: {session: async ({decode, encode}) => {
      sessionCount++;
      return {
        readOnly: false, value: decode({text: JSON.stringify(file)}),
        change: value => {file = JSON.parse(encode(value).text); edits.push(file);},
        onReplace: () => ({dispose() {}}),
      };
    }},
    settings: {get: async () => ({}), onDidChange: () => ({dispose() {}})},
    plugin: {request: async (channel, input) => {
      assert.equal(channel, "notebook.kernel");
      if (["palette", "message-capture", "message-list", "status"].includes(input.op)) {
        return {messages: [], state: "idle"};
      }
      operations.push(input.op);
      assert.ok(input.editorInstance);
      if (!editorInstance) {
        editorInstance = input.editorInstance;
        assert.ok(!instances.has(editorInstance), "Reopened editor reused its frame identity");
        instances.add(editorInstance);
      }
      assert.equal(input.editorInstance, editorInstance);
      switch (input.op) {
        case "restore-kernel":
          if (!savedPython) return {location: paired};
          if (mode === "missing" || mode === "offline")
            return {reason: mode === "missing" ? "Saved interpreter is unavailable." : "SSH connection is offline.", location: paired};
          return start(savedPython);
        case "native-target":
          assert.ok(document.querySelector('[aria-label="Notebook kernel picker ' + editorInstance + '"]'));
          return mode === "local" ? {kind: "local"} : paired;
        case "native-bind":
          assert.equal(input.host, target.host);
          assert.equal(input.workspace, target.workspace);
          assert.equal(input.path, nativeHeader.title);
          if (mode === "offline") throw Error("SSH connection is offline.");
          bound = true;
          return {info: {user: "tester", host: "dev", path: target.path, cwd: "/work"}};
        case "paired-interpreters":
          assert.ok(bound);
          return {directory: "/work", parent: "/", truncated: false,
            entries: (mode === "missing" ? [otherPython] : [otherPython, python])
              .map(path => ({name: path, path, kind: "python"}))};
        case "paired-start":
          assert.ok(bound);
          assert.ok([python, otherPython].includes(input.python));
          savedPython = input.python;
          return start(savedPython);
        case "run":
          assert.ok(identity);
          assert.equal(input.code, cells.find(c => c.id === input.cell)?.source);
          runs.push(input.cell);
          return {id: "job-" + runs.length};
        case "poll":
          assert.equal(input.id, "job-" + runs.length);
          return {done: true, value: {count: runs.length, outputs: [
            {output_type: "stream", name: "stdout", text: identity.executable + "\n"},
          ], execution: {}}};
        case "close":
          assert.ok(identity);
          identity = undefined;
          return {};
        case "start":
          assert.equal(mode, "local");
          assert.equal(input.local, true);
          return {label: "Local Python", spec};
        default:
          uiError = Error("Unexpected notebook operation " + input.op);
          throw uiError;
      }
    }},
  };
  async function wait(label, find) {
    const deadline = Date.now() + 5000;
    do {
      if (uiError) throw uiError;
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    } while (Date.now() < deadline);
    assert.fail(label + " did not appear. RPCs: " + operations.join(", ") + ". " + document.body.textContent.slice(-500));
  }

  async function select(path) {
    const row = await wait("Python option " + path, () => document.querySelector('[role="option"][title="' + path + '"]'));
    const picker = row.closest(dialogs);
    assert.equal(picker.querySelectorAll("input,select").length, 1);
    assert.ok(picker.querySelector('[role="combobox"]'));
    row.click();
    await wait("Connected kernel", () => button("tester@dev · " + path));
  }
  async function expectOutput(ids, executable) {
    const last = ids.at(-1);
    await wait("Saved and rendered output", () => runs.length >= ids.length && edits.some(nb => {
      const c = nb.cells.find(c => c.id === last);
      return c.execution_count === ids.length && c.outputs[0]?.text === executable + "\n";
    }) && button("Run All") && !button("Run All").disabled &&
      document.querySelector('[data-cell="' + last + '"] .result')?.textContent.includes(executable));
    assert.deepEqual(runs, ids);
    for (const [index, id] of ids.entries()) {
      const c = file.cells.find(c => c.id === id);
      assert.equal(c.source, cells.find(original => original.id === id).source);
      assert.equal(c.execution_count, index + 1);
      assert.equal(c.outputs[0].text, executable + "\n");
    }
    assert.equal(file.metadata.project, "demo");
    assert.equal(file.metadata.orca_remote_tab, undefined);
  }
  try {
    window.eval(app);
    await wait("Kernel button", () => button("Select Kernel"));
    assert.deepEqual(operations, []);
    await check({button, cellButton, select, expectOutput, wait, document, operations, runs, edits,
      pickerShown: () => pickerShown});
    if (uiError) throw uiError;
    assert.equal(sessionCount, 1);
  } finally { observer.disconnect(); window.close(); }
}

await withFrame("remote", async ({button, select, expectOutput, operations}) => {
  button("Run All").click();
  await select(python);
  await expectOutput(["identity", "grouped"], python);
  assert.deepEqual(operations, ["restore-kernel", "native-bind", "paired-interpreters",
    "paired-start", "run", "poll", "run", "poll"]);
});

for (const [action, ids] of [
  ["Run All", ["identity", "grouped"]], ["cell", ["identity"]], ["Execute Group 1", ["grouped"]],
]) {
  await withFrame("remote", async ({cellButton, button, expectOutput, operations, pickerShown}) => {
    const trigger = action === "cell" ? cellButton("identity") : button(action);
    trigger.click();
    if (action === "cell") trigger.click(); // Double click in the same turn, before React can disable it.
    await expectOutput(ids, python);
    assert.deepEqual(operations, ["restore-kernel", ...ids.flatMap(() => ["run", "poll"])]);
    assert.equal(pickerShown(), false, "Automatic restore displayed a picker");
  });
}

await withFrame("offline", async ({button, cellButton, wait, document, runs, edits, operations}) => {
  cellButton("identity").click();
  await wait("SSH error", () => document.body.textContent.includes("SSH connection is offline.") && button("Retry"));
  assert.equal(button("Start on this computer"), undefined);
  button("Cancel").click();
  await wait("Closed picker", () => !document.querySelector('dialog[open],[role="dialog"]'));
  assert.ok(operations.includes("restore-kernel"));
  assert.ok(!operations.includes("start") && !operations.includes("paired-start"));
  assert.deepEqual(runs, []);
  assert.equal(edits.length, 0);
});

await withFrame("missing", async ({button, cellButton, document, select, wait, operations, runs}) => {
  cellButton("identity").click();
  await wait("Replacement interpreter", () => document.querySelector('[role="option"][title="' + otherPython + '"]'));
  assert.equal(button("Start on this computer"), undefined);
  button("Cancel").click();
  await wait("Closed picker", () => !document.querySelector("dialog[open]"));
  button("Select Kernel").click();
  await select(otherPython);
  assert.deepEqual(runs, [], "Cancelled execution resumed after a later kernel selection");
  assert.equal(operations.filter(op => op === "restore-kernel").length, 1);
  assert.equal(operations.filter(op => op === "paired-start").length, 1);
  assert.ok(!operations.includes("start"));
});

await withFrame("remote", async ({button, cellButton, select, expectOutput, wait, operations}) => {
  cellButton("identity").click();
  await expectOutput(["identity"], otherPython);
  button("tester@dev · " + otherPython).click();
  (await wait("Shut down", () => button("Shut down"))).click();
  (await wait("Select Kernel", () => button("Select Kernel"))).click();
  await select(python);
  assert.deepEqual(operations, ["restore-kernel", "run", "poll", "close", "native-target", "native-bind",
    "paired-interpreters", "paired-start"]);
});
await withFrame("remote", async ({cellButton, expectOutput, pickerShown}) => {
  cellButton("grouped").click();
  await expectOutput(["grouped"], python);
  assert.equal(pickerShown(), false);
});

await withFrame("local", async ({button, wait, operations}) => {
  button("Select Kernel").click();
  (await wait("Local kernel action", () => button("Start on this computer"))).click();
  await wait("Local kernel", () => button("Local Python"));
  assert.deepEqual(operations, ["native-target", "start"]);
});
console.log("Packaged native editor passed first selection, one-click reopen, run-group scope, offline handling, cancellation and explicit kernel changes.");
