import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";

// Exercise the actual worker handler, substituting only the native editor path,
// SSH transport and Jupyter server. Orca's private store survives worker reloads.
const src = fileURLToPath(new URL("../src/", import.meta.url));
const fixture = globalThis.kernelPreferenceFixture = {
  path:"/work/a.ipynb", hosts:[{id:"one",connected:true}, {id:"two",connected:true}],
  roots:{one:[{id:"w",path:"/work"}], two:[{id:"else",path:"/else"}]}, starts:[], missing:null,
};
const built = await build({
  entryPoints:[src + "kernel.ts"], platform:"node", format:"cjs", bundle:true, write:false,
  loader:{".py":"text"}, external:["bufferutil","utf-8-validate"],
  plugins:[{name:"fixture",setup(b) {
    b.onResolve({filter:/^\.\/native-target$/}, () => ({path:"location",namespace:"test"}));
    b.onResolve({filter:/^\.\/paired$/}, () => ({path:"paired",namespace:"test"}));
    b.onResolve({filter:/^@jupyterlab\/services\/lib\/kernel\/(?:default|restapi)$/}, args => ({path:args.path,namespace:"test"}));
    b.onLoad({filter:/.*/,namespace:"test"}, ({path}) => {
      if (path === "location") return {resolveDir:src,contents:`
        import {resolveNotebookPath} from "./native-target.ts";
        export const resolveNativeTarget = (panel, instance, storage) =>
          resolveNotebookPath(globalThis.kernelPreferenceFixture.path, storage);`};
      if (path === "paired") return {contents:`
        const f=globalThis.kernelPreferenceFixture;
        export const pairedEnvironments=async()=>f.hosts;
        export const pairedHosts=async()=>f.hosts.filter(h=>h.connected);
        export const pairedRoots=async id=>f.roots[id];
        export const localWorktrees=async()=>[{id:"win",path:"C:/work"}];
        export const tabTarget=async()=>{},openTab=async()=>{};
        export const openPaired=async(host,workspace,path)=>({
          info:{path},raw:"{}",close:async()=>{},kernel:async python=>{
            if (python===f.missing) throw Error("Interpreter removed");
            f.starts.push({host,workspace,path,python});
            return {identity:{executable:python},label:python,spec:{name:"python3"},close:async()=>{}};
          }
        });`};
      if (path.endsWith("/default")) return {contents:`
        export class KernelConnection {
          anyMessage={connect() {}}; spec=Promise.resolve({language:"python"}); dispose() {}
        }`};
      return {contents:`
        export const getKernelModel=async()=>({id:"attached",name:"python3"});
        export const startNew=async()=>{},shutdownKernel=async()=>{},listRunning=async()=>[],
          interruptKernel=async()=>{},restartKernel=async()=>{};`};
    });
  }}],
});
const mod = {exports:{}};
new Function("module","exports","require",built.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {default:activate,deactivate} = mod.exports;
const data = new Map();
const storage = {get:async k=>structuredClone(data.get(k) ?? null),set:async(k,v)=>data.set(k,structuredClone(v))};
let handler;
const boot = () => activate({storage,panels:{handle:(_,fn)=>{handler=fn;}}});
const call = (op,fields={}) => handler({editorInstance:"frame",op,...fields},
  {panel:{id:"panel",surface:"editor"},signal:new AbortController().signal});
const start = async (python) => {
  const {candidates} = await call("native-target");
  assert.ok((await call("native-bind",candidates[0])).info);
  return call("paired-start",{python});
};
const a="/work/.venv/bin/python", b="/opt/other/bin/python";
try {
  boot();
  assert.equal((await call("restore-kernel")).label,undefined);
  assert.equal((await start(a)).label,a);
  await call("close");
  fixture.missing="/missing/python";
  assert.match((await start(fixture.missing)).error,/removed/);
  assert.equal((await call("restore-kernel")).label,a);
  await call("close");
  fixture.path="/work/b.ipynb";
  assert.equal((await call("restore-kernel")).label,a);
  await call("close");
  assert.equal((await start(b)).label,b);
  await deactivate();
  boot();
  fixture.path="/work/a.ipynb";
  fixture.hosts[1].connected=false;
  assert.equal((await call("restore-kernel")).label,a);
  await call("close");
  fixture.path="/work/c.ipynb";
  assert.equal((await call("restore-kernel")).label,b);
  await call("close");
  fixture.missing=b;
  assert.match((await call("restore-kernel")).reason,/saved kernel/i);
  assert.match((await call("paired-start",{python:b})).error,/removed/);
  assert.equal((await call("paired-start",{python:a})).label,a);
  await call("close");
  fixture.hosts[1].connected=true;
  fixture.roots.two=[{id:"w",path:"/work"}];
  const ambiguous=await call("restore-kernel");
  assert.equal(ambiguous.location.candidates.length,2);
  fixture.hosts[1].connected=false;
  assert.equal((await call("restore-kernel")).location.requiresConfirmation,true);
  fixture.hosts=[{id:"two",connected:true}];
  assert.equal((await call("restore-kernel")).label,undefined);
  fixture.hosts=[{id:"one",connected:true}];
  fixture.roots.one=[{id:"different",path:"/work"}];
  assert.equal((await call("restore-kernel")).label,undefined);
  fixture.roots.one=[{id:"w",path:"/work"}];
  fixture.path="/work/a.ipynb";
  assert.equal((await call("restore-kernel")).label,a);
  await call("close");
  const connected=await call("start",{url:"https://test.invalid",token:"only-in-memory",attach:"running-id"});
  assert.equal(connected.spec.name,"python3");
  await call("close");
  assert.equal((await call("restore-kernel")).label,undefined);
  assert.doesNotMatch(JSON.stringify([...data]),/only-in-memory|running-id|test\.invalid|\.ipynb/);
  fixture.path="C:/work/a.ipynb";
  assert.equal((await call("restore-kernel")).label,undefined);
  const local=await call("start",{local:true,name:"python3"});
  assert.equal(local.spec?.name,"python3",local.error);
  await call("close");
  fixture.path="C:/work/nested/new.ipynb";
  const restored=await call("restore-kernel");
  assert.equal(restored.spec?.name,"python3",restored.reason || restored.error);
  assert.match(restored.label,/^Local/);
  await call("close");
  await call("native-target");
  await call("start",{url:"https://test.invalid",token:"never-store-me",attach:"attached"});
  await call("close");
  assert.equal((await call("restore-kernel")).label,undefined);
  assert.doesNotMatch(JSON.stringify([...data]),/never-store-me|attached|test\.invalid|\.ipynb/);
  assert.ok(fixture.starts.every(s=>s.host==="one" && s.workspace==="w"));
  console.log("Worker kernel preference restore, override, isolation, offline targets and private storage passed.");
} finally {
  await deactivate();
  delete globalThis.kernelPreferenceFixture;
}
