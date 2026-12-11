import React, {useCallback, useEffect, useState} from "react";
import {RemoteKernelPicker} from "./remote-kernel-picker";

// The native editor keeps its document session. Only kernel operations use SSH.
export function KernelChoice({rpc, remote, initialLocation, onClose, onAdvanced, onStart}) {
  const [info, setInfo] = useState(remote);
  const [candidates, setCandidates] = useState([]);
  const [target, selectTarget] = useState(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (info) return;
    let live = true;
    async function resolve() {
      if (target) {
        const bound = await rpc("native-bind", target);
        if (live) setInfo(bound.info);
        return;
      }
      const location = (attempt === 0 && initialLocation) || await rpc("native-target");
      if (!live) return;
      if (location.kind === "local") { onAdvanced(); return; }
      if (location.kind !== "paired" || !location.candidates?.length)
        throw Error(location.reason || "Could not identify the SSH workspace for this notebook.");
      if (location.candidates.length === 1 && !location.requiresConfirmation) selectTarget(location.candidates[0]);
      else setCandidates(location.candidates);
    }
    resolve().catch(e => {if (live) setError(e.message);});
    return () => {live = false;};
  }, [target, info, attempt, initialLocation]);
  const listPythons = useCallback(async () => (await rpc("paired-interpreters")).entries, [rpc]);
  const browse = useCallback(path => rpc("paired-browse-python", {path}), [rpc]);
  useEffect(() => {
    if (info) return;
    const escape = e => {if (e.key === "Escape") {e.preventDefault(); onClose();}};
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [info, onClose]);
  if (info) return <RemoteKernelPicker
    listPythons={listPythons} browse={browse} onClose={onClose} onSelect={onStart}
    initialDirectory={info.cwd}
    contextLabel={info.user + "@" + info.host + " · " + info.path}
  />;
  return <section className="kernel-manager remote-select" role="dialog" aria-label="Select Kernel">
    <header>{error || (target ? "Connecting to " + target.hostName + "…" :
      candidates.length ? "Select the notebook’s SSH host" : "Finding the notebook workspace…")}</header>
    {!target && candidates.map(item =>
      <button key={item.host+"|"+item.workspace} onClick={()=>selectTarget(item)}>{item.hostName} · {item.workspacePath}</button>)}
    {error && <><button onClick={()=>{setError(""); selectTarget(null); setCandidates([]); retry(i=>i+1);}}>Retry</button>
      <button onClick={onAdvanced}>Local or Jupyter Server…</button></>}
    <button onClick={onClose}>Cancel</button>
  </section>;
}
