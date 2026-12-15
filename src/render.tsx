import React, { useEffect, useState } from "react";
import { marked } from "marked";
import { clean, cleanSvg } from "./sanitize";
import katex from "katex";
import "katex/dist/katex.min.css";
import { sourceText as str } from "../jupyter-notebook/editor/model";
function math(text: string, displayMode: boolean) {
  return katex.renderToString(text, {
    throwOnError: false,
    trust: false,
    strict: "ignore",
    displayMode,
    maxSize: 20,
    maxExpand: 200,
  });
}
export function Markdown({ text, outputImages = false }: { text: string; outputImages?: boolean }) {
  const html = React.useMemo(() => {
    const root = document.createElement("div");
    root.innerHTML = clean(marked.parse(text, { async: false }) as string, outputImages);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (node.parentElement?.closest("code,pre")) continue;
      const value = node.textContent || "",
        pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
      let start = 0;
      const f = document.createDocumentFragment();
      for (const m of value.matchAll(pattern)) {
        f.append(value.slice(start, m.index));
        const el = document.createElement("span");
        el.innerHTML = math(m[1] ?? m[2], !!m[1]);
        f.append(el);
        start = m.index + m[0].length;
      }
      if (start) {
        f.append(value.slice(start));
        node.replaceWith(f);
      }
    }
    return root.innerHTML;
  }, [text, outputImages]);
  return (
    <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
function TableHtml({ html }) {
  const [page, set] = useState(0);
  const parsed = React.useMemo(() => {
    const el = document.createElement("div");
    el.innerHTML = clean(html, true);
    return el;
  }, [html]);
  const table = parsed.querySelector("tbody"),
    rows = table?.children.length || 0;
  const current = Math.min(page, Math.max(0, Math.ceil(rows / 40) - 1));
  const content = React.useMemo(() => {
    if (rows <= 40) return parsed.innerHTML;
    const clone = parsed.cloneNode(true) as HTMLElement,
      body = clone.querySelector("tbody");
    body.replaceChildren(
      ...Array.from(table.children)
        .slice(current * 40, (current + 1) * 40)
        .map((x) => x.cloneNode(true)),
    );
    return clone.innerHTML;
  }, [parsed, current]);
  return (
    <>
      <div dangerouslySetInnerHTML={{ __html: content }} />
      {rows > 40 && (
        <div>
          <button disabled={!current} onClick={() => set(current - 1)}>
            Previous
          </button>{" "}
          {current + 1} / {Math.ceil(rows / 40)}{" "}
          <button
            disabled={(current + 1) * 40 >= rows}
            onClick={() => set(current + 1)}
          >
            Next
          </button>
        </div>
      )}
    </>
  );
}
let plotting;
function Plot({ spec }) {
  const ref = React.useRef(null),
    [error, set] = useState("");
  useEffect(() => {
    let live = true;
    const el = ref.current;
    plotting ??= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "./plotly.min.js";
      s.onload = () => resolve(window.Plotly);
      s.onerror = reject;
      document.head.append(s);
    });
    plotting
      .then(async (p) => {
        if (!live) return;
        const data = spec.data
          .filter((t) => ["scatter", "bar", "pie", undefined].includes(t.type))
          .map((t) =>
            Object.fromEntries(
              Object.entries(t)
                .filter(
                  ([k, v]) =>
                    [
                      "type",
                      "mode",
                      "name",
                      "x",
                      "y",
                      "labels",
                      "values",
                    ].includes(k) &&
                    (typeof v === "string" ||
                      (Array.isArray(v) &&
                        v.every(
                          (x) =>
                            x === null ||
                            ["number", "string"].includes(typeof x),
                        ))),
                )
                .map(([k, v]) => [
                  k,
                  typeof v === "string"
                    ? v.replaceAll("<", "&lt;")
                    : Array.isArray(v)
                      ? v.map((x) =>
                          typeof x === "string" ? x.replaceAll("<", "&lt;") : x,
                        )
                      : v,
                ]),
            ),
          );
        if (!data.length) throw Error("Unsupported Plotly trace");
        await p.newPlot(
          el,
          data,
          { font: { size: 10 }, margin: { l: 45, r: 16, t: 30, b: 40 }, height: 280 },
          { displayModeBar: false, responsive: true },
        );
      })
      .catch(() => {
        if (live) set("Plotly preview unavailable");
      });
    return () => {
      live = false;
      window.Plotly?.purge(el);
    };
  }, [spec]);
  return (
    <>
      <div ref={ref} />
      {error}
    </>
  );
}
function TextOutput({ text, className = "" }) {
  const lines = text.split("\n");
  if (lines.length <= 100) return <pre className={className}>{text}</pre>;
  return <details>
    <summary>Show {lines.length} lines of output</summary>
    <pre className={className}>{text}</pre>
  </details>;
}
export function Output({ item: o }) {
  if (!o || typeof o !== "object") return null;
  if (o.output_type === "stream")
    return (
      <TextOutput className={o.name === "stderr" ? "err" : ""} text={str(o.text)} />
    );
  if (o.output_type === "error")
    return (
      <pre className="err">
        {(Array.isArray(o.traceback)
          ? o.traceback.join("\n")
          : str(o.evalue)
        ).replace(/\x1b\[[0-9;]*m/g, "")}
      </pre>
    );
  const d = o.data || {};
  if (d["application/vnd.plotly.v1+json"])
    return <Plot spec={d["application/vnd.plotly.v1+json"]} />;
  for (const mime of ["image/png", "image/jpeg"])
    if (d[mime])
      return (
        <img
          loading="lazy"
          alt="Kernel output"
          src={"data:" + mime + ";base64," + str(d[mime]).replace(/\s/g, "")}
        />
      );
  if (d["image/svg+xml"]) {
    const svg = cleanSvg(str(d["image/svg+xml"]));
    return (
      <img
        loading="lazy"
        alt="SVG output"
        src={"data:image/svg+xml," + encodeURIComponent(svg)}
      />
    );
  }
  if (d["text/html"]) return <TableHtml html={str(d["text/html"])} />;
  if (d["text/markdown"]) return <Markdown text={str(d["text/markdown"])} outputImages />;
  if (d["text/latex"])
    return (
      <span
        dangerouslySetInnerHTML={{
          __html: math(str(d["text/latex"]).replace(/^\$+|\$+$/g, ""), true),
        }}
      />
    );
  return (
    <TextOutput text={d["text/plain"]
      ? str(d["text/plain"])
      : JSON.stringify(d["application/json"] ?? Object.keys(d), null, 2)} />
  );
}
