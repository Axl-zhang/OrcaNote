import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { JSDOM } from "jsdom";
import activate, {deactivate} from "../jupyter-notebook/kernel.mjs";

const dom = new JSDOM('<!DOCTYPE html><div id="root"></div>', { runScripts: "outside-only", pretendToBeVisual: true });
const { window } = dom;
const handlers = new Map();
const commands = new Map();
activate({
  panels: {handle: (name, fn) => handlers.set(name, fn)},
  commands: {register: (name, fn) => commands.set(name, fn)},
});
let focus = true;
let clipboard = "";
const sandbox = await mkdtemp(join(tmpdir(), "orca-powertoys-ui-"));
let saved;
let replaceDocument;
let lastScroll;
window.HTMLElement.prototype.scrollIntoView = function () { lastScroll = this; };
window.document.hasFocus = () => focus;
Object.defineProperty(window.navigator, "clipboard", {value: {writeText: async (text) => { clipboard = text; }}});
const second = (op, fields = {}) => handlers.get("notebook.kernel")(
  {op, editorInstance: "second-editor", ...fields},
  {panel: {id: "second-tab"}, signal: new AbortController().signal},
);
const group = (value) => ({notebookRunGroups: {groupValue: value}});
const code = (id, source, members = "") => ({
  id, cell_type: "code", source, outputs: [], execution_count: null, metadata: group(members),
});
let notebook = {nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [
  code("first", 'state = ["first"]', "123"),
  code("excluded", 'len('),
  code("last", 'state.append("last"); print(",".join(state))', "123"),
]};
notebook.cells[2].metadata.execution = {"shell.execute_reply": "2000-01-01T00:00:00Z"};
window.IntersectionObserver = class {
  constructor(callback) { this.callback = callback; }
  observe() { this.callback([{isIntersecting: true}]); }
  disconnect() {}
};
window.structuredClone = structuredClone;
window.notebookMonaco = {editor: {
  tokenize: (text) => text.split("\n").map(() => []),
  createModel: (text) => ({ text, getOffsetAt: () => text.length, dispose() {} }),
  create: (_host, {model}) => ({
    getModel: () => model, getPosition: () => ({lineNumber: 1, column: 4}),
    getValue: () => model.text, onDidChangeModelContent() {}, onDidChangeCursorPosition() {},
    focus() {}, dispose() {},
  }),
}};
window.orca = {
  files: {saveAs: async (options) => {
    assert.equal(options.suggestedName, "Notebook.ipynb");
    const target = join(sandbox, options.suggestedName);
    await writeFile(target, options.data, {flag: "wx"});
    saved = target;
    return {cancelled: false};
  }},
  document: {session: async ({encode, decode}) => ({
    value: notebook,
    readOnly: false,
    change: (value) => { notebook = decode(encode(value)); },
    onReplace: (listener) => { replaceDocument = listener; return {dispose() {}}; },
  })},
  plugin: {request: (operation, input) => input.op === "native-target" ? Promise.resolve({kind:"local"}) : handlers.get(operation)(input, {
    panel: {id: "ui-fixture"}, signal: new AbortController().signal,
  })},
  settings: {
    get: async () => ({groupCount: 3}),
    set: async () => {},
    onDidChange: () => ({dispose() {}}),
  },
};
let lastError;
window.addEventListener("error", (event) => { lastError = event.error; });
const wait = async (get) => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (lastError) throw lastError;
    const value = await get();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Error("Editor state did not arrive: " + window.document.body.textContent.slice(-700));
};
const button = (text, root = window.document) => [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
try {
  window.eval(await readFile("jupyter-notebook/editor/app.js", "utf8"));
  (await wait(() => button("Select Kernel"))).click();
  (await wait(() => button("Start on this computer"))).click();
  await wait(() => window.document.querySelector(".status")?.textContent.includes("Kernel ready"));
  assert.equal(notebook.metadata.kernelspec.name, "python3");
  const excluded = window.document.querySelector('[data-cell="excluded"]');
  excluded.querySelector('[aria-label="Add Group 3"]').click();
  await wait(() => notebook.cells[1].metadata.notebookRunGroups.groupValue === "3");
  (await wait(() => excluded.querySelector('[aria-label="Remove Group 3"]'))).click();
  await wait(() => notebook.cells[1].metadata.notebookRunGroups.groupValue === "");
  for (const groupId of [1, 2, 3]) {
    const run = await wait(() => [...window.document.querySelectorAll(".top > button")].find(
      (b) => b.textContent.includes("Execute Group " + groupId) && !b.disabled,
    ));
    run.click();
    await wait(() => notebook.cells[2].execution_count === groupId * 2);
    assert.equal(notebook.cells[2].outputs[0].text, "first,last\n");
    assert.ok(Date.parse(notebook.cells[2].metadata.execution["iopub.status.idle"]));
    assert.notEqual(notebook.cells[2].metadata.execution["shell.execute_reply"], "2000-01-01T00:00:00Z");
    assert.equal(notebook.cells[1].execution_count, null);
  }
  const menu = window.document.querySelector(".power-tools");
  menu.open = true;
  button("Jupyter Kernel Management", menu).click();
  await wait(() => window.document.querySelector(".kernel-tree")?.textContent.includes("python3"));
  const kernelManager = window.document.querySelector(".kernel-manager");
  const pythonRow = [...kernelManager.querySelectorAll(".kernel-tree details > div")].find((row) => row.textContent.includes("python3"));
  button("Create Jupyter Notebook", pythonRow).click();
  await wait(() => saved);
  assert.equal(JSON.parse(await readFile(saved, "utf8")).metadata.kernelspec.name, "python3");
  button("Close", kernelManager).click();
  await second("start", {local: true, name: "python3"});
  await second("palette");
  commands.get("execute-group-1")();
  focus = false;
  window.dispatchEvent(new window.Event("blur"));
  focus = true;
  window.dispatchEvent(new window.Event("focus"));
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(button("Execute group 1 in this notebook"), undefined);
  assert.equal(notebook.cells[2].execution_count, 6);
  commands.get("execute-group-1")();
  (await wait(() => button("Execute group 1 in this notebook"))).click();
  await wait(() => notebook.cells[2].execution_count === 8);
  const otherKernel = await second("run", {code: "'state' in globals()"});
  const result = await wait(async () => {
    const job = await second("poll", {id: otherKernel.id});
    return job.done ? job.value : null;
  });
  assert.equal(result.outputs[0].data["text/plain"], "False");
  const checkbox = (label) => [...menu.querySelectorAll("label")].find(
    (node) => node.textContent.trim() === label,
  ).querySelector("input");
  checkbox("Contextual Help").click();
  checkbox("Inspect Kernel Messages").click();
  const detail = [...menu.querySelectorAll("select")].find((node) => node.options[1].textContent === "Verbose");
  detail.value = "1";
  detail.dispatchEvent(new window.Event("change", {bubbles: true}));
  await new Promise((resolve) => setTimeout(resolve, 550));
  excluded.querySelector(".python-source").click();
  await wait(() => window.document.body.textContent.includes("Return the number of items"));
  await wait(() => window.document.body.textContent.includes("inspect_reply"));
  button("Copy").click();
  await wait(() => clipboard.includes("inspect_reply"));
  assert.ok(!clipboard.includes("Return the number of items"));
  button("List View").click();
  await wait(() => button("Tree View"));
  button("Clear").click();
  await wait(() => !window.document.querySelectorAll(".context-help")[1].textContent.includes("inspect_reply"));
  console.log("Palette routing rejected the other active frame, confirmed the intended document, and left the second real kernel untouched.");
  console.log("UI refreshed kernels, showed verbose kernel help and switched and cleared the message list.");
  console.log("Notebook UI ran all three groups in order and excluded nonmembers. Membership survived encode/decode.");

  const top = window.document.querySelector(".notebook-toolbar");
  const command = (name) => [...top.children].find(el => el.tagName === "BUTTON" && el.textContent.trim() === name);
  checkbox("Contextual Help").click();
  checkbox("Inspect Kernel Messages").click();
  const note = {id:"heading", cell_type:"markdown", source:"# Validation", metadata:{marker:true}};
  const pause = "import time\nfor _ in range(600):\n    time.sleep(0.1)";
  const cell = id => window.document.querySelector('[data-cell="' + id + '"]');
  const status = id => cell(id)?.querySelector(".cell-execution-status");
  const duration = id => status(id)?.querySelector(".cell-execution-duration")?.textContent;
  notebook = {...notebook, cells:[note, code("seed", "saved_value = 17\nprint(saved_value)", "1"),
    code("slow", pause, "2"), code("sentinel", 'print("reached")')]};
  replaceDocument(notebook);
  await wait(() => window.document.querySelector('[data-cell="slow"]'));
  assert.equal(status("heading"), null);
  assert.equal(status("slow"), null);
  assert.ok(command("Clear All Outputs").disabled);
  assert.ok(command("Execute Group 3").disabled);
  assert.equal(command("Go To"), undefined);
  command("Outline").click();
  await wait(() => button("Validation"));
  command("Code").click();
  await wait(() => notebook.cells.length === 5);
  assert.equal(notebook.cells.find(c=>!["heading","seed","slow","sentinel"].includes(c.id)).cell_type, "code");
  button("Undo", menu).click();
  await wait(() => notebook.cells.length === 4);
  command("Markdown").click();
  await wait(() => notebook.cells.length === 5);
  assert.equal(notebook.cells.find(c=>!["heading","seed","slow","sentinel"].includes(c.id)).cell_type, "markdown");
  button("Undo", menu).click();
  await wait(() => notebook.cells.length === 4);

  command("Run All").click();
  await wait(() => notebook.cells[1].outputs[0]?.text === "17\n" && command("Interrupt"));
  assert.equal(command("Run All"), undefined);
  for (const name of ["Execute Group 1", "View data", "Jupyter Variables"]) assert.ok(command(name).disabled, name);
  assert.equal(command("Restart").disabled, false);
  command("Go To").click();
  await wait(() => lastScroll?.dataset.cell === "slow" && window.document.activeElement === lastScroll);
  await wait(() => status("slow")?.dataset.state === "running" && duration("slow"));
  assert.ok(status("slow").querySelector(".icon-goToRunning"));
  assert.ok(cell("slow").querySelector('.cell-execution-gutter[data-running="true"] .icon-goToRunning'));
  assert.equal(status("seed").dataset.state, "success");
  assert.match(duration("seed"), /^\d+\.\ds$/);
  const seedGutter = cell("seed").querySelector(".result").previousElementSibling;
  assert.equal(seedGutter.textContent, "[" + notebook.cells[1].execution_count + "]");
  assert.equal(seedGutter.previousElementSibling, status("seed"));
  assert.equal(status("sentinel"), null);
  const firstTick = duration("slow");
  cell("sentinel").click();
  await wait(() => cell("sentinel").classList.contains("active") && duration("slow") !== firstTick);
  assert.ok(parseFloat(duration("slow")) > parseFloat(firstTick));
  assert.equal(status("sentinel"), null);
  command("Interrupt").click();
  await wait(() => command("Run All") && notebook.cells[2].outputs.some(out=>out.ename === "KeyboardInterrupt"));
  assert.equal(status("slow").dataset.state, "interrupted");
  assert.ok(!status("slow").querySelector(".icon-goToRunning"));
  const interruptedDuration = duration("slow");
  assert.match(interruptedDuration, /^\d+\.\ds$/);
  assert.equal(notebook.cells[3].execution_count, null);
  assert.equal(command("Go To").title, "Go to Most Recently Failed Cell");
  const interrupted = structuredClone(notebook.cells);
  command("Collapse Code Inputs").click();
  await wait(() => command("Expand Code Inputs"));
  assert.equal(window.document.querySelector("article .python-source"), null);
  assert.equal(cell("heading").querySelector(".markdown h1").textContent, "Validation");
  assert.equal(cell("seed").querySelector(".result pre").textContent, "17\n");
  command("Expand Code Inputs").click();
  await wait(() => cell("seed").querySelector(".python-source"));
  assert.deepEqual(structuredClone(notebook.cells), interrupted);
  command("Clear All Outputs").click();
  await wait(() => command("Clear All Outputs").disabled && !command("Go To"));
  assert.equal(window.document.querySelector(".cell-execution-status"), null);
  assert.ok(notebook.cells.slice(1).every(c=>!c.outputs.length && c.execution_count === null && !c.metadata.execution));
  assert.deepEqual(structuredClone(notebook.cells[0]), note);
  assert.equal(notebook.cells[1].metadata.notebookRunGroups.groupValue, "1");
  button("Undo", menu).click();
  await wait(() => notebook.cells[2].outputs.some(out=>out.ename === "KeyboardInterrupt"));
  assert.equal(JSON.stringify(notebook.cells), JSON.stringify(interrupted));
  assert.equal(status("slow").dataset.state, "interrupted");
  assert.equal(duration("slow"), interruptedDuration);
  command("Execute Group 2").click();
  await wait(() => command("Interrupt") && status("slow")?.dataset.state === "running");
  command("Restart").click();
  button("Cancel", await wait(() => window.document.querySelector(".restart-confirm"))).click();
  await wait(() => !window.document.querySelector(".restart-confirm"));
  assert.ok(command("Interrupt"));
  const beforeClear = duration("slow");
  command("Clear All Outputs").click();
  await wait(() => !status("seed") && !notebook.cells[2].outputs.length);
  assert.equal(status("slow").dataset.state, "running");
  await wait(() => parseFloat(duration("slow")) > parseFloat(beforeClear));
  command("Restart").click();
  button("Restart Kernel", await wait(() => window.document.querySelector(".restart-confirm"))).click();
  await wait(() => command("Run All") && window.document.querySelector(".status")?.textContent.includes("Kernel restarted"));
  assert.equal(status("slow").dataset.state, "interrupted");
  assert.ok(!status("slow").querySelector(".icon-goToRunning"));
  const restartedDuration = duration("slow");
  assert.match(restartedDuration, /^\d+\.\ds$/);
  assert.equal(notebook.cells[3].execution_count, null);
  command("Execute Group 1").click();
  await wait(() => notebook.cells[1].execution_count === 1);
  assert.equal(duration("slow"), restartedDuration);
  console.log("Toolbar inserted cells, navigated, interrupted and restarted a real kernel, skipped queued cells and undid Clear All Outputs.");

  // Open saved cells with a full timing pair, a missing boundary, and no timing metadata.
  const timed = {...code("timed", "answer = 42"), execution_count: 1,
    metadata: {execution: {"iopub.status.busy": "2020-01-01T12:00:00Z", "iopub.status.idle": "2020-01-01T12:01:02.345Z"}}};
  const partial = {...code("partial", "pass"), execution_count: 2,
    metadata: {execution: {"shell.execute_reply": "2020-01-01T12:05:00Z"}}};
  const untimed = {...code("untimed", "raise ValueError('example')"), execution_count: 3};
  notebook = {...notebook, cells: [timed, partial, untimed]};
  replaceDocument(notebook);
  await wait(() => duration("timed"));
  assert.equal(status("timed").dataset.state, "success");
  assert.equal(duration("timed"), "1m 2.3s");
  for (const id of ["partial", "untimed"]) {
    assert.equal(status(id).dataset.state, "success");
    assert.equal(duration(id), undefined);
  }
  assert.equal(command("Clear All Outputs").disabled, false);
  command("Clear All Outputs").click();
  await wait(() => !window.document.querySelector(".cell-execution-status"));
  assert.ok(notebook.cells.every(c => c.execution_count === null && !c.metadata.execution));
  cell("untimed").querySelector('[aria-label="Run cell"]').click();
  await wait(() => status("untimed")?.dataset.state === "failed");
  assert.match(duration("untimed"), /^\d+\.\ds$/);
  assert.equal(notebook.cells[2].outputs[0].ename, "ValueError");
  assert.equal(status("timed"), null);
  console.log("Packaged cell status passed live timing across selection, success, error, interrupt, restart, clear, undo and saved timing metadata.");
} finally {
  window.close();
  await deactivate();
  await rm(join(sandbox, "Notebook.ipynb"), {force: true});
  await import("node:fs/promises").then(({ rmdir }) => rmdir(sandbox));
}
