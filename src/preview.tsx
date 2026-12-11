import React, { useMemo } from "react";
import { pythonColors } from "./python-theme";

export function Preview({ text, pythonCode }) {
  const lines = useMemo(() => text.split(/\r?\n/), [text]);
  const tokens = useMemo(
    () =>
      pythonCode && text.length < 100000
        ? window.notebookMonaco?.editor.tokenize(text, "python")
        : null,
    [pythonCode, text],
  );
  return (
    <div className="source-preview">
      <pre aria-hidden="true" className="gutter">
        {lines.map((_, i) => i + 1).join("\n")}
      </pre>
      <pre>
        {tokens
          ? lines.map((line, i) => (
              <React.Fragment key={i}>
                {tokens[i].map(({ offset, type }, j, row) => (
                  <span
                    key={offset}
                    style={{ color: pythonColors[type.split(".")[0]] }}
                  >
                    {line.slice(offset, row[j + 1]?.offset)}
                  </span>
                ))}
                {i < lines.length - 1 ? "\n" : " "}
              </React.Fragment>
            ))
          : text || " "}
      </pre>
    </div>
  );
}
export function useCellViewport(force, initialVisible) {
  const ref = React.useRef(null),
    height = React.useRef(110),
    [visible, setVisible] = React.useState(initialVisible);
  React.useEffect(() => {
    const el = ref.current;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting && el.offsetHeight)
          height.current = el.offsetHeight;
        setVisible(entry.isIntersecting);
      },
      { root: el.closest("main"), rootMargin: "600px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, visible: visible || force, height: height.current };
}
