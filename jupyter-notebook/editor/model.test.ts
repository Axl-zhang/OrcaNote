import { assert, test, mockEditorHost } from "orca/testing";
import { decode, headings, merge } from "./model";
const notebook = (source: string) => ({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { unknown: true },
  cells: [
    { id: "x", cell_type: "markdown", metadata: {}, attachments: {}, source },
  ],
});
test("headings skip fenced code", () =>
  assert.deepEqual(
    headings(notebook("# Title\n~~~\n# fake\n~~~\n### Inner").cells[0]).map(
      (x) => x.title,
    ),
    ["Title", "Inner"],
  ));
test("concurrent changes keep both field values", () => {
  const b = notebook("one");
  const m = notebook("two");
  const o = notebook("external");
  const r = merge(b, o, m);
  assert.equal(r.cells[0].source, "external");
  assert.equal(r.metadata.orca_merge_conflicts[0].local, "two");
});
test("editor flush preserves external fields and pending cell edits", async () => {
  const base = notebook("first"),
    host = mockEditorHost({ text: JSON.stringify(base) });
  const s = await orca.document!.session({
    decode: (c) => decode(c.kind === "text" ? c.text : ""),
    encode: (n) => ({ kind: "text", text: JSON.stringify(n) }),
    merge,
  });
  s.change(notebook("second"));
  host.replace(JSON.stringify({ ...base, extra: "untouched" }));
  await host.flush();
  const n = JSON.parse(host.text!);
  assert.equal(n.extra, "untouched");
  assert.equal(n.cells[0].source, "second");
  assert.deepEqual(n.cells[0].attachments, {});
  s.dispose();
  host.dispose();
});
