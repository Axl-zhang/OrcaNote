import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {homedir} from "node:os";
import {randomUUID,createHash} from "node:crypto";
import {deflateSync, inflateSync} from "node:zlib";
import {basename,join,posix} from "node:path";
import {fileURLToPath} from "node:url";
import helper from "./paired_agent.py";
import bridge from "./local_kernel.py";

const exec = promisify(execFile);
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const cli = process.env.ORCA_CLI_COMMAND || (process.platform === "win32"
  ? join(process.env.LOCALAPPDATA, "Programs/orca/resources/bin/orca.exe")
  : "orca-ide");

async function call(environment, args) {
  let stdout;
  try {
    ({stdout} = await exec(cli, [...args, ...(environment === "local" ? [] : ["--environment", environment]), "--json"], {
      windowsHide:true, timeout:30000, maxBuffer:8*1024*1024,
    }));
  } catch (error) {
    stdout=error.stdout;
    if (!stdout) throw Error("Orca CLI unavailable or timed out (" + args.slice(0,2).join(" ") + ").");
  }
  const reply=JSON.parse(stdout);
  if (!reply.ok) throw Error("Orca: " + (reply.error?.code || "request failed") + ". Check the paired SSH connection.");
  return reply.result;
}
export async function pairedEnvironments() {
  const [saved, known]=await Promise.all([call("local",["environment","list"]),call("local",["host","list"])]);
  const connected=new Set(known.hosts.filter(h=>h.kind==="ssh" && h.connected).map(h=>h.id));
  return saved.environments.filter(e=>e.connectionDependency==="ssh-tunnel")
    .map(e=>({id:e.id,name:e.name,connected:connected.has(e.orcadDeployment?.sshTargetId)}));
}
export async function pairedHosts() {
  return (await pairedEnvironments()).filter(h=>h.connected).map(({id,name})=>({id,name}));
}
export async function localWorktrees() {
  const {worktrees,truncated}=await call("local",["worktree","ps","--limit","500"]);
  if (truncated) return [];
  return worktrees.filter(w=>w.hostId === "local").map(w=>({id:w.worktreeId,path:w.path}));
}
export async function pairedRoots(id) {
  if (!(await pairedHosts()).some(h=>h.id===id)) throw Error("Connect this SSH target in Orca first.");
  const {worktrees}=await call(id,["worktree","list","--limit","500"]);
  return worktrees.filter(w=>w.path?.startsWith("/")).map(({id,path})=>({id,path}));
}
const links = join(process.env.LOCALAPPDATA || homedir(), "Orca", "Remote Notebooks");
export async function tabTarget(ticket) {
  if (!/^[0-9a-f-]{36}$/.test(ticket)) throw Error("Invalid notebook tab.");
  return JSON.parse(await readFile(join(links, ".targets", ticket+".json"), "utf8"));
}
export async function openTab(host, workspace, path) {
  const root=(await pairedRoots(host)).find(w=>w.id===workspace);
  if (!root || typeof path!=="string") throw Error("Choose a paired workspace and notebook.");
  path=posix.resolve(root.path,path);
  if (!path.startsWith(root.path.replace(/\/$/,"")+"/") || !path.endsWith(".ipynb"))
    throw Error("Choose an ipynb inside this workspace.");
  const target={host,workspace,path}, encoded=JSON.stringify(target);
  // One local tab folder per remote directory. Keep the visible project name meaningful.
  const parent=posix.dirname(path);
  const safeName = value => value.replace(/[<>:"\\|?*\x00-\x1f]/g,"_").replace(/[. ]+$/g,"_");
  const key=createHash("sha256").update(JSON.stringify([host,workspace,parent])).digest("hex").slice(0,24);
  const folder=join(links,key,safeName(posix.basename(root.path)+" - "+(parent===root.path?"SSH":posix.basename(parent)+" (SSH)")));
  const name=posix.basename(path);
  const file=join(folder,safeName(name)===name ? name : key+"-"+createHash("sha256").update(name).digest("hex").slice(0,8)+".ipynb");
  await mkdir(folder,{recursive:true});
  await mkdir(join(links,".targets"),{recursive:true});
  try { await readFile(file); }
  catch(e) {
    if(e.code!=="ENOENT") throw e;
    const ticket=randomUUID();
    await writeFile(join(links,".targets",ticket+".json"),encoded,{flag:"wx",mode:0o600});
    const locator={nbformat:4,nbformat_minor:5,metadata:{orca_remote_tab:ticket},cells:[]};
    try {await writeFile(file,JSON.stringify(locator),{flag:"wx",mode:0o600});}
    catch(error){if(error.code!=="EEXIST")throw error;}
  }
  // Installed workers live in <plugin key>/<content hash>/kernel.mjs.
  // A development checkout has no installed key and uses the local namespace.
  const installKey = basename(fileURLToPath(new URL("../", import.meta.url)));
  const keyForEditor = /^[a-z0-9][a-z0-9-]*\.jupyter-workbook$/.test(installKey)
    ? installKey : "local.jupyter-workbook";
  return call("local",["plugin","open",keyForEditor,"--editor",file]);
}
const pack = v => deflateSync(Buffer.from(JSON.stringify(v))).toString("base64");

export async function openPaired(host, workspace, path, {kernelOnly = false}: {kernelOnly?: boolean} = {}) {
  const root=(await pairedRoots(host)).find(w=>w.id===workspace);
  if (!root) throw Error("Choose a workspace on this paired host.");
  if (typeof path!=="string" || !path.endsWith(".ipynb") || path.includes("\0")) throw Error("Enter a remote .ipynb path.");
  const tag=randomUUID(), boot="import sys,base64,zlib;print('BOOT|"+tag+"',flush=True);exec(zlib.decompress(base64.b64decode(sys.stdin.readline())))";
  const command="stty -echo -icanon; python3 -u -c \"" + boot + "\"; stty sane";
  const {terminal}=await call(host,["terminal","create","--worktree","id:"+root.id,"--title","Remote Notebook","--command",command]);
  const target=["--terminal",terminal.handle];
  let cursor="0",closed=false,chain=Promise.resolve();
  const send=t=>call(host,["terminal","send",...target,"--text",t,"--enter"]);
  async function receive(end, deadline=Date.now()+50000) {
    let data="";
    while (Date.now()<deadline && !closed) {
      const result=await call(host,["terminal","read",...target,"--cursor",cursor,"--limit","3000"]);
      cursor=result.terminal.nextCursor;
      for (const line of result.terminal.tail) {
        if (line.trim()===end) return data;
        if(line.startsWith("NB|")) data+=line.slice(3).trim();
        if(line.startsWith("FAIL|")) throw Error(line.slice(5,300));
      }
      if (result.terminal.status==="exited") throw Error("The remote notebook process exited.");
      await pause(100);
    }
    throw Error("No response from the paired SSH workspace. Check its connection.");
  }
  async function close() {
    if (closed) return;
    closed=true;
    try { await send("QUIT"); } finally { await call(host,["terminal","close",...target]); }
  }
  async function exchange(r) {
    let encoded=pack(r);
    if(encoded.length>12000) {
      await send("S|"+encoded.slice(0,12000));encoded=encoded.slice(12000);
    }
    while (encoded.length>12000) {
      await send("P|"+encoded.slice(0,12000));encoded=encoded.slice(12000);
    }
    await send("Q|"+encoded);
    let output="";
    while (true) {
      const block=await receive("END|"+tag);
      if (!/^[01]/.test(block)) throw Error("Incomplete paired terminal reply.");
      output+=block.slice(1);
      if (block[0]==="0") break;
      await send("NEXT");
    }
    const response=JSON.parse(inflateSync(Buffer.from(output,"base64")).toString("utf8"));
    if (response.error) throw Error(response.error);
    return response.value;
  }
  function request(r) {
    const result=chain.then(()=>exchange(r));
    chain=result.catch(()=>{});
    return result;
  }
  try {
    await receive("BOOT|"+tag);
    const config=JSON.stringify({root:root.path,path,tag,bridge,kernelOnly});
    const source="import json\nCONFIG=json.loads("+JSON.stringify(config)+")\n"+helper;
    const wrapped="try:\n exec("+JSON.stringify(source)+")\nexcept Exception as exc:\n print('FAIL|'+str(exc)[:250],flush=True)";
    const payload=deflateSync(Buffer.from(wrapped)).toString("base64");
    // Avoid command-line length limits even when the bridge grows.
    if(payload.length>24000) throw Error("Remote bootstrap exceeds terminal input limit.");
    await send(payload);
    await receive("READY|"+tag);
    const info=await request({op:"info"});
    const raw=kernelOnly ? null : await request({op:"read"});
    // PNG data dominates typical plot notebooks. Reuse exact bytes already present on the remote endpoint.
    const knownImages=new Map();
    function remember(outputs) {
      for(const output of outputs || []) {
        const png=output.data?.["image/png"];
        if(typeof png==="string" && png.length>=4096 && !knownImages.has(png))
          knownImages.set(png,createHash("sha256").update(png).digest("hex"));
      }
    }
    if (!kernelOnly) for(const cell of JSON.parse(raw).cells) remember(cell.outputs);
    async function kernel(python) {
      const {spec,identity,argv}=await request({op:"start",python});
      async function run(op,fields={},cell="") {
        const id=randomUUID(),ref="run:"+(cell||id);
        await request({op:"submit",request:{op,id,...fields}});
        while (!closed) {
          const r=await request({op:"result",id,ref});
          if(r) {
            if(r.error)throw Error(r.error);
            if (!kernelOnly) remember(r.value?.outputs);
            return r.value;
          }
          await pause(800);
        }
        throw Error("Remote notebook closed.");
      }
      return {spec,identity,argv,label:info.user+"@"+identity.host+" · "+identity.executable,
        execute:(code,cell)=>run("execute",{code},cell),inspect:(code,offset,detail)=>run("inspect",{code,offset,detail}),
        query:expression=>run("query",{code:expression}),
        interrupt:()=>run("interrupt"),restart:()=>run("restart"),close:()=>request({op:"stop"})};
    }
    async function save(text, expected, hash) {
      if (kernelOnly) throw Error("Orca manages this editor's notebook file.");
      const pieces=[];
      let start=0;
      for(const item of text.matchAll(/"([A-Za-z0-9+/=]{4096,})"/g)) {
        const ref=knownImages.get(item[1]);
        if(ref) {
          pieces.push(text.slice(start,item.index+1),{image:ref});
          start=item.index+item[0].length-1;
        }
      }
      pieces.push(text.slice(start));
      const saved=await request({op:"save",sha:expected,hash,pieces});
      if (saved!==hash) throw Error("Remote file checksum mismatch.");
      info.sha=saved;
      return saved;
    }
    return {raw,info,kernel,save,close,
      interpreters:()=>request({op:"interpreters"}),
      browsePython:(path?:string)=>request({op:"browse-python",path})};
  } catch(error) {
    await close().catch(()=>{});throw error;
  }
}
