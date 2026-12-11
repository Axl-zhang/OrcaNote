import React, { useEffect, useState } from "react";
import "./variable-viewer.css";

type Rpc = (op: string, fields?: Record<string, unknown>) => Promise<any>;
type ViewerProps = {
  mode: "variables" | "data";
  rpc: Rpc;
  ready: boolean;
  busy?: boolean;
  revision?: number | string;
  onSelectKernel: () => void;
  onClose: () => void;
};
type Target = { name: string; nameRef?: string };
type Variable = Target & { type: string; shape: string; preview: string; tabular: boolean };
const targetKey = (v: Target) => v.nameRef ? "ref:" + v.nameRef : "name:" + v.name;
type Inventory = { variables: Variable[]; total: number; offset: number; pageSize: number };
type DataPage = {
  columns: string[]; rows: string[][]; rowLabels: string[]; indexLabel: string;
  totalRows: number; totalColumns: number; offset: number; columnOffset: number; pageSize: number; columnPageSize: number;
};

function useQuery<T>(rpc: Rpc, op: string, fields: Record<string, unknown>, revision: string, enabled: boolean) {
  const params = JSON.stringify(fields);
  const key = JSON.stringify([op, params, revision, enabled]);
  const [reply, setReply] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    rpc(op, JSON.parse(params)).then(
      data => { if (current) setReply({ key, data }); },
      error => { if (current) setReply({ key, error: String(error?.message || error) }); },
    );
    return () => { current = false; };
  }, [rpc, op, params, key, enabled]);
  return enabled && reply?.key === key ? reply : undefined;
}

function Pager({ label, total, offset, size, change }: {
  label: string; total: number; offset: number; size: number; change: (offset: number) => void;
}) {
  return <div className="variable-pager">
    <span>{label} {total ? offset + 1 : 0}–{Math.min(offset + size, total)} of {total}</span>
    {total > size && <>
      <button aria-label={"Previous " + label.toLowerCase()} disabled={offset === 0} onClick={() => change(offset - size)}>‹</button>
      <button aria-label={"Next " + label.toLowerCase()} disabled={offset + size >= total} onClick={() => change(offset + size)}>›</button>
    </>}
  </div>;
}

function DataGrid({ rpc, variable, revision }: { rpc: Rpc; variable: Target; revision: string }) {
  const {name, nameRef} = variable;
  const [offset, setOffset] = useState(0);
  const [columnOffset, setColumnOffset] = useState(0);
  const reply = useQuery<DataPage>(rpc, "variable-data", { name, nameRef, offset, columnOffset }, revision, true);
  if (reply?.error) return <p role="alert">{reply.error}</p>;
  const page = reply?.data;
  if (!page) return <p role="status">Loading data…</p>;
  return <>
    <div className="variable-scroll"><table aria-label={"Data for " + name}>
      <thead><tr><th scope="col">{page.indexLabel}</th>
        {page.columns.map((column, j) => <th key={j} scope="col" title={column}>{column}</th>)}
      </tr></thead>
      <tbody>{page.rows.map((row, i) => <tr key={i}>
        <th scope="row">{page.rowLabels[i]}</th>
        {row.map((value, j) => <td key={j} title={value}>{value}</td>)}
      </tr>)}</tbody>
    </table>{!page.totalRows && <p>No rows in this variable.</p>}</div>
    <footer>
      <Pager label="Rows" total={page.totalRows} offset={page.offset} size={page.pageSize}
        change={next => { setOffset(next); setColumnOffset(0); }} />
      <Pager label="Columns" total={page.totalColumns} offset={page.columnOffset} size={page.columnPageSize} change={setColumnOffset} />
    </footer>
  </>;
}

function Panel({ mode, rpc, ready, busy, revision = 0, onSelectKernel, onClose }: ViewerProps) {
  const [refresh, setRefresh] = useState(0);
  const [offset, setOffset] = useState(0);
  const [chosen, choose] = useState<Target | null>(null);
  const version = JSON.stringify([revision, refresh]);
  const drillDown = mode === "variables" && chosen !== null;
  const reply = useQuery<Inventory>(rpc, "variables", { offset, tabularOnly: mode === "data" }, version,
    ready && !busy && !drillDown);
  const inventory = reply?.data;
  const selected = inventory?.variables.find(v => chosen && targetKey(v) === targetKey(chosen)) ?? inventory?.variables[0];
  const title = mode === "variables" && !drillDown ? "Jupyter Variables" : "View data";
  return <aside className="variable-panel" aria-label={title} onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); onClose(); }
  }}>
    <header><h2>{title}</h2>
      {drillDown && <><button onClick={() => choose(null)}>Back to variables</button><code>{chosen.name}</code></>}
      {mode === "data" && inventory && selected &&
        <select aria-label="Data variable" value={targetKey(selected)} onChange={e => choose(inventory.variables[e.target.selectedIndex])}>
          {inventory.variables.map(v => <option key={targetKey(v)} value={targetKey(v)}>{v.name} · {v.type}</option>)}
        </select>}
      <div className="variable-actions">
        <button disabled={!ready || !!busy} onClick={() => setRefresh(v => v + 1)}>Refresh</button>
        <button aria-label={"Close " + title} title="Close" onClick={onClose}>×</button>
      </div>
    </header>
    {!ready ? <p>Select a Python kernel to inspect its variables. <button onClick={onSelectKernel}>Select Kernel</button></p>
      : busy ? <p role="status">Waiting for the kernel…</p>
      : drillDown ? <DataGrid rpc={rpc} variable={chosen} revision={version} />
      : reply?.error ? <p role="alert">{reply.error}</p>
      : !inventory ? <p role="status">Loading variables…</p>
      : !inventory.total ? <p>{mode === "data" ? "No tabular variables in this kernel." : "No variables in this kernel."}</p>
      : <>
        {mode === "data" && selected ? <DataGrid key={targetKey(selected)} rpc={rpc} variable={selected} revision={version} />
          : <div className="variable-scroll"><table aria-label="Kernel variables">
            <thead><tr>{["Name", "Type", "Shape / size", "Value", "Data"].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{inventory.variables.map(v => <tr key={targetKey(v)}>
              <th scope="row" title={v.name}>{v.name}</th><td>{v.type}</td><td>{v.shape}</td>
              <td title={v.preview}>{v.preview}</td><td>{v.tabular && <button aria-label={"View data for " + v.name}
                onClick={() => choose(v)}>View data</button>}</td>
            </tr>)}</tbody>
          </table></div>}
        {(mode === "variables" || inventory.total > inventory.pageSize) && <footer>
          <Pager label="Variables" total={inventory.total} offset={inventory.offset} size={inventory.pageSize}
            change={next => { setOffset(next); choose(null); }} />
        </footer>}
      </>}
  </aside>;
}

export function VariableViewer(props: ViewerProps) {
  return <Panel key={props.mode} {...props} />;
}
