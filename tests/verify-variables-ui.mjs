// Drive both toolbar entries through the packaged editor and a real local kernel.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { JSDOM } from "jsdom";
import activate, { deactivate } from "../jupyter-notebook/kernel.mjs";

const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
  runScripts: "outside-only", pretendToBeVisual: true,
});
const { document } = window;
const handlers = new Map();
activate({ panels: { handle: (name, fn) => handlers.set(name, fn) } });
window.structuredClone = structuredClone;
window.IntersectionObserver = class {
  constructor(callback) { this.callback = callback; }
  observe() { this.callback([{ isIntersecting: true }]); }
  disconnect() {}
};
const context = { panel: { id: "viewer-ui" }, signal: new AbortController().signal };
let notebook = { nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [
  { id: "demo", cell_type: "code", source: "rows = [[i, '<img src=x>'] for i in range(40)]\nvalues = {'value': 123}",
    metadata: {}, outputs: [], execution_count: null },
] };
const ops = [];
window.orca = {
  document: { session: async () => ({ value: notebook, readOnly: false,
    change: n => { notebook = n; }, onReplace: () => ({ dispose() {} }) }) },
  settings: { get: async () => ({}), onDidChange: () => ({ dispose() {} }) },
  plugin: { request: (channel, input) => {
    ops.push(input.op);
    return input.op === "native-target" ? Promise.resolve({ kind: "local" }) : handlers.get(channel)(input, context);
  } },
};
let uiError;
window.addEventListener("error", e => { uiError = e.error; });
const panel = () => document.querySelector(".variable-panel");
const button = (label, scope = document) => [...(scope?.querySelectorAll("button") || [])].find(b => b.textContent.trim() === label);
async function wait(find) {
  for (let i = 0; i < 400; i++) {
    if (uiError) throw uiError;
    const result = find();
    if (result) return result;
    await sleep(50);
  }
  throw Error("Timed out. Editor content: " + document.body.textContent.slice(-800));
}
try {
  window.eval(await readFile(new URL("../jupyter-notebook/editor/app.js", import.meta.url), "utf8"));
  (await wait(() => button("Jupyter Variables"))).click();
  (await wait(() => button("Select Kernel", panel()))).click();
  assert.equal(ops.includes("variables"), false);
  (await wait(() => button("Start on this computer"))).click();
  await wait(() => panel().textContent.includes("No variables in this kernel"));
  button("Run All").click();
  const viewRows = await wait(() => panel().querySelector('[aria-label="View data for rows"]'));
  assert.equal(notebook.cells[0].execution_count, 1);
  const saved = JSON.stringify(notebook);
  viewRows.click();
  await wait(() => panel().querySelector('[aria-label="Data for rows"]'));
  assert.equal(panel().querySelector("img"), null);
  assert.ok(panel().textContent.includes("<img src=x>"));
  panel().querySelector('[aria-label="Next rows"]').click();
  await wait(() => panel().textContent.includes("Rows 17–32 of 40"));
  assert.equal(panel().querySelector("tbody td").textContent, "16");
  button("Back to variables", panel()).click();
  await wait(() => panel().querySelector('[aria-label="Kernel variables"]'));
  button("View data", document.querySelector(".top")).click();
  const picker = await wait(() => panel().querySelector('[aria-label="Data variable"]'));
  picker.selectedIndex = [...picker.options].findIndex(option => option.textContent.startsWith("values ·"));
  picker.dispatchEvent(new window.Event("change", { bubbles: true }));
  await wait(() => panel().querySelector('[aria-label="Data for values"]'));
  assert.ok(panel().textContent.includes("123"));
  const count = ops.filter(op => op === "variable-data").length;
  button("Refresh", panel()).click();
  await wait(() => ops.filter(op => op === "variable-data").length > count && panel().textContent.includes("123"));
  panel().querySelector('[aria-label="Close View data"]').click();
  await wait(() => !panel());
  assert.equal(JSON.stringify(notebook), saved);
  console.log("Both toolbar buttons passed: kernel selection, automatic refresh, paging, data selection, escaped HTML and unchanged notebook.");
} finally {
  window.close();
  await deactivate();
}
