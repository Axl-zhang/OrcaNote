import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import "./remote-kernel-picker.css";

export interface RemotePythonEntry {
  name: string;
  path: string;
  kind: "python" | "directory";
}

export interface RemoteDirectory {
  directory: string;
  parent: string | null;
  entries: RemotePythonEntry[];
  truncated: boolean;
}

export interface RemoteKernelPickerProps {
  listPythons: () => Promise<RemotePythonEntry[]>;
  browse: (path: string) => Promise<RemoteDirectory>;
  onSelect: (path: string) => void | Promise<void>;
  onClose: () => void;
  initialDirectory?: string;
  selectedPath?: string;
  contextLabel?: string;
}

function FolderIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
    <path d="M1.5 4a1 1 0 0 1 1-1h3.3l1.5 1.7h6.2a1 1 0 0 1 1 1v6.4a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"
      fill="none" stroke="currentColor" strokeLinejoin="round" />
  </svg>;
}

export function RemoteKernelPicker(props: RemoteKernelPickerProps) {
  const callbacks = useRef(props);
  callbacks.current = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const pendingPath = useRef<string | null>(null);
  const starting = useRef(false);
  const listId = useId();
  const [mode, setMode] = useState<"list" | "browse">("list");
  const [interpreters, setInterpreters] = useState<RemotePythonEntry[]>([]);
  const [directory, setDirectory] = useState<RemoteDirectory | null>(null);
  const [query, setQuery] = useState("");
  const [address, setAddress] = useState("");
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState("");
  const browsing = mode === "browse";
  const matches = query.toLowerCase().trim();
  const rows = browsing ? directory?.entries ?? [] : interpreters.filter(entry =>
    (entry.name + " " + entry.path).toLowerCase().includes(matches));
  const count = rows.length + (browsing ? 0 : 1);
  const activeIndex = count ? Math.min(active, count - 1) : -1;

  function report(reason: unknown) {
    setError(reason instanceof Error ? reason.message : String(reason));
  }

  async function discover() {
    const ticket = ++generation.current;
    pendingPath.current = null;
    setMode("list");
    setLoading(true);
    setError("");
    setActive(0);
    try {
      const entries = await callbacks.current.listPythons();
      if (ticket === generation.current) setInterpreters(entries.filter(e => e.kind === "python"));
    } catch (reason) {
      if (ticket === generation.current) report(reason);
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }

  async function select(path: string) {
    if (starting.current) return;
    starting.current = true;
    const ticket = ++generation.current;
    pendingPath.current = null;
    setLoading(false);
    setLaunching(true);
    setError("");
    try {
      await callbacks.current.onSelect(path);
    } catch (reason) {
      if (ticket === generation.current) report(reason);
    } finally {
      if (ticket === generation.current) {
        starting.current = false;
        setLaunching(false);
      }
    }
  }

  async function navigate(path: string) {
    if (starting.current || pendingPath.current === path) return;
    const ticket = ++generation.current;
    pendingPath.current = path;
    setMode("browse");
    setError("");
    setAddress(path);
    setActive(0);
    setLoading(true);
    try {
      const result = await callbacks.current.browse(path);
      if (ticket !== generation.current) return;
      const file = result.entries.length === 1 ? result.entries[0] : null;
      if (file?.kind === "python" && file.path === path) {
        setDirectory(result);
        await select(file.path);
        return;
      }
      setDirectory(result);
      setAddress(result.directory);
    } catch (reason) {
      if (ticket === generation.current) report(reason);
    } finally {
      if (ticket === generation.current) {
        pendingPath.current = null;
        setLoading(false);
      }
    }
  }

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const panel = dialog.current!;
    if (panel.showModal) panel.showModal();
    else panel.setAttribute("open", "");
    input.current?.focus();
    return () => {
      ++generation.current;
      panel.close?.();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => { void discover(); }, []);
  useLayoutEffect(() => { input.current?.focus(); }, [mode]);
  useEffect(() => {
    const row = document.getElementById(listId + "-" + activeIndex);
    row?.scrollIntoView?.({block: "nearest"});
  }, [listId, activeIndex, mode, directory]);

  function activate(index: number) {
    if (starting.current) return;
    const entry = rows[index];
    if (!entry) {
      if (!browsing && index === rows.length) {
        setDirectory(null);
        void navigate(props.initialDirectory ?? "");
      }
    } else if (entry.kind === "directory") void navigate(entry.path);
    else void select(entry.path);
  }

  function keyDown(event: React.KeyboardEvent) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (!starting.current) props.onClose();
      return;
    }
    if (event.target !== input.current || starting.current) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (count) setActive((activeIndex + (event.key === "ArrowDown" ? 1 : -1) + count) % count);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (browsing && address !== directory?.directory) submitAddress();
      else if (activeIndex >= 0) activate(activeIndex);
    }
  }

  function submitAddress() {
    if (!address.startsWith("/")) {
      setError("Enter an absolute path on the remote host.");
      input.current?.focus();
      return;
    }
    void navigate(address);
  }

  return <dialog className="remote-kernel-picker" ref={dialog} aria-labelledby={listId + "-title"}
    onKeyDown={keyDown} onCancel={event => { event.preventDefault(); if (!starting.current) props.onClose(); }}>
    <div className="rkp-header">
      {browsing && <button type="button" disabled={launching} aria-label="Back to Python interpreters"
        title="Back to Python interpreters" onClick={() => void discover()}>←</button>}
      <strong id={listId + "-title"}>{browsing ? "Browse for Python" : "Select Kernel"}</strong>
      {props.contextLabel && <span className="rkp-context" title={props.contextLabel}>{props.contextLabel}</span>}
      <button type="button" className="rkp-cancel" onClick={props.onClose} disabled={launching}>Cancel</button>
    </div>
    <div className="rkp-input-row">
      {browsing && <button type="button" title="Parent directory" aria-label="Parent directory"
        disabled={!directory?.parent || launching} onClick={() => directory?.parent && void navigate(directory.parent)}>
        <Icon name="up" />
      </button>}
      <input ref={input} role="combobox" aria-label={browsing ? "Remote path" : "Search Python interpreters"}
        aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={activeIndex < 0 ? undefined : listId + "-" + activeIndex}
        placeholder={browsing ? "Absolute remote path" : "Search Python interpreters"}
        spellCheck={false} autoComplete="off" readOnly={launching} value={browsing ? address : query}
        onChange={event => {
          if (browsing) {
            ++generation.current;
            pendingPath.current = null;
            setLoading(false);
            setAddress(event.target.value);
            setError("");
          } else setQuery(event.target.value);
          setActive(0);
        }} />
      {browsing && <button type="button" title="Open path" onClick={submitAddress} disabled={launching}>Go</button>}
    </div>
    {error && <div className="rkp-message" role="alert">{error}</div>}
    {(loading || launching) && <div className="rkp-message" role="status">{launching ? "Starting kernel…" :
      browsing ? "Reading directory…" : "Finding Python interpreters…"}</div>}
    {!loading && !launching && !error && !rows.length && <div className="rkp-message" role="status">
      {browsing ? "No directories or Python executables found." : "No matching Python interpreters."}
    </div>}
    <div id={listId} className="rkp-list" role="listbox" aria-label={browsing ? "Remote files" : "Python interpreters"}>
      {rows.map((entry, index) => <button key={entry.path} type="button" role="option"
        id={listId + "-" + index} aria-selected={activeIndex === index} tabIndex={-1} disabled={launching}
        title={entry.path} onMouseMove={() => setActive(index)} onMouseDown={e => e.preventDefault()}
        onClick={() => activate(index)}>
        {entry.kind === "directory" ? <FolderIcon /> : <Icon name="kernel" />}
        <span className="rkp-entry-name">{entry.name}</span>
        {!browsing && entry.name !== entry.path && <span className="rkp-entry-path">{entry.path}</span>}
        {props.selectedPath === entry.path && <span className="rkp-selected" aria-label="Current kernel">✓</span>}
      </button>)}
      {!browsing && <button type="button" role="option" tabIndex={-1} id={listId + "-" + rows.length}
        aria-selected={activeIndex === rows.length} disabled={launching} onMouseDown={e => e.preventDefault()}
        onMouseMove={() => setActive(rows.length)} onClick={() => activate(rows.length)}>
        <FolderIcon /><span>Browse…</span>
      </button>}
    </div>
    {browsing && directory?.truncated && <div className="rkp-message">More entries are available. Enter a path to open it.</div>}
  </dialog>;
}
