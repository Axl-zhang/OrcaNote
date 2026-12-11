export const sourceText = (v: any): string =>
  Array.isArray(v) ? v.join("") : String(v ?? "");
export function decode(text: string) {
  const n = JSON.parse(text);
  if (
    n?.nbformat !== 4 ||
    !Array.isArray(n.cells) ||
    !n.cells.every(
      (c: any) =>
        c &&
        typeof c === "object" &&
        typeof c.cell_type === "string" &&
        (typeof c.source === "string" ||
          (Array.isArray(c.source) &&
            c.source.every((s: any) => typeof s === "string"))),
    )
  )
    throw Error("This editor requires a valid nbformat 4 notebook.");
  const ids = n.cells
    .map((c: any) => c.id)
    .filter((id: any) => typeof id === "string");
  if (new Set(ids).size !== ids.length)
    throw Error("Duplicate cell IDs. Resolve them in Source before editing.");
  return n;
}
export function newCell(type: string) {
  return {
    id: crypto.randomUUID(),
    cell_type: type,
    metadata: {},
    source: "",
    ...(type === "code" ? { outputs: [], execution_count: null } : {}),
  };
}
type Heading = { level: number; title: string; line: number };
const headingCaches = [
  new WeakMap<object, Heading[]>(),
  new WeakMap<object, Heading[]>(),
];
export function headings(cell: any, symbols = false) {
  const cache = headingCaches[Number(symbols)],
    previous = cache.get(cell);
  if (previous) return previous;
  const entries: Heading[] = [];
  cache.set(cell, entries);
  if (cell.cell_type !== "markdown" && (!symbols || cell.cell_type !== "code"))
    return entries;
  const lines = sourceText(cell.source).split(/\r?\n/);
  let fence = "",
    length = 0;
  lines.forEach((line, i) => {
    if (cell.cell_type === "markdown") {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (marker) {
        if (!fence) {
          fence = marker[1][0];
          length = marker[1].length;
        } else if (
          marker[1][0] === fence &&
          marker[1].length >= length &&
          !line.slice(marker[0].length).trim()
        )
          fence = "";
        return;
      }
      if (fence) return;
      const h = /^ {0,3}(#{1,6})(?:\s+|$)(.*)$/.exec(line);
      if (h)
        entries.push({
          level: h[1].length,
          title: h[2].replace(/\s+#+\s*$/, "").trim(),
          line: i,
        });
      else if (i && lines[i - 1].trim() && /^ {0,3}(=+|-+)\s*$/.test(line))
        entries.push({
          level: line.trim()[0] === "=" ? 1 : 2,
          title: lines[i - 1].trim(),
          line: i - 1,
        });
    } else if (symbols && cell.cell_type === "code") {
      const s = /^([ \t]*)(?:async\s+)?(def|class)\s+([\w]+)\s*[:(]/.exec(line);
      if (s) entries.push({ level: s[1] ? 6 : 5, title: s[3], line: i });
    }
  });
  return entries;
}
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
const object = (v: any) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
// A concurrent edit to the same scalar keeps the external value and a recoverable local copy.
export function merge(base: any, outside: any, mine: any) {
  const conflicts: any[] = [];
  function reconcile(b: any, o: any, m: any, path: string[]): any {
    if (same(m, b) || same(o, m)) return o;
    if (same(o, b)) return m;
    if (
      path.length === 1 &&
      path[0] === "cells" &&
      [b, o, m].every(
        (a) =>
          Array.isArray(a) &&
          a.every((c) => typeof c.id === "string") &&
          new Set(a.map((c) => c.id)).size === a.length,
      )
    ) {
      const ids = (a: any[]) => a.map((c) => c.id);
      const order = same(ids(o), ids(b)) ? ids(m) : ids(o);
      const indexes = [b, o, m].map(
        (a) => new Map(a.map((c: any) => [c.id, c])),
      );
      return [...new Set([...order, ...ids(m), ...ids(o)])]
        .map((id) =>
          reconcile(
            indexes[0].get(id),
            indexes[1].get(id),
            indexes[2].get(id),
            [...path, id],
          ),
        )
        .filter((x) => x !== undefined);
    }
    if ([b, o, m].every(object)) {
      return Object.fromEntries(
        [...new Set([...Object.keys(o), ...Object.keys(m)])]
          .map((k) => [k, reconcile(b[k], o[k], m[k], [...path, k])])
          .filter(([, v]) => v !== undefined),
      );
    }
    conflicts.push({ path, local: m ?? null, deleted: m === undefined });
    return o;
  }
  const result = reconcile(base, outside, mine, []);
  if (conflicts.length) {
    result.metadata = {
      ...result.metadata,
      orca_merge_conflicts: [
        ...(Array.isArray(result.metadata?.orca_merge_conflicts)
          ? result.metadata.orca_merge_conflicts
          : []),
        ...conflicts,
      ],
    };
  }
  return result;
}
