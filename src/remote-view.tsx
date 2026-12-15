import React, {useEffect,useState} from "react";

import {download,upload} from "./paired-transfer";

const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));

export function RemoteNotebook({App,rpc,decode,onExit,target}) {
  const [hosts,setHosts]=useState([]),[host,setHost]=useState(""),[roots,setRoots]=useState([]),[workspace,setWorkspace]=useState("");
  const [path,setPath]=useState(""),[session,setSession]=useState(null),[working,work]=useState(false),[status,say]=useState("");
  async function refresh() {
    try {const {hosts}=await rpc("paired-hosts");setHosts(hosts);if(hosts.length===1)setHost(hosts[0].id);
      if(!hosts.length)say("Connect a paired SSH target in Orca to open its notebooks.");
    } catch(e){say(e.message);}
  }
  useEffect(()=>{if(target) open(target); else refresh();},[]);
  useEffect(()=>{
    let current=true;
    setWorkspace("");setRoots([]);
    if(host)rpc("paired-roots",{host}).then(({roots})=>{
      if(!current)return;setRoots(roots);if(roots.length===1)setWorkspace(roots[0].id);
    }).catch(e=>{if(current)say(e.message);});
    return ()=>{current=false;};
  },[host]);
  async function open(location) {
    work(true);say("Opening remote notebook…");
    try {
      if (!location) {
        await rpc("paired-open-tab",{host,workspace,path});
        say("Opened in the editor tab.");
        return;
      }
      await rpc("paired-open",location);
      let r;
      do {await wait(400);r=await rpc("paired-info");}while(!r.info);
      const raw=await download(rpc,"paired-read",r.transfer);
      const doc={remote:{...r.info,environment:location.host,workspace:location.workspace},value:decode(raw),readOnly:false,dirty:false,onReplace:()=>({dispose(){}}),
        change(value){doc.value=value;doc.dirty=true;},
        async flush(){
          if(doc.saving)return doc.saving;
          const value=doc.value;
          doc.saving=(async()=>{
            const sha=await upload(rpc,value,doc.remote.sha);
            doc.dirty=doc.value!==value;doc.remote.sha=sha;return sha;
          })();
          try{return await doc.saving;}finally{doc.saving=null;}
        }
      };
      setSession(doc);say("");
    }catch(e){await rpc("paired-close").catch(()=>{});say(e.message);}
    finally{work(false);}
  }
  if(session)return <div className="remote-frame"><div className="remote-location" title={session.remote.path}>
    {session.remote.user}@{session.remote.host} · {session.remote.path}
  </div><App session={session}/></div>;
  if(target)return <section className="remote-open" role="status">{status || "Opening remote notebook…"}
    {!working && <button onClick={()=>open(target)}>Retry</button>}</section>;
  return <section className="remote-open"><h2>Open remote notebook</h2>
    <label>Paired SSH host<select value={host} disabled={working} onChange={e=>setHost(e.target.value)}><option value="">Select connected host</option>{hosts.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
    <label>Workspace<select value={workspace} disabled={working} onChange={e=>setWorkspace(e.target.value)}><option value="">Select remote workspace</option>{roots.map(r=><option key={r.id} value={r.id}>{r.path}</option>)}</select></label>
    <label>Notebook path<input value={path} disabled={working} placeholder="Path inside this workspace (.ipynb)" onChange={e=>setPath(e.target.value)}/></label>
    <button disabled={working||!workspace||!path} onClick={()=>open(null)}>Open in editor</button>
    <button disabled={working} onClick={refresh}>Refresh hosts</button>{onExit&&<button disabled={working} onClick={onExit}>Back</button>}
    {status&&<p role="status">{status}</p>}
  </section>;
}
