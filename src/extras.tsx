import React from "react";
import { sourceText } from "../jupyter-notebook/editor/model";
export function ExtraTools({ nb, readOnly, raw, report }) {
  function exportPython() {
    const output = nb.cells
      .map((c) =>
        c.cell_type === "code"
          ? "# %%\n" + sourceText(c.source)
          : "# %% [" +
            c.cell_type +
            "]\n" +
            sourceText(c.source)
              .split("\n")
              .map((s) => "# " + s)
              .join("\n"),
      )
      .join("\n\n");
    orca.files
      .saveAs({
        suggestedName: "notebook.py",
        mimeType: "text/plain",
        data: output,
      })
      .catch((e) => report(e.message));
  }
  return (
    <>
      <button onClick={exportPython}>Export Python…</button>
      <button disabled={readOnly} onClick={raw}>Convert to Raw</button>
    </>
  );
}
