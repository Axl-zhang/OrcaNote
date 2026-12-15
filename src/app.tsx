import { Icon } from "./icons";
import { CellExecutionStatus } from "./cell-execution-status";
import { Outline } from "./outline";
import React, {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  decode,
  merge,
  newCell,
  sourceText,
  headings,
} from "../jupyter-notebook/editor/model";
import { Markdown, Output } from "./render";
import { ImageMenu } from "./image-menu";
import { Preview, useCellViewport } from "./preview";
import { ExtraTools } from "./extras";
import { download } from "./paired-transfer";
import { RemoteNotebook } from "./remote-view";
import { KernelChoice } from "./kernel-choice";
import { VariableViewer } from "./variable-viewer";
import { pythonFont, pythonTheme } from "./python-theme";
import "./style.css";
import "./notebook-toolbar.css";

const root = createRoot(document.getElementById("root"));
const ids = new WeakMap();
function key(c) {
  if (typeof c.id === "string") return c.id;
  if (!ids.has(c)) ids.set(c, crypto.randomUUID());
  return ids.get(c);
}
const editorInstance = crypto.randomUUID();
const rpc = async (op, fields = {}) => {
  let r;
  const deadline=Date.now()+120000;
  for (;;) {
    try {
      r=await orca.plugin.request("notebook.kernel",{op,...fields,editorInstance},
        {timeoutMs:op === "restore-kernel" ? 120000 : 65000});
      break;
    } catch(error) {
      const throttled=error.code==="rate_limited" || error.code==="too_many_requests" ||
        /too many (requests|messages)|rate.limit|请求过多/i.test(error.message);
      if(!throttled || Date.now()>=deadline)throw error;
      await wait(Math.max(1200,Math.min(30000,error.retryAfterMs || 2200)));
    }
  }
  if (r.error) throw Error(r.error);
  if (op === "poll" && r.done && r.transfer)
    return {...r, value:JSON.parse(await download(rpc,"paired-result-part",r.transfer,{id:fields.id}))};
  return r;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function Code({ text, onChange, onCursor }) {
  const host = useRef(null),
    latest = useRef({ text, onChange }),
    editor = useRef(null),
    [fallback, setFallback] = useState(false);
  latest.current = { text, onChange, onCursor };
  useLayoutEffect(() => {
    const m = window.notebookMonaco;
    try {
      if (!m) throw Error("Monaco unavailable");
      const model = m.editor.createModel(latest.current.text, "python");
      const e = m.editor.create(host.current, {
        model,
        theme: pythonTheme,
        ...pythonFont,
        bracketPairColorization: { enabled: false },
        renderLineHighlight: "none",
        padding: { top: 7, bottom: 7 },
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        overviewRulerLanes: 0,
        lineNumbersMinChars: 3,
        folding: false,
        contextmenu: false,
        quickSuggestions: false,
        wordBasedSuggestions: "off",
        glyphMargin: false,
        accessibilitySupport: "on",
        ariaLabel: "Python cell source",
      });
      editor.current = e;
      e.onDidChangeModelContent(() => {
        const value = e.getValue();
        if (value !== latest.current.text) latest.current.onChange(value);
      });
      function cursor() {
        const position = e.getPosition();
        if (position) latest.current.onCursor(e.getValue(), model.getOffsetAt(position));
      }
      e.onDidChangeCursorPosition(cursor);
      e.onDidChangeModelContent(cursor);
      e.focus();
      cursor();
    } catch {
      setFallback(true);
    }
    return () => {
      const e = editor.current;
      if (e) {
        const m = e.getModel();
        e.dispose();
        m?.dispose();
        editor.current = null;
      }
    };
  }, []);
  useEffect(() => {
    const e = editor.current;
    if (e && e.getValue() !== text) e.setValue(text);
  }, [text]);
  return fallback ? (
    <textarea
      autoFocus
      className="edit python-source"
      value={text}
      onChange={(e) => onChange(e.target.value)}
    />
  ) : (
    <div
      className="code python-source"
      ref={host}
      style={{
        height: Math.min(
          520,
          Math.max(60, text.split("\n").length * pythonFont.lineHeight + 16),
        ),
      }}
    />
  );
}
const Cell = memo(function Cell({
  cell,
  active,
  editing,
  status,
  ops,
  chosen,
  collapsed,
  inputsHidden,
  groups,
  groupIcons,
  executeIcons,
  readOnly,
  initialVisible,
  busy,
}) {
  const id = key(cell),
    text = sourceText(cell.source),
    type = cell.cell_type;
  const act = (op) => ops.current.action(op, id);
  const vp = useCellViewport(editing || active, initialVisible);
  const compactCode = type === "code" && (inputsHidden || collapsed);
  const executionMarker = !collapsed && type === "code" && (status?.state === "running" || cell.execution_count != null) && (
    <div className="cell-execution-gutter" data-running={status?.state === "running"}>
      {status?.state === "running"
        ? <span title="Executing cell"><Icon name="goToRunning" /></span>
        : <span title={"Execution count: " + cell.execution_count}>[{cell.execution_count}]</span>}
    </div>
  );
  return (
    <article
      ref={vp.ref}
      style={vp.visible ? undefined : { height: vp.height }}
      data-cell={id}
      data-type={type}
      data-compact-code={compactCode || undefined}
      tabIndex={-1}
      className={chosen ? "active" : ""}
      onClick={(e) => ops.current.select(id, e.shiftKey && !editing)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        ops.current.drop(id);
      }}
    >
      {vp.visible && (
        <>
          <div className="bar">
            {executeIcons && groups.some((g) => groupValue(cell).includes(String(g))) && (
              <details className="run-menu" onClick={(event) => event.stopPropagation()}>
                <summary aria-label="Run options" title="Run options"><Icon name="fold" /></summary>
                <div className="menu">
                  {groups.filter((g) => groupValue(cell).includes(String(g))).map((g) => (
                    <button key={g} disabled={readOnly || busy} onClick={(event) => {
                      event.currentTarget.closest("details").open = false;
                      act("execute-group-" + g);
                    }}>Execute Group {g}</button>
                  ))}
                </div>
              </details>
            )}
            {type === "code" && <button className="cell-run" title="Run cell" aria-label="Run cell" disabled={readOnly || busy} onClick={() => act("run")}>
              <Icon name="run" />
            </button>}
            <button className="cell-fold" title={collapsed ? "Expand cell" : "Collapse cell"} aria-label={collapsed ? "Expand cell" : "Collapse cell"} onClick={() => act("fold")}>
              <Icon name={collapsed ? "unfold" : "fold"} />
            </button>
            {compactCode && executionMarker}
            {compactCode && <CellExecutionStatus cell={cell} runtime={status} />}
            <span className="ops" role="toolbar" aria-label="Cell actions">
              <button draggable onDragStart={() => (ops.current.drag = id)} title="Drag cell" aria-label="Drag cell"><Icon name="grip" /></button>
              {[["edit", "Edit cell"], ["copy", "Duplicate cell"]].map(([op, label]) => (
                <button key={op} title={label} aria-label={label} disabled={readOnly} onClick={event => {
                  event.stopPropagation();
                  act(op);
                }}><Icon name={op} /></button>
              ))}
              <details className="cell-more" onClick={(event) => event.stopPropagation()}>
                <summary title="More cell actions" aria-label="More cell actions"><Icon name="more" /></summary>
                <div className="menu">
                  {[["up", "Move cell up"], ["down", "Move cell down"]].map(([op, title]) => (
                    <button key={op} disabled={readOnly} onClick={() => act(op)}><Icon name={op} />{title}</button>
                  ))}
                </div>
              </details>
              <button title="Delete cell" aria-label="Delete cell" disabled={readOnly} onClick={(event) => { event.stopPropagation(); act("delete"); }}><Icon name="delete" /></button>
              {groups.length > 0 && <span aria-hidden="true" className="tool-divider" />}
              {groups.map((g) => {
                const member = groupValue(cell).includes(String(g));
                const title = (member ? "Remove" : "Add") + " Group " + g;
                return <React.Fragment key={g}>
                  <button title={title} aria-label={title} disabled={readOnly} onClick={(event) => {
                    event.stopPropagation();
                    act("toggle-group-" + g);
                  }}><Icon name={member ? "minus" : "plus"} group={g} /></button>
                  {groupIcons && member && <button title={"Execute Group " + g} aria-label={"Execute Group " + g} disabled={readOnly || busy} onClick={() => act("execute-group-" + g)}><Icon name="run" group={g} /></button>}
                </React.Fragment>;
              })}
            </span>
          </div>
          {!collapsed && !(inputsHidden && type === "code") && (
            <>
              {editing && type === "code" ? (
                <Code text={text} onChange={(s) => ops.current.change(id, s)} onCursor={(code, offset) => ops.current.cursor(id, code, offset)} />
              ) : editing ? (
                <textarea
                  className="edit"
                  autoFocus
                  rows={Math.min(22, Math.max(3, text.split("\n").length))}
                  value={text}
                  onChange={(e) => ops.current.change(id, e.target.value)}
                />
              ) : type === "markdown" ? (
                <div onDoubleClick={() => act("edit")}>
                  <Markdown text={text || "Double-click to write Markdown"} />
                </div>
              ) : (
                <div
                  className={type === "code" ? "code python-source" : "code"}
                  onClick={(e) => {
                    e.stopPropagation();
                    act("edit");
                  }}
                >
                  <Preview text={text} pythonCode={type === "code"} />
                </div>
              )}
              {type === "code" && <span className="cell-language">Python</span>}
            </>
          )}
          {type === "code" && !compactCode && <CellExecutionStatus cell={cell} runtime={status} />}
          {!compactCode && executionMarker}
          {!collapsed && type === "code" && Array.isArray(cell.outputs) && cell.outputs.length > 0 && (
            <div className="result">
              {cell.outputs.map((o, i) => <div key={i} onContextMenu={(event) => ops.current.imageMenu(event, cell, i)}>
                <Output item={o} />
              </div>)}
            </div>
          )}
        </>
      )}
    </article>
  );
});
function groupValue(cell) {
  const value = cell.metadata?.notebookRunGroups?.groupValue;
  return typeof value === "string" ? value : "";
}
function hasExecutionRecord(cell) {
  return cell.cell_type === "code" &&
    (cell.outputs?.length > 0 || cell.execution_count != null || !!cell.metadata?.execution);
}
function App({ session, openRemote }) {
  const [identity, setIdentity] = useState(null);
  const [saving, setSaving] = useState(false);
  const [inputsHidden, hideInputs] = useState(false);
  const [imageMenu, setImageMenu] = useState(null);
  const [imageNotice, setImageNotice] = useState(null);
  useEffect(() => {
    if (!imageNotice) return;
    const timer = setTimeout(() => setImageNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [imageNotice]);
  const [nb, show] = useState(session.value),
    doc = useRef(nb),
    [selected, sel] = useState(nb.cells[0] ? key(nb.cells[0]) : ""),
    [selection, multi] = useState([]),
    [editing, edit] = useState(""),
    [folded, fold] = useState(new Set()),
    [outline, toggle] = useState(false),
    [current, highlight] = useState("");
  const [attach, setAttach] = useState(""),
    [running, setRunning] = useState([]);
  const [status, setStatus] = useState(""),
    [label, kernel] = useState(""),
    [connectionState, setConnectionState] = useState(""),
    [dialog, configure] = useState(false),
    [pickerLocation, setPickerLocation] = useState(null),
    [url, setURL] = useState("http://127.0.0.1:8888/"),
    [token, setToken] = useState(""),
    [name, setName] = useState(nb.metadata?.kernelspec?.name || "python3"),
    [specs, list] = useState([]),
    [runtime, runtimes] = useState({}),
    [localSpecs, setLocalSpecs] = useState({}),
    [remoteSpecs, setRemoteSpecs] = useState({}),
    [specEdit, setSpecEdit] = useState(null),
    [interactive, setInteractive] = useState(null),
    [viewer, setViewer] = useState(null),
    [revision, setRevision] = useState(0),
    [executingCell, setExecutingCell] = useState(""),
    [failedCell, setFailedCell] = useState(""),
    [confirmRestart, setConfirmRestart] = useState(false),
    [busy, setBusy] = useState(false),
    [connecting, setConnecting] = useState(false);
  const [groupCount, setGroupCount] = useState(2),
    [groupIcons, setGroupIcons] = useState(false),
    [editorIcons, setEditorIcons] = useState(true),
    [executeIcons, setExecuteIcons] = useState(true),
    [helpOpen, showHelp] = useState(false),
    [detail, setDetail] = useState(0),
    [cursor, setCursor] = useState(null),
    [help, setHelp] = useState(""),
    [paletteAction, setPaletteAction] = useState(null),
    [messagesOpen, showMessages] = useState(false),
    [messageTree, setMessageTree] = useState(true),
    [messages, setMessages] = useState([]),
    [copyText, setCopyText] = useState("");
  useEffect(() => {
    setMessages([]);
    setCopyText("");
    if (!label) return;
    let stale = false;
    let timer;
    async function refresh() {
      try {
        const result = await rpc("message-list");
        if (!stale) setMessages(result.messages);
      } catch { /* Connection status is displayed separately. */ }
      if (!stale) timer = setTimeout(refresh, 500);
    }
    rpc("message-capture", {enabled: messagesOpen}).then(() => {
      if (messagesOpen && !stale) refresh();
    }).catch(() => {});
    return () => { stale = true; clearTimeout(timer); };
  }, [messagesOpen, label]);
  const [groupsEnabled, enableGroups] = useState(true),
    [managerEnabled, enableManager] = useState(true),
    [helpEnabled, enableHelp] = useState(true);
  useEffect(() => {
    const setters = {
      groupCount: setGroupCount, groupsEnabled: enableGroups, runIconsOnCell: setGroupIcons,
      runIconsOnEditorToolbar: setEditorIcons, runIconsInExecute: setExecuteIcons,
      kernelManagementEnabled: enableManager, inspectKernelMessages: showMessages,
      contextualHelpEnabled: enableHelp, detailLevel: (value) => setDetail(value === "verbose" ? 1 : 0),
    };
    let live = true;
    orca.settings?.get().then((values) => {
      if (live) for (const [key, value] of Object.entries(values)) setters[key]?.(value);
    }).catch(() => {});
    const listener = orca.settings?.onDidChange(({key}) => {
      orca.settings.get(key).then((value) => {
        if (live && value !== undefined) setters[key]?.(value);
      }).catch(() => {});
    });
    return () => { live = false; listener?.dispose(); };
  }, []);
  const preference = (key, value) => orca.settings?.set(key, value).catch((error) => setStatus(error.message));
  const groups = Array.from({length: groupsEnabled ? groupCount : 0}, (_, index) => index + 1);
  const populated = groups.filter((g) => nb.cells.some((cell) =>
    cell.cell_type === "code" && groupValue(cell).includes(String(g))));
  useEffect(() => {
    setHelp("");
    if (!helpOpen || !helpEnabled || !label || !cursor || cursor.id !== editing || busy) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const result = await rpc("inspect", { code: cursor.code, offset: cursor.offset, detail });
        if (!stale) setHelp(result.text || "No help found at the cursor.");
      } catch (error) {
        if (!stale) setHelp(error.message);
      }
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
  }, [helpOpen, helpEnabled, label, cursor, editing, busy, detail]);
  const hist = useRef({ past: [], future: [] }),
    ops = useRef({}),
    lock = useRef(false),
    pendingChoice = useRef(null),
    cancel = useRef(false),
    dd = useRef(0),
    viewport = useRef(null),
    epoch = useRef(0);
  function finishChoice(ready) {
    const resolve = pendingChoice.current;
    pendingChoice.current = null;
    resolve?.(ready);
  }
  function dismissPicker() {
    if (pendingChoice.current) setStatus("Run cancelled.");
    finishChoice(false);
    setPickerLocation(null);
    configure(false);
  }
  function put(next, record = true) {
    if (session.readOnly) return;
    if (record) {
      hist.current.past.push(doc.current);
      if (hist.current.past.length > 80) hist.current.past.shift();
      hist.current.future = [];
    }
    doc.current = next;
    session.change(next);
    show(next);
  }
  function history(redo) {
    const h = hist.current,
      from = redo ? h.future : h.past,
      to = redo ? h.past : h.future;
    if (from.length) {
      to.push(doc.current);
      put(from.pop(), false);
      edit("");
    }
  }
  useEffect(() => {
    const d = session.onReplace((next) => {
      epoch.current++;
      cancel.current = true;
      finishChoice(false);
      setFailedCell("");
      runtimes({});
      doc.current = next;
      show(next);
      edit("");
      multi([]);
      hist.current = { past: [], future: [] };
      setStatus(
        next.metadata?.orca_merge_conflicts?.length
          ? "Concurrent edits saved in metadata.orca_merge_conflicts."
          : "Notebook updated from Orca.",
      );
    });
    return () => {
      epoch.current++;
      cancel.current = true;
      finishChoice(false);
      d.dispose();
    };
  }, []);
  useEffect(() => {
    if (!label) return;
    let live = true;
    let timer;
    let interval = 2000;
    async function refresh() {
      if (!document.hidden) {
        try {
          const { state } = await rpc("status");
          if (!live) return;
          setConnectionState(state);
          interval = state === "local" ? 60000 : 2000;
        } catch {
          if (live) {
            kernel("");
            setStatus("Kernel session ended. Select Kernel to reconnect.");
          }
          return;
        }
      }
      if (live) timer = setTimeout(refresh, interval);
    }
    setConnectionState("");
    refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [label]);
  const index = (id) => doc.current.cells.findIndex((c) => key(c) === id);
  const select = (id, range = false) => {
    if (range) {
      const a = index(selected),
        b = index(id);
      multi(
        doc.current.cells.slice(Math.min(a, b), Math.max(a, b) + 1).map(key),
      );
    } else if (selected !== id) multi([]);
    sel(id);
    if (editing !== id) edit("");
  };
  const patch = (id, fn) => {
    const n = doc.current,
      i = index(id);
    if (i < 0) return;
    const cells = n.cells.slice(),
      changed = fn(cells[i]);
    ids.set(changed, id);
    cells[i] = changed;
    put({ ...n, cells });
  };
  function insert(type, id = selected, before = false) {
    const c = newCell(type),
      cells = doc.current.cells.slice();
    cells.splice(Math.max(0, index(id) + (before ? 0 : 1)), 0, c);
    put({ ...doc.current, cells });
    sel(key(c));
    multi([]);
    if (type === "code") hideInputs(false);
    edit(key(c));
  }
  function move(id, to) {
    const cells = doc.current.cells.slice(),
      i = index(id);
    if (i < 0 || to < 0 || to >= cells.length) return;
    cells.splice(to, 0, cells.splice(i, 1)[0]);
    put({ ...doc.current, cells });
  }
  function node(id) {
    return Array.from(viewport.current.querySelectorAll("article")).find(
      (e) => e.dataset.cell === id,
    );
  }
  function goToCell(id) {
    if (index(id) < 0) return;
    select(id);
    multi([]);
    edit("");
    fold((previous) => {
      const expanded = new Set(previous);
      expanded.delete(id);
      return expanded;
    });
    requestAnimationFrame(() => {
      const cell = node(id);
      cell?.scrollIntoView({block: "center"});
      cell?.focus({preventScroll: true});
    });
  }
  function clearOutputs() {
    if (session.readOnly) return;
    const current = doc.current;
    let changed = false;
    const cells = current.cells.map((cell) => {
      if (!hasExecutionRecord(cell)) return cell;
      const {execution, ...metadata} = cell.metadata || {};
      const cleared = {...cell, metadata, outputs: [], execution_count: null};
      ids.set(cleared, key(cell));
      changed = true;
      return cleared;
    });
    if (changed) put({...current, cells});
    runtimes(previous => previous[executingCell]?.state === "running" ? {[executingCell]: previous[executingCell]} : {});
    setFailedCell("");
  }
  function jump(r) {
    sel(r.cell);
    edit("");
    fold((prev) => {
      const s = new Set(prev);
      s.delete(r.cell);
      return s;
    });
    requestAnimationFrame(() => {
      const el = node(r.cell),
        pos = headings(doc.current.cells[index(r.cell)]).findIndex(
          (h) => h.line === r.line,
        );
      (
        el?.querySelectorAll(".markdown :is(h1,h2,h3,h4,h5,h6)")[pos] || el
      )?.scrollIntoView({ block: "start" });
      highlight(r.id);
    });
  }
  function scroll() {
    const top = viewport.current.getBoundingClientRect().top + 40;
    let hit = "";
    const map = new Map(doc.current.cells.map((c) => [key(c), c]));
    for (const el of viewport.current.querySelectorAll("article")) {
      if (el.getBoundingClientRect().top > top && hit) break;
      const c = map.get(el.dataset.cell);
      if (!c) continue;
      const hs = headings(c);
      const elements = el.querySelectorAll(".markdown :is(h1,h2,h3,h4,h5,h6)");
      hs.forEach((h, i) => {
        if (!hit || (elements[i] || el).getBoundingClientRect().top <= top)
          hit = key(c) + ":" + h.line;
      });
    }
    highlight(hit);
  }
  function endRuntime(id, state = null) {
    const finishedAt = performance.now();
    runtimes(previous => {
      if (previous[id]?.state !== "running") return previous;
      const next = {...previous};
      if (state) next[id] = {state, durationMs: finishedAt - previous[id].startedAt};
      else delete next[id];
      return next;
    });
  }
  async function run(idsToRun, after = "") {
    if (lock.current || connecting || session.readOnly) return;
    lock.current = true;
    cancel.current = false;
    const generation = epoch.current;
    let activeId;
    try {
      if (!label && idsToRun.some(id => doc.current.cells[index(id)]?.cell_type === "code")) {
        setConnecting(true);
        setStatus("Looking up the saved kernel…");
        let restored;
        try {
          restored = await rpc("restore-kernel");
        } catch (error) {
          restored = {reason: error.message};
        } finally {
          setConnecting(false);
        }
        if (epoch.current !== generation) return;
        if (restored.label) {
          acceptKernel(restored, false);
        } else {
          setStatus(restored.reason || "Select a kernel to run the requested cells.");
          setPickerLocation(restored.location || null);
          configure("choose");
          const ready = await new Promise(resolve => { pendingChoice.current = resolve; });
          if (!ready || epoch.current !== generation) return;
        }
      }
      setBusy(true);
      edit("");
      for (const id of idsToRun) {
        if (cancel.current) break;
        const c = doc.current.cells[index(id)];
        if (c?.cell_type !== "code") continue;
        const code = sourceText(c.source);
        const startedAt = performance.now();
        activeId = id;
        setExecutingCell(id);
        runtimes((s) => ({ ...s, [id]: {state:"running", startedAt} }));
        const job = await rpc("run", { code, cell:id });
        let result;
        do {
          await wait(200);
          result = await rpc("poll", { id: job.id });
        } while (!result.done);
        if (generation !== epoch.current) break;
        if (sourceText(doc.current.cells[index(id)]?.source) !== code) {
          setStatus("Cell changed during execution. Output discarded.");
          endRuntime(id);
          break;
        }
        const { outputs, count, execution } = result.value;
        const failed = outputs.some((o) => o.output_type === "error");
        setFailedCell((previous) => failed ? id : previous === id ? "" : previous);
        patch(id, (c) => ({ ...c, outputs, execution_count: count, metadata: { ...c.metadata, execution } }));
        endRuntime(id);
        activeId = undefined;
        if (failed) break;
      }
      if (after && !cancel.current) {
        const id = idsToRun.at(-1),
          next = doc.current.cells[index(id) + 1];
        if (after === "insert" || !next) insert("code", id);
        else {
          select(key(next));
          node(key(next))?.scrollIntoView({ block: "nearest" });
        }
      }
    } catch (e) {
      if (generation === epoch.current) {
        setStatus(e.message);
        if (activeId) endRuntime(activeId, "failed");
      }
      if (e.message.includes("Select a kernel")) kernel("");
    } finally {
      lock.current = false;
      setExecutingCell("");
      setRevision((r) => r + 1);
      setBusy(false);
    }
  }
  function action(op, id = selected) {
    if (op === "fold") {
      fold((p) => {
        const s = new Set(p);
        s.has(id) ? s.delete(id) : s.add(id);
        return s;
      });
      return;
    }
    if (session.readOnly) return;
    const cells = doc.current.cells.slice(),
      i = index(id);
    if (op.startsWith("execute-group-")) {
      const group = op.at(-1);
      run(cells.filter((cell) => cell.cell_type === "code" && groupValue(cell).includes(group)).map(key));
      return;
    }
    if (i < 0) return;
    if (op === "edit") {
      if (cells[i].cell_type === "code") hideInputs(false);
      sel(id);
      edit(id);
      return;
    }
    if (/^(toggle|add|remove)-group-/.test(op)) {
      const group = op.at(-1);
      patch(id, (cell) => {
        const value = groupValue(cell);
        const member = value.includes(group);
        if ((op.startsWith("add-") && member) || (op.startsWith("remove-") && !member)) return cell;
        return {
          ...cell,
          metadata: {
            ...cell.metadata,
            notebookRunGroups: {
              ...cell.metadata?.notebookRunGroups,
              groupValue: member ? value.replace(group, "") : value + group,
            },
          },
        };
      });
      return;
    }
    if (op === "run") {
      sel(id);
      run([id]);
      return;
    }
    if (op === "delete") {
      const keys = new Set(selection.includes(id) ? selection : [id]);
      const keep = cells.filter((c) => !keys.has(key(c)));
      put({ ...doc.current, cells: keep });
      multi([]);
      sel(
        keep[Math.min(i, keep.length - 1)]
          ? key(keep[Math.min(i, keep.length - 1)])
          : "",
      );
      edit("");
    }
    if (op === "copy") {
      const copy = { ...structuredClone(cells[i]), id: crypto.randomUUID() };
      cells.splice(i + 1, 0, copy);
      put({ ...doc.current, cells });
      sel(key(copy));
    }
    if (op === "up" || op === "down") move(id, i + (op === "up" ? -1 : 1));
    if (["code", "markdown", "raw"].includes(op))
      patch(id, (c) => {
        const { outputs, execution_count, ...rest } = c;
        return {
          ...rest,
          cell_type: op,
          ...(op === "code"
            ? {
                outputs: outputs || [],
                execution_count: execution_count ?? null,
              }
            : {}),
        };
      });
  }
  ops.current = {
    ...ops.current,
    imageMenu(event, cell, outputIndex) {
      const image = event.target.closest(".js-plotly-plot") || event.target.closest("img");
      if (!image) return;
      event.preventDefault();
      event.stopPropagation();
      const cellIndex = doc.current.cells.indexOf(cell);
      if (cellIndex < 0) return;
      setImageMenu({image, x:event.clientX, y:event.clientY, cellId:cell.id, cellIndex, outputIndex,
        imageIndex:Number(image.dataset.outputImageIndex || 0)});
    },
    select,
    action,
    cursor: (id, code, offset) => setCursor({ id, code, offset }),
    change: (id, s) => patch(id, (c) => ({ ...c, source: s })),
    drop: (id) => {
      move(ops.current.drag, index(id));
      ops.current.drag = null;
    },
  };
  useEffect(() => {
    function keydown(e) {
      if (dialog || session.readOnly) return;
      const mod = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase(),
        target = e.target;
      if (target.closest("aside,input,select,.dialog,.power-tools,.restart-confirm,.image-menu")) return;
      if (k === "s" && mod) {
        if (session.remote) {e.preventDefault();e.stopImmediatePropagation();saveRemote();}
        else session.flush().catch((e) => setStatus(e.message));
        return;
      }
      if (k === "enter" && (mod || e.shiftKey || e.altKey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        run([selected], e.altKey ? "insert" : e.shiftKey ? "next" : "");
        return;
      }
      if (k === "escape") {
        edit("");
        viewport.current.focus();
        return;
      }
      if (k === "z" && mod) {
        e.preventDefault();
        e.stopImmediatePropagation();
        history(e.shiftKey);
        return;
      }
      if (editing || mod || e.altKey || target.closest("button,textarea"))
        return;
      const map = {
        a: () => insert("code", selected, true),
        b: () => insert("code"),
        m: () => action("markdown"),
        y: () => action("code"),
        enter: () => action("edit"),
        d: () => {
          if (Date.now() - dd.current < 650) action("delete");
          dd.current = Date.now();
        },
      };
      if (map[k]) {
        e.preventDefault();
        map[k]();
      }
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  });
  ops.current.palette = (command) => {
    if (command === "kernel-management" && managerEnabled) {
      configure(true);
      manage("local-specs");
    } else if (command === "contextual-help" && helpEnabled) showHelp(true);
    else if (command === "kernel-messages") showMessages(true);
    else if (command && groups.includes(Number(command.at(-1))) && !session.readOnly) {
      setPaletteAction({ command, cell: selected });
    }
  };
  useEffect(() => {
    let pending = false;
    let live = true;
    async function reportFocus() {
      if (!document.hasFocus() || pending) return;
      pending = true;
      try {
        const { command } = await rpc("palette");
        if (live && command && document.hasFocus()) ops.current.palette(command);
      } catch { /* Palette bridge is unavailable when the worker is restarting. */ }
      finally { pending = false; }
    }
    const timer = setInterval(reportFocus, 450);
    const focus = () => reportFocus();
    const blur = () => setPaletteAction(null);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, []);
  function acceptKernel(r, updateMetadata) {
    kernel(r.label);
    setRevision((n) => n + 1);
    setFailedCell("");
    setIdentity(r.identity || null);
    if (updateMetadata) {
      const current = doc.current;
      const prior = current.metadata?.kernelspec;
      const spec = prior?.name === r.spec.name ? { ...prior, ...r.spec } : r.spec;
      if (JSON.stringify(prior) !== JSON.stringify(spec))
        put({ ...current, metadata: { ...current.metadata, kernelspec: spec } });
    }
    configure(false);
    setPickerLocation(null);
    finishChoice(true);
    setStatus(r.preferenceError || "Kernel ready · " + r.label);
  }
  async function startSelectedPython(python) {
    setConnecting(true);
    try {
      const r = await rpc("paired-start", {python});
      acceptKernel(r, Boolean(session.remote));
    } finally { setConnecting(false); }
  }
  async function manage(op, local = false, target = name, sessionId = attach) {
    if (connecting) return;
    setConnecting(true);
    try {
      if (op === "local-specs") {
        setLocalSpecs((await rpc(op)).specs);
      } else if (op === "specs") {
        const r = await rpc(op, { url, token });
        list(r.names);
        setRemoteSpecs(r.specs);
        setRunning(r.running || []);
        setAttach("");
        setName((previous) => r.names.includes(previous) ? previous : r.preferred);
        setStatus("Choose a server kernel and connect.");
      } else if (op === "start") {
        const r = await rpc(op, {
          url,
          token,
          name: target,
          local,
          attach: local ? "" : sessionId,
        });
        acceptKernel(r, true);
        setToken("");
      } else {
        cancel.current = true;
        if (op === "restart") {
          epoch.current++;
        }
        const result = await rpc(op);
        if (op === "restart" && executingCell) endRuntime(executingCell, "interrupted");
        if (op === "restart" || op === "close") {
          setRevision((n) => n + 1);
          setFailedCell("");
        }
        if (op === "restart" && result.identity) setIdentity(result.identity);
        if (op === "close") {
          kernel("");
          setIdentity(null);
          configure(false);
        }
        setStatus(
          op === "close"
            ? "Kernel disconnected."
            : op === "restart"
              ? "Kernel restarted."
              : "Interrupt requested.",
        );
      }
    } catch (e) {
      if (op === "restart" && executingCell) endRuntime(executingCell, "failed");
      setStatus(e.message);
    } finally {
      setConnecting(false);
    }
  }
  async function saveRemote() {
    if(saving || busy)return;
    setSaving(true);setStatus("Saving remote notebook…");
    try{await session.flush();setStatus("Saved on "+session.remote.host+" · SHA-256 "+session.remote.sha);}
    catch(e){setStatus(e.message);}
    finally{setSaving(false);}
  }
  async function selectSpec(name, local) {
    try {
      const spec = local ? (await rpc("local-spec", { name })).spec : remoteSpecs[name];
      setSpecEdit({ ...spec, name, local });
    } catch (error) {
      setStatus(error.message);
    }
  }
  async function serverAction(id, action) {
    try {
      await rpc("server-kernel", { id, action, url, token });
      await manage("specs");
    } catch (error) {
      setStatus(error.message);
    }
  }
  function createNotebook(target, displayName, language = "python") {
    const metadata = { kernelspec: { name: target, display_name: displayName, language } };
    orca.files.saveAs({
      suggestedName: "Notebook.ipynb",
      mimeType: "application/x-ipynb+json",
      data: JSON.stringify({ cells: [newCell("code")], metadata, nbformat: 4, nbformat_minor: 5 }, null, 1),
    }).catch((error) => setStatus(error.message));
  }
  async function executeInteractive() {
    if (!label || lock.current || !interactive?.code.trim()) return;
    lock.current = true;
    setBusy(true);
    try {
      const job = await rpc("run", { code: interactive.code });
      let result;
      do {
        await wait(160);
        result = await rpc("poll", { id: job.id });
      } while (!result.done);
      setInteractive((panel) => panel && { ...panel, outputs: result.value.outputs });
    } catch (error) {
      setStatus(error.message);
    } finally {
      lock.current = false;
      setRevision((r) => r + 1);
      setBusy(false);
    }
  }
  const navigationCell = executingCell || (!busy && index(failedCell) >= 0 ? failedCell : "");
  const navigationTitle = executingCell ? "Go to Running Cell" : "Go to Most Recently Failed Cell";
  const toggleViewer = (mode) => setViewer((current) => current === mode ? null : mode);
  const toolsMenu = useRef(null);
  useEffect(() => {
    function dismiss(event) {
      const menu = toolsMenu.current;
      if (!menu?.open) return;
      if (event.type === "keydown") {
        if (event.key !== "Escape" || !menu.contains(document.activeElement)) return;
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(event.target)) return;
      menu.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, []);
  const toolbarButton = (text, icon, press, disabled, collapse = undefined, {group, ...options} = {}) => (
    <button key={text} data-collapse={collapse} disabled={disabled} onClick={press} {...options}>
      <Icon name={icon} group={group} /> {text}
    </button>
  );
  const inserts = [
    toolbarButton("Code", "plus", () => insert("code"), session.readOnly, "insert", {title:"Add Code Cell"}),
    toolbarButton("Markdown", "plus", () => insert("markdown"), session.readOnly, "insert", {title:"Add Markdown Cell"}),
  ];
  const restart = toolbarButton("Restart", "restart", () => setConfirmRestart(true), !label || connecting, "execute", {title:"Restart Kernel"});
  const groupButtons = editorIcons && groups.map((g) =>
    toolbarButton("Execute Group " + g, "run", () => action("execute-group-" + g),
      busy || connecting || session.readOnly || !populated.includes(g), "groups", {group:g}));
  const hasOutputs = nb.cells.some(cell => hasExecutionRecord(cell) ||
    (runtime[key(cell)] && runtime[key(cell)].state !== "running"));
  const clear = toolbarButton("Clear All Outputs", "clearOutputs", clearOutputs, session.readOnly || !hasOutputs, "execute");
  const goTo = navigationCell && toolbarButton("Go To", executingCell ? "goToRunning" : "goToFailed",
    () => goToCell(navigationCell), false, "execute", {title:navigationTitle});
  const tools = [
    toolbarButton(inputsHidden ? "Expand Code Inputs" : "Collapse Code Inputs", inputsHidden ? "unfold" : "fold",
      () => hideInputs(value => !value), false, "inputs", {"aria-pressed":inputsHidden,
        title:inputsHidden ? "Expand Code Inputs" : "Collapse Code Inputs"}),
    toolbarButton("View data", "viewData", () => toggleViewer("data"), busy || connecting, "extras", {"aria-pressed":viewer === "data"}),
    toolbarButton("Jupyter Variables", "variables", () => toggleViewer("variables"), busy || connecting, "extras", {"aria-pressed":viewer === "variables"}),
    toolbarButton("Outline", "outline", () => toggle(!outline), false, "extras", {"aria-pressed":outline}),
  ];
  const connectionNotice =
    label &&
    (connectionState === "connecting"
      ? "Connecting to the kernel. Check the server or SSH tunnel."
      : connectionState === "disconnected"
        ? "Kernel connection lost. Check the server or SSH tunnel."
        : "");
  return (
    <div className="app">
      {imageMenu && <ImageMenu target={imageMenu} rpc={rpc} remote={session.remote}
        report={message => setImageNotice({message})} close={() => setImageMenu(null)} />}
      <nav className="top notebook-toolbar" aria-label={"Notebook kernel picker " + editorInstance}>
        {inserts}
        <span className="tool-divider" data-collapse="insert" aria-hidden="true" />
        {busy
          ? toolbarButton("Interrupt", "interrupt", () => manage("interrupt"), connecting)
          : toolbarButton("Run All", "runAll", () => run(doc.current.cells.map(key)), session.readOnly || connecting)}
        {restart}
        {groupButtons}
        {clear}
        {goTo}
        <span className="tool-divider" data-collapse="extras" aria-hidden="true" />
        {tools}
        <details className="power-tools" ref={toolsMenu}>
          <summary title="Notebook actions and PowerToys" aria-label="Notebook actions and PowerToys"><Icon name="more" /></summary>
          <div className="menu" onClick={(event) => {
            const command = event.target.closest("button");
            if (command && !command.disabled && !command.hasAttribute("aria-expanded")) toolsMenu.current.open = false;
          }}>
            {inserts}{restart}{groupButtons}{clear}{goTo}
            {tools}
            {session.remote && <button disabled={busy||saving} onClick={saveRemote}>Save remote{session.dirty ? " *" : ""}</button>}
            {openRemote && <button disabled={busy || !!label} onClick={openRemote}>Remote SSH</button>}
            <ExtraTools nb={nb} raw={() => action("raw")} readOnly={session.readOnly} report={setStatus} />
            {managerEnabled && <button onClick={() => { configure(true); manage("local-specs"); }}>Jupyter Kernel Management</button>}
            <button onClick={() => history(false)}>Undo</button>
            <button onClick={() => history(true)}>Redo</button>
            <label>Run groups <select value={groupCount} onChange={(event) => { const value = Number(event.target.value); setGroupCount(value); preference("groupCount", value); }}>
              {[0, 1, 2, 3].map((count) => <option key={count}>{count}</option>)}
            </select></label>
            <label><input type="checkbox" checked={groupIcons} onChange={(event) => { setGroupIcons(event.target.checked); preference("runIconsOnCell", event.target.checked); }} /> Cell toolbar icons</label>
            <label><input type="checkbox" checked={editorIcons} onChange={(event) => { setEditorIcons(event.target.checked); preference("runIconsOnEditorToolbar", event.target.checked); }} /> Notebook toolbar icons</label>
            <label><input type="checkbox" checked={executeIcons} onChange={(event) => { setExecuteIcons(event.target.checked); preference("runIconsInExecute", event.target.checked); }} /> Run dropdown icons</label>
            {selected && groups.map((g) => {
              const cell = nb.cells.find((c) => key(c) === selected);
              if (!cell) return null;
              return <button key={"membership-" + g} disabled={session.readOnly} onClick={() => action("toggle-group-" + g)}>
                {groupValue(cell).includes(String(g)) ? "Remove" : "Add"} Group {g}
              </button>;
            })}
            {!editorIcons && groups.map((g) => (
              <button key={g} disabled={!populated.includes(g) || busy || session.readOnly} onClick={() => action("execute-group-" + g)}>Execute Group {g}</button>
            ))}
            <label><input type="checkbox" checked={helpOpen && helpEnabled} disabled={!helpEnabled} onChange={(event) => showHelp(event.target.checked)} /> Contextual Help</label>
            <label><input type="checkbox" checked={messagesOpen} onChange={(event) => { showMessages(event.target.checked); preference("inspectKernelMessages", event.target.checked); }} /> Inspect Kernel Messages</label>
            <label>Detail <select value={detail} onChange={(event) => { const value = Number(event.target.value); setDetail(value); preference("detailLevel", value ? "verbose" : "normal"); }}><option value={0}>Normal</option><option value={1}>Verbose</option></select></label>
          </div>
        </details>
        <button className="kernel" disabled={connecting} title={label || "Select a kernel. Run uses your saved choice."}
          onClick={() => dialog ? dismissPicker() : configure(label ? true : "choose")}>
          <Icon name="kernel" />
          <span>{label ? label.split(" · ").slice(0, 2).join(" · ") : "Select Kernel"}</span>
        </button>
      </nav>
      {confirmRestart && <section className="restart-confirm status" role="alertdialog" aria-label="Restart kernel">
        Restart the kernel? All variables in this session will be lost.
        <button disabled={connecting} onClick={() => { setConfirmRestart(false); manage("restart"); }}>Restart Kernel</button>
        <button autoFocus onClick={() => setConfirmRestart(false)}>Cancel</button>
      </section>}
      {(dialog === "choose" || (dialog && session.remote && !label)) && <KernelChoice
        rpc={rpc} remote={session.remote} initialLocation={pickerLocation} onStart={startSelectedPython}
        onClose={dismissPicker} onAdvanced={()=>configure(true)}
      />}
      {dialog === true && label && identity && <section className="kernel-manager remote-select">
        <header>Connected Python kernel</header>
        <p>{identity.host} · Python {identity.python} · PID {identity.pid} · {identity.executable} · prefix {identity.prefix} · {identity.cwd}</p>
        <button disabled={connecting||busy||!label} onClick={()=>manage("close")}>Shut down</button>
        <button onClick={()=>configure(false)}>Close</button>
      </section>}
      {dialog === true && !session.remote && !(identity && label) && (
        <section className="kernel-manager" aria-label="Jupyter Kernel Management">
          <header>Jupyter Kernel Management</header>
          <div className="dialog">
          <label>
            Jupyter server URL
            <input
              value={url}
              onChange={(e) => {
                setURL(e.target.value);
                setToken("");
                list([]);
                setRunning([]);
                setAttach("");
              }}
            />
          </label>
          <label>
            Token
            <input
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <label>
            Kernelspec
            <input
              list="names"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <datalist id="names">
              {specs.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </datalist>
          </label>
          <button
            disabled={connecting}
            onClick={() => manage("specs")}
          >
            Refresh Server Kernels
          </button>
          {running.length > 0 && (
            <label>
              Session
              <select
                value={attach}
                onChange={(e) => setAttach(e.target.value)}
              >
                <option value="">New kernel</option>
                {running.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name} · {k.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            disabled={connecting || !!label}
            onClick={() => manage("start")}
          >
            Connect to server
          </button>
          <button
            disabled={connecting || !!label}
            onClick={() => manage("start", true)}
          >
            Start on this computer
          </button>
          <button disabled={connecting} onClick={() => manage("local-specs")}>Refresh Local Kernels</button>
          <button
            disabled={connecting || !label || busy}
            onClick={() => manage("close")}
          >
            Shut down
          </button>
          <button
            onClick={() => {
              setToken("");
              dismissPicker();
            }}
          >
            Close
          </button>
          </div>
          <div className="kernel-tree">
            <details open><summary>Local Kernelspecs</summary>
              {Object.entries(localSpecs).map(([id, title]) => <div key={id}>
                <span>{title} ({id})</span>
                <button onClick={() => { setName(id); setAttach(""); }}>Select</button>
                <button onClick={() => selectSpec(id, true)}>Edit KernelSpec</button>
                <button onClick={() => createNotebook(id, title)}>Create Jupyter Notebook</button>
                <button disabled={!!label || connecting} onClick={() => { setInteractive({ code: "", outputs: [] }); manage("start", true, id, ""); }}>Create Interactive Window</button>
              </div>)}
            </details>
            <details open><summary>Server Kernelspecs</summary>
              {Object.entries(remoteSpecs).map(([id, spec]) => <div key={id}>
                <span>{spec.display_name} ({id})</span>
                <button onClick={() => { setName(id); setAttach(""); }}>Select</button>
                <button onClick={() => selectSpec(id, false)}>View KernelSpec</button>
                <button onClick={() => createNotebook(id, spec.display_name, spec.language)}>Create Jupyter Notebook</button>
                <button disabled={!!label || connecting} onClick={() => { setInteractive({ code: "", outputs: [] }); manage("start", false, id, ""); }}>Create Interactive Window</button>
              </div>)}
            </details>
            <details open><summary>Running Server Kernels</summary>
              {running.map((item) => <div key={item.id}>
                <span>{item.name} ? {item.id}</span>
                <button onClick={() => { setName(item.name); setAttach(item.id); }}>Select</button>
                <button onClick={() => createNotebook(item.name, remoteSpecs[item.name]?.display_name || item.name)}>Create Jupyter Notebook</button>
                <button disabled={!!label || connecting} onClick={() => { setInteractive({ code: "", outputs: [] }); manage("start", false, item.name, item.id); }}>Create Interactive Window</button>
                {["interrupt", "restart", "shutdown"].map((op) => <button key={op} onClick={() => {
                  if (op !== "shutdown" || window.confirm("Shut down this server kernel?")) serverAction(item.id, op);
                }}>{op}</button>)}
              </div>)}
            </details>
            {specEdit && <form onSubmit={async (event) => {
              event.preventDefault();
              try {
                await rpc("edit-local-spec", { name: specEdit.name, displayName: specEdit.display_name, language: specEdit.language });
                setSpecEdit(null);
                await manage("local-specs");
              } catch (error) { setStatus(error.message); }
            }}>
              <strong>{specEdit.name}</strong>
              <label>Display name <input readOnly={!specEdit.local} value={specEdit.display_name} onChange={(e) => setSpecEdit({ ...specEdit, display_name: e.target.value })} /></label>
              <label>Language <input readOnly={!specEdit.local} value={specEdit.language} onChange={(e) => setSpecEdit({ ...specEdit, language: e.target.value })} /></label>
              {specEdit.local && <button type="submit">Save selected local kernelspec</button>}
              <button type="button" onClick={() => setSpecEdit(null)}>Close KernelSpec</button>
            </form>}
          </div>
        </section>
      )}
      {paletteAction && <div className="status palette-confirm" role="status">
        <button disabled={busy} onClick={() => {
          if (document.hasFocus() && groups.includes(Number(paletteAction.command.at(-1))))
            action(paletteAction.command, paletteAction.cell);
          setPaletteAction(null);
        }}>{paletteAction.command.replace(/^./, (char) => char.toUpperCase()).replaceAll("-", " ")} in this notebook</button>
        <button onClick={() => setPaletteAction(null)}>Cancel</button>
      </div>}
      {(imageNotice || connectionNotice || status) && (
        <div role="status" className="status">
          {imageNotice?.message || connectionNotice || status}
        </div>
      )}
      <div className="layout">
        {outline && (
          <Outline
            cellKey={key}
            closedIds={
              Array.isArray(nb.metadata?.orca_outline_closed)
                ? nb.metadata.orca_outline_closed
                : []
            }
            onFold={(v) =>
              put({
                ...doc.current,
                metadata: { ...doc.current.metadata, orca_outline_closed: v },
              })
            }
            cells={nb.cells}
            jump={jump}
            current={current}
          />
        )}
        <main tabIndex={-1} ref={viewport} onScroll={scroll}>
          {!nb.cells.length && <p className="empty">Add a cell to begin.</p>}
          {nb.cells.map((c, index) => (
            <Cell
              key={key(c)}
              cell={c}
              active={selected === key(c)}
              chosen={selected === key(c) || selection.includes(key(c))}
              editing={editing === key(c)}
              collapsed={folded.has(key(c))}
              inputsHidden={inputsHidden}
              status={runtime[key(c)]}
              groups={groups}
              groupIcons={groupIcons}
              executeIcons={executeIcons}
              readOnly={session.readOnly}
              initialVisible={index < 6}
              busy={busy}
              ops={ops}
            />
          ))}
        </main>
        {interactive && <aside className="context-help">
          <header>Interactive Window</header>
          <p>{label || "Start or connect to the selected kernel to run code."}</p>
          <textarea aria-label="Interactive Python code" value={interactive.code} onChange={(event) => setInteractive({ ...interactive, code: event.target.value })} />
          <button disabled={busy || !label} onClick={executeInteractive}>Run</button>
          <button onClick={() => setInteractive(null)}>Close Interactive Window</button>
          {interactive.outputs.map((item, index) => <Output key={index} item={item} />)}
        </aside>}
        {messagesOpen && <aside className="context-help">
          <header>Kernel Messages</header>
          <button onClick={() => setMessageTree(!messageTree)}>{messageTree ? "List View" : "Tree View"}</button>
          <button disabled={!label} onClick={() => rpc("message-clear").then(() => setMessages([])).catch((error) => setStatus(error.message))}>Clear</button>
          <button disabled={!messages.length} onClick={async () => {
            const text = JSON.stringify(messages, null, 2);
            try {
              await navigator.clipboard.writeText(text);
              setCopyText("");
            } catch {
              setCopyText(text);
            }
          }}>Copy</button>
          {copyText && <textarea className="message-copy" aria-label="Kernel message JSON" readOnly value={copyText}
            ref={(element) => { if (element) { element.focus(); element.select(); } }} />}
          {messageTree ? messages.filter((item) => !messages.some((parent) => parent.id === item.parent)).map((item, index) => (
            <details key={index} open>
              <summary>{item.direction} {item.type}</summary>
              {messages.filter((child) => child.parent === item.id).map((child, childIndex) => <div key={childIndex}>{child.channel} {child.type} {JSON.stringify(child.fields)}</div>)}
            </details>
          )) : messages.map((item, index) => <div key={index}>{item.direction} {item.channel} {item.type} {JSON.stringify(item.fields)}</div>)}
        </aside>}
        {helpOpen && helpEnabled && <aside className="context-help">
          <header>Contextual Help</header>
          <pre>{help || "Place the cursor in a code cell with a connected kernel."}</pre>
        </aside>}
      </div>
      {viewer && <VariableViewer mode={viewer} rpc={rpc} ready={!!label} busy={busy || connecting} revision={revision}
        onSelectKernel={() => configure("choose")} onClose={() => setViewer(null)} />}
    </div>
  );
}
(async () => {
  try {
    if(document.getElementById("root")?.hasAttribute("data-remote")){
      root.render(<RemoteNotebook App={App} rpc={rpc} decode={decode}/>);return;
    }
    const session = await orca.document.session({
      decode: (c) => decode(c.text),
      encode: (n) => ({
        kind: "text",
        text: JSON.stringify(n, null, 1) + "\n",
      }),
      merge,
    });
    const ticket=session.value.metadata?.orca_remote_tab;
    if(typeof ticket==="string" && /^[0-9a-f-]{36}$/.test(ticket)){
      const {target}=await rpc("paired-tab-target",{ticket});
      root.render(<RemoteNotebook App={App} rpc={rpc} decode={decode} target={target}/>);return;
    }
    function Editor() {
      const [remote,setRemote]=useState(false);
      return remote ? <RemoteNotebook App={App} rpc={rpc} decode={decode} onExit={()=>setRemote(false)}/> :
        <App session={session} openRemote={()=>setRemote(true)}/>;
    }
    root.render(<Editor />);
  } catch (e) {
    root.render(
      <p role="alert">
        {String(e.message)} Open Source to inspect the document.
      </p>,
    );
  }
})();
