import React from "react";

const paths = {
  run: "M4 2.5 13 8 4 13.5Z",
  runAll: "M5.5 1.8 14 7l-8.5 5.2Z M2.2 4v9a1.4 1.4 0 0 0 2.1 1.2l7.3-4.3",
  interrupt: "M3 3h10v10H3z",
  restart: "M2.3 3v4h4 M2.6 6.7a5.5 5.5 0 1 1 .8 4.6",
  clearOutputs: "M1.5 2l4 4 M5.5 2l-4 4 M8 4h6.5 M2 9h12.5 M2 13h12.5",
  goToRunning: "M2.4 6.5a5.7 5.7 0 0 1 9.7-2.7l1.3 1.5 M13.5 1.7v3.7H9.8 M13.6 9.5a5.7 5.7 0 0 1-9.7 2.7l-1.3-1.5 M2.5 14.3v-3.7h3.7",
  goToFailed: "M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Z M5.7 5.7l4.6 4.6 M10.3 5.7l-4.6 4.6",
  viewData: "M7.5 11.5h-6v-9h11v4 M1.5 5.5h11 M1.5 8.5h6 M5.5 2.5v9 M9 7.5h6l-2.3 3v2.2l-1.5 1v-3.2Z",
  variables: "M1.5 3h13v10h-13z M4 6h1l1.5 4L8 6h1 M11 6h1 M11 8.5h1",
  edit: "M3 10.5 10.5 3 13 5.5 5.5 13H3Z M9 4.5l2.5 2.5",
  copy: "M6 5h7v9H6z M10 3H3v9",
  up: "M4 7l4-4 4 4 M8 3v10",
  down: "M4 9l4 4 4-4 M8 3v10",
  delete: "M2.5 4.5h11 M6 4.5V2.8h4v1.7 M4.5 5l.7 8h5.6l.7-8 M7 7v4 M9 7v4",
  plus: "M8 3v10 M3 8h10",
  minus: "M3 8h10",
  outline: "M6 4h8 M6 8h8 M6 12h8 M2 4h1 M2 8h1 M2 12h1",
  kernel: "M5 3h6l1 7H4z M3 10h10v3H3z M7 6h2 M7 11.5h2",
  fold: "M4.5 6 8 9.5 11.5 6",
  unfold: "M6 4.5 9.5 8 6 11.5",
  grip: "M6 4h.1 M10 4h.1 M6 8h.1 M10 8h.1 M6 12h.1 M10 12h.1",
  more: "M3 8h.1 M8 8h.1 M13 8h.1",
};

export function Icon({ name, group }: { name: keyof typeof paths; group?: number }) {
  return <svg className={`notebook-icon icon-${name}`} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
    {name === "run" && group ? <g fill="none" stroke="currentColor" strokeLinecap="round">
      {Array.from({ length: group }, (_, index) => <path key={index} d={`M${8 - index * 3} 2.5v11`} strokeWidth="1.5" />)}
      <path d="m11 3 3 2-3 2" />
    </g> : <>
      <path d={paths[name]} fill="none" stroke="currentColor" strokeWidth={name === "more" || name === "grip" ? 2 : 1.1} strokeLinecap="round" strokeLinejoin="round"
        transform={group ? "translate(0 1) scale(.65)" : undefined} />
      {group && <text x="9" y="13" fill="currentColor" fontSize="8">{group}</text>}
    </>}
  </svg>;
}
