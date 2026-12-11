import React, { useState } from "react";
import { headings } from "../jupyter-notebook/editor/model";
export function Outline({
  cells,
  jump,
  current,
  closedIds,
  onFold,
  cellKey: key,
}) {
  const [search, query] = useState(""),
    [symbols, setSymbols] = useState(false);
  const closed = new Set(closedIds),
    fold = (s) => onFold([...s]);
  const rows = React.useMemo(() => {
    const ancestors = [],
      out = [];
    cells.forEach((c) =>
      headings(c, symbols).forEach((h) => {
        while (ancestors.length && ancestors.at(-1).level >= h.level)
          ancestors.pop();
        const row = {
          ...h,
          cell: key(c),
          id: key(c) + ":" + h.line,
          parents: ancestors.map((x) => x.id),
          depth: ancestors.length,
        };
        out.push(row);
        ancestors.push(row);
      }),
    );
    return out;
  }, [cells, symbols]);
  return (
    <aside>
      <header>OUTLINE</header>
      <input
        type="search"
        aria-label="Search outline"
        placeholder="Find heading…"
        value={search}
        onChange={(e) => query(e.target.value)}
      />
      <div>
        <button onClick={() => fold(new Set(rows.map((r) => r.id)))}>
          Collapse all
        </button>
        <button onClick={() => fold(new Set())}>Expand</button>
      </div>
      <label>
        <input
          type="checkbox"
          checked={symbols}
          onChange={(e) => setSymbols(e.target.checked)}
        />{" "}
        Python symbols
      </label>
      {rows.map((r, i) => {
        if (
          search
            ? !r.title.toLowerCase().includes(search.toLowerCase())
            : r.parents.some((id) => closed.has(id))
        )
          return null;
        const parent = rows[i + 1]?.depth > r.depth;
        return (
          <div
            key={r.id}
            className={"entry " + (current === r.id ? "current" : "")}
            style={{ paddingLeft: r.depth * 9 }}
          >
            <button
              disabled={!parent}
              aria-label={"Fold " + r.title}
              onClick={() => {
                const next = new Set(closed);
                if (next.has(r.id)) next.delete(r.id);
                else next.add(r.id);
                fold(next);
              }}
            >
              {parent ? (closed.has(r.id) ? "▸" : "▾") : "·"}
            </button>
            <button onClick={() => jump(r)}>{r.title || "(heading)"}</button>
          </div>
        );
      })}
    </aside>
  );
}
