import { promisify } from "node:util";
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID,createHash } from "node:crypto";
import bridge from "./local_kernel.py";
import { ServerConnection } from "@jupyterlab/services/lib/serverconnection";
import * as api from "@jupyterlab/services/lib/kernel/restapi";
import { getSpecs } from "@jupyterlab/services/lib/kernelspec/restapi";
import { KernelConnection } from "@jupyterlab/services/lib/kernel/default";
import WS from "ws";
import {pairedHosts, pairedRoots, openPaired, openTab, tabTarget} from "./paired";
import {resolveNativeTarget} from "./native-target";
import {clipboardRequests} from "./windows-clipboard";
import {kernelPreferences, scopeForLocation} from "./kernel-preference";
import {variableExpression, decodeVariableReply} from "./variable-query";

const partBytes=36*1024;
const checksum=bytes=>createHash("sha256").update(bytes).digest("hex");
function transfer(text) {
  const data=Buffer.from(text,"utf8");
  return {data, description:{bytes:data.length,hash:checksum(data)}};
}
function readPart(item,offset) {
  if (!Number.isSafeInteger(offset) || offset<0 || offset>=item.data.length) throw Error("Invalid transfer offset.");
  return {part:item.data.subarray(offset,offset+partBytes).toString("base64")};
}
const sessions = new Map();
let reaper;
function messageLog() {
  let enabled = false;
  const entries = [];
  return {
    set(enabledNext) {
      enabled = enabledNext;
      entries.length = 0;
    },
    clear() { entries.length = 0; },
    list() { return entries.slice(); },
    add(direction, channel, type, id, parent, content) {
      if (!enabled) return;
      const allowed = ["execution_state", "execution_count", "status", "found", "name", "ename"];
      const fields = Object.fromEntries(allowed.flatMap((key) => {
        const value = content?.[key];
        return typeof value === "boolean" || typeof value === "number" ||
          (typeof value === "string" && /^[A-Za-z0-9_]{1,80}$/.test(value))
          ? [[key, value]] : [];
      }));
      entries.push({ direction, channel, type, id, parent, fields });
      if (entries.length > 200) entries.shift();
    },
  };
}
function settings(url, token) {
  const address = new URL(url);
  if (
    address.username ||
    address.password ||
    address.search ||
    address.hash ||
    !(
      address.protocol === "https:" ||
      (address.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname))
    )
  )
    throw Error("Use HTTPS or a loopback SSH tunnel, without URL credentials.");
  // Supply auth in headers so tokens never appear in WebSocket URLs or debug output.
  class Socket extends WS {
    constructor(url, protocols) {
      super(url, protocols, {
        headers: token ? { Authorization: "token " + token } : {},
        followRedirects: false,
      });
    }
  }
  return ServerConnection.makeSettings({
    baseUrl: address.href.replace(/\/?$/, "/"),
    token,
    appendToken: false,
    WebSocket: Socket,
    init: { redirect: "error", cache: "no-store" },
  });
}
const python = process.platform === "win32" ? "python.exe" : "python3";
const specScript = String.raw`
import json, sys, site, os, tempfile
from pathlib import Path
site.addsitedir(site.getusersitepackages())
from jupyter_client.kernelspec import KernelSpecManager
manager = KernelSpecManager()
mode, name = sys.argv[1:3]
if mode == "list":
    print(json.dumps({k: manager.get_kernel_spec(k).display_name for k in manager.find_kernel_specs()
                      }))
else:
    path = Path(manager.get_kernel_spec(name).resource_dir) / "kernel.json"
    if mode == "write":
        patch = json.loads(sys.argv[3])
        with path.open(encoding="utf8") as file:
            data = json.load(file)
        data.update(patch)
        fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".orca-kernelspec-")
        try:
            with os.fdopen(fd, "w", encoding="utf8") as file:
                json.dump(data, file, indent=2)
                file.write("\n")
            os.replace(temp, path)
        finally:
            if os.path.exists(temp):
                os.unlink(temp)
    spec = manager.get_kernel_spec(name)
    print(json.dumps({"display_name":spec.display_name, "language":spec.language}))
`;
async function localSpecs(mode = "list", name = "", patch = {}) {
  if (mode !== "list" && !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/.test(name))
    throw Error("Invalid kernelspec name.");
  try {
    const { stdout } = await promisify(execFile)(python, ["-I", "-c", specScript, mode, name, JSON.stringify(patch)], {
      windowsHide: true, timeout: 12000,
    });
    return JSON.parse(stdout);
  } catch {
    throw Error("Cannot access this local kernelspec. Check Python, jupyter_client and file permissions.");
  }
}
async function local(name) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === "." || name === "..")
    throw Error("Invalid kernelspec name.");
  const cwd = await mkdtemp(join(tmpdir(), "orca-jupyter-"));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|userprofile|username|home|homedrive|homepath|appdata|localappdata|programdata|lang|lc_all|virtual_env|conda_prefix|cuda_path|cuda_visible_devices|ld_library_path)$/i.test(
        key,
      ),
    ),
  );
  const proc = spawn(
    python,
    ["-I", "-u", "-c", bridge, name],
    { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
  );
  const messages = messageLog();
  const pending = new Map();
  function fail() {
    for (const waiter of pending.values())
      waiter.reject(
        Error(
          "Local kernel unavailable. Check Python, jupyter_client and the kernelspec.",
        ),
      );
    pending.clear();
  }
  proc.on("error", fail);
  proc.on("exit", fail);
  proc.stdin.on("error", fail);
  const ready = new Promise((resolve, reject) =>
    pending.set("ready", { resolve, reject }),
  );
  createInterface({ input: proc.stdout }).on("line", (line) => {
    try {
      const item = JSON.parse(line);
      if (item.message) {
        messages.add(...item.message);
        return;
      }
      const id = item.ready ? "ready" : item.id,
        p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      item.error ? p.reject(Error(item.error)) : p.resolve(item.value);
    } catch {
      fail();
    }
  });
  const timer = setTimeout(() => {
    proc.stdin.end();
    fail();
  }, 42000);
  let spec;
  try {
    spec = await ready;
  } finally {
    clearTimeout(timer);
  }
  function request(op, code = "", offset = 0, detail = 0) {
    return new Promise((resolve, reject) => {
      if (proc.exitCode !== null || !proc.stdin.writable)
        return reject(Error("Local kernel closed"));
      const id = randomUUID();
      pending.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ id, op, code, offset, detail }) + "\n");
    });
  }
  return {
    spec,
    messages,
    label: "Local · " + name + " · " + cwd,
    execute: (code) => request("execute", code),
    query: (expression) => request("query", expression),
    inspect: (code, offset, detail) => request("inspect", code, offset, detail),
    interrupt: () => request("interrupt"),
    restart: () => request("restart"),
    close: () => proc.stdin.end(),
  };
}
async function remote(input) {
  const serverSettings = settings(input.url, input.token),
    model = input.attach
      ? await api.getKernelModel(input.attach, serverSettings)
      : await api.startNew({ name: input.name }, serverSettings);
  if (!model) throw Error("Kernel no longer exists.");
  let kernel;
  try {
    kernel = new KernelConnection({
      model,
      serverSettings,
      handleComms: false,
    });
  } catch (e) {
    if (!input.attach) await api.shutdownKernel(model.id, serverSettings);
    throw e;
  }
  const messages = messageLog();
  kernel.anyMessage.connect((_sender, { direction, msg }) => {
    messages.add(direction, msg.channel, msg.header.msg_type, msg.header.msg_id, msg.parent_header?.msg_id, msg.content);
  });
  const registered = await kernel.spec.catch(() => undefined);
  return {
    spec: {
      name: model.name,
      display_name: registered?.display_name || model.name,
      ...(registered?.language && { language: registered.language }),
    },
    messages,
    label: new URL(input.url).host + " · " + model.name,
    connectionState: () =>
      kernel.isDisposed ? "disconnected" : kernel.connectionStatus,
    query: async (expression) => {
      if (kernel.isDisposed || kernel.connectionStatus !== "connected")
        throw Error("Reconnect to the Jupyter server to inspect variables.");
      if (kernel.status === "busy")
        throw Error("Wait for the kernel to finish running.");
      const future = kernel.requestExecute({
        code: "", silent: true, store_history: false, allow_stdin: false,
        user_expressions: {orca_variables: expression},
      });
      try {
        return (await future.done).content.user_expressions?.orca_variables;
      } finally {
        future.dispose();
      }
    },
    inspect: async (code, cursor_pos, detail_level) => {
      const reply = await kernel.requestInspect({ code, cursor_pos, detail_level });
      return reply.content;
    },
    interrupt: () => kernel.interrupt(),
    restart: () => kernel.restart(),
    close: async () => {
      try {
        if (!input.attach) await kernel.shutdown();
      } finally {
        kernel.dispose();
      }
    },
    execute: async (code) => {
      const future = kernel.requestExecute({
        code,
        allow_stdin: false,
        stop_on_error: true,
      });
      let outputs = [],
        size = 0,
        truncated = false,
        clear = false;
      const displays = new Map();
      const execution = {};
      const reset = () => {
        outputs = [];
        size = 0;
        truncated = false;
        clear = false;
        displays.clear();
      };
      future.onIOPub = (msg) => {
        const k = msg.header.msg_type,
          c = msg.content;
        if (k === "execute_input") execution["iopub.execute_input"] = msg.header.date;
        if (k === "status" && ["busy", "idle"].includes(c.execution_state))
          execution["iopub.status." + c.execution_state] = msg.header.date;
        if (k === "clear_output") {
          if (c.wait) clear = true;
          else reset();
          return;
        }
        if (
          ![
            "stream",
            "error",
            "display_data",
            "execute_result",
            "update_display_data",
          ].includes(k)
        )
          return;
        if (clear) reset();
        if (truncated) return;
        const { transient, ...fields } = c,
          item = {
            ...fields,
            output_type: k === "update_display_data" ? "display_data" : k,
          };
        size += Buffer.byteLength(JSON.stringify(item));
        if (size > 820000) {
          outputs.push({
            output_type: "stream",
            name: "stderr",
            text: "[Output exceeds editor transport limit.]",
          });
          truncated = true;
          return;
        }
        if (k === "update_display_data") {
          for (const i of displays.get(transient?.display_id) || [])
            outputs[i] = item;
        } else {
          if (transient?.display_id) {
            const indices = displays.get(transient.display_id) || [];
            indices.push(outputs.length);
            displays.set(transient.display_id, indices);
          }
          outputs.push(item);
        }
      };
      try {
        const reply = await future.done;
        execution["shell.execute_reply"] = reply.header.date;
        return { outputs, count: reply.content.execution_count, execution };
      } finally {
        future.dispose();
      }
    },
  };
}
export default function activate(orca) {
  const clipboard = clipboardRequests();
  let activeEditor = null;
  let palette = null;
  const preferences = kernelPreferences(orca.storage);
  const editorScopes = new Map();
  function rememberScope(key, scope) {
    if (scope) editorScopes.set(key, {scope, at:Date.now()});
    else editorScopes.delete(key);
  }
  async function locate(key, panel, instance) {
    const location = await resolveNativeTarget(panel, instance, orca.storage);
    rememberScope(key, scopeForLocation(location));
    return location;
  }
  async function recordChoice(scope, choice) {
    try {
      await preferences.save(scope, choice);
      return {};
    } catch {
      return {preferenceError:"Kernel started, but Orca could not save this selection."};
    }
  }
  const ids = ["kernel-management", "contextual-help", "kernel-messages",
    ...[1, 2, 3].flatMap((group) => ["execute", "add", "remove"].map((action) => action + "-group-" + group))];
  for (const id of ids) {
    orca.commands?.register(id, () => {
      if (!activeEditor || Date.now() - activeEditor.at > 5000)
        return "Focus the target Jupyter Notebook editor before opening the command palette.";
      palette = { id, key: activeEditor.key, expiry: Date.now() + 10000 };
      return "Command queued for the Notebook that last held focus.";
    });
  }
  reaper = setInterval(() => {
    for (const [key, entry] of editorScopes)
      if (Date.now() - entry.at > 10 * 60 * 1000) editorScopes.delete(key);
    for (const [key, s] of sessions)
      if ((s.conn || s.file) && !s.pending && !s.saving && !s.opening && (!s.job || s.job.done) && Date.now() - s.lastSeen > 10 * 60 * 1000) {
        sessions.delete(key);
        Promise.resolve(s.file ? s.file.close() : s.conn.close()).catch(() => {});
      }
  }, 60000);
  reaper.unref?.();
  orca.panels.handle("notebook.kernel", async (input, { panel, signal }) => {
    if (
      typeof input.editorInstance !== "string" ||
      !/^[-a-zA-Z0-9]{1,64}$/.test(input.editorInstance)
    )
      throw Error("Invalid notebook instance.");
    const key = panel.id + "|" + input.editorInstance;
    try {
      if (input.op === "clipboard-text" || input.op === "clipboard-image-part") return await clipboard(key, input);
      if (input.op === "image-location") {
        const location = await resolveNativeTarget(panel, input.editorInstance, orca.storage);
        const bound = sessions.get(key)?.scope;
        if (location.kind === "paired" && bound?.kind === "paired") {
          const match = location.candidates.find(c => c.path === bound.path && c.host === bound.host && c.workspace === bound.workspace);
          if (match) return {kind:"paired", candidates:[match]};
        }
        return location;
      }
      if (input.op === "native-target") {
        return await locate(key, panel, input.editorInstance);
      }
      async function bindNative(scope) {
        const target = JSON.stringify([scope.host, scope.workspace, scope.path]);
        let state = sessions.get(key);
        if (state?.target && state.target !== target && !state.conn && !state.pending && !state.opening) {
          sessions.delete(key);
          await state.file.close();
          state = undefined;
        }
        if (state && state.target !== target) throw Error("Disconnect the current kernel before changing workspaces.");
        if (!state) {
          state = {target, scope, lastSeen:Date.now()};
          sessions.set(key,state);
          state.opening = openPaired(scope.host,scope.workspace,scope.path,{kernelOnly:true}).then(async file => {
            if (sessions.get(key) !== state) {
              await file.close();
              throw Error("The notebook tab has closed.");
            }
            state.file = file;
          });
        }
        try {
          await state.opening;
          state.lastSeen = Date.now();
          rememberScope(key, scope);
          return state;
        } catch (error) {
          if (sessions.get(key) === state) sessions.delete(key);
          throw error;
        } finally {state.opening = false;}
      }
      async function startPaired(s, python) {
        if (!s?.file || s.conn || s.pending) throw Error("Shut down the current kernel first.");
        s.pending=true;
        try {
          const conn=await s.file.kernel(python);
          if (signal?.aborted || sessions.get(key) !== s) {
            await conn.close();
            throw Error("The notebook tab closed before the kernel became ready.");
          }
          conn.messages=messageLog();
          s.conn=conn;
          return {spec:conn.spec,label:conn.label,identity:conn.identity,argv:conn.argv};
        } finally {s.pending=false;}
      }
      async function startRegular(selection) {
        const previous = sessions.get(key);
        if (previous?.target && previous.file && !previous.conn && !previous.pending) {
          sessions.delete(key);
          await previous.file.close();
        }
        if (sessions.has(key)) throw Error("Disconnect the current kernel first.");
        const state = {lastSeen:Date.now(), conn:null};
        sessions.set(key,state);
        try {
          state.conn = selection.local ? await local(selection.name || "python3") : await remote(selection);
          if (signal?.aborted || sessions.get(key) !== state) {
            await state.conn.close();
            throw Error("Request expired.");
          }
          return {label:state.conn.label, spec:state.conn.spec};
        } catch (e) {
          if (sessions.get(key) === state) sessions.delete(key);
          throw e;
        }
      }
      if (input.op === "restore-kernel") {
        const current = sessions.get(key);
        if (current?.conn) {
          const {label,spec,identity,argv} = current.conn;
          return {label,spec,...(identity && {identity,argv})};
        }
        const location = current?.scope ? undefined : await locate(key, panel, input.editorInstance);
        const scope = current?.scope ?? scopeForLocation(location);
        const choice = await preferences.read(scope);
        if (!choice || choice.kind === "manual") return location ? {location} : {};
        try {
          if (signal?.aborted) throw Error("Request expired.");
          if (choice.kind === "paired") {
            const state = current || await bindNative(scope);
            if (signal?.aborted) throw Error("Request expired.");
            return await startPaired(state, choice.python);
          }
          return await startRegular({local:true,name:choice.name});
        } catch {
          return {reason:"The saved kernel could not start. Select a kernel to continue.", ...(location && {location})};
        }
      }
      if (input.op === "native-bind") {
        const state = await bindNative({kind:"paired", host:input.host, workspace:input.workspace, path:input.path});
        return {info:state.file.info};
      }
      if (input.op === "paired-hosts") return {hosts:await pairedHosts()};
      if (input.op === "paired-roots") return {roots:await pairedRoots(input.host)};
      if (input.op === "paired-open-tab") return openTab(input.host,input.workspace,input.path);
      if (input.op === "paired-tab-target") return {target:await tabTarget(input.ticket)};
      if (input.op === "paired-open") {
        if (sessions.has(key)) throw Error("Close the current remote notebook first.");
        const state = {lastSeen:Date.now(), opening:true};
        sessions.set(key,state);
        openPaired(input.host,input.workspace,input.path).then(async file => {
          if (sessions.get(key)!==state) { await file.close(); return; }
          state.file=file;state.download=transfer(file.raw);
          state.scope={kind:"paired",host:input.host,workspace:input.workspace,path:file.info.path};
        }).catch(e=>{state.fileError=e.message;}).finally(()=>{state.opening=false;});
        return {};
      }
      if (input.op.startsWith("paired-")) {
        const s=sessions.get(key);
        if (!s) throw Error("Open the remote notebook again.");
        s.lastSeen=Date.now();
        if (input.op==="paired-close") {
          if (s.saving) throw Error("Wait for the save to finish.");
          sessions.delete(key);
          await s.file?.close();
          return {};
        }
        if (s.fileError) throw Error(s.fileError);
        if(input.op==="paired-interpreters" && s.file) return await s.file.interpreters();
        if(input.op==="paired-browse-python" && s.file) return await s.file.browsePython(input.path);
        if(s.target && !["paired-start","paired-result-part"].includes(input.op)) throw Error("This notebook is saved by the Orca file editor.");
        if (input.op==="paired-info") return s.file ? {info:s.file.info, transfer:s.download.description} : {info:null};
        if (!s.file) throw Error("Opening remote notebook.");
        if (input.op==="paired-read") return readPart(s.download,input.offset);
        if (input.op==="paired-result-part" && input.id===s.job?.id && s.job.download)
          return readPart(s.job.download,input.offset);
        if (input.op==="paired-save-begin") {
          if(s.saving) throw Error("A remote save is in progress.");
          if(!Number.isSafeInteger(input.bytes) || input.bytes<=0 || !/^[0-9a-f]{64}$/.test(input.hash))
            throw Error("Invalid notebook transfer.");
          s.upload={parts:[],received:0,bytes:input.bytes,hash:input.hash,revision:input.revision};
          s.saveId=randomUUID();s.saved=null;s.saveError=null;
          return {id:s.saveId};
        }
        if (input.op.startsWith("paired-save-")) {
          if(input.id!==s.saveId)throw Error("Another save was started.");
          const upload=s.upload;
          if(input.op==="paired-save-part") {
            if(!upload || input.offset!==upload.received || typeof input.part!=="string" || input.part.length>partBytes*4/3)
              throw Error("Invalid notebook transfer offset or length.");
            const data=Buffer.from(input.part,"base64");
            if(!data.length || upload.received+data.length>upload.bytes) throw Error("Unexpected notebook transfer length.");
            upload.parts.push(data);upload.received+=data.length;
            return {next:upload.received};
          }
          if(input.op==="paired-save-end" && upload) {
            const data=Buffer.concat(upload.parts);
            if(data.length!==upload.bytes || checksum(data)!==upload.hash) throw Error("Notebook upload checksum mismatch.");
            s.upload=null;s.saving=true;
            s.file.save(data.toString("utf8"),upload.revision,upload.hash)
              .then(sha=>{s.saved=sha;s.download={data,description:{bytes:data.length,hash:sha}};})
              .catch(e=>{s.saveError=e.message;}).finally(()=>{s.saving=false;});
          }
          if(s.saveError)throw Error(s.saveError);
          return {sha:s.saved};
        }
        if(input.op==="paired-start") {
          const result = await startPaired(s, input.python);
          return {...result,...await recordChoice(s.scope, {kind:"paired", python:input.python})};
        }
        throw Error("Unknown remote notebook operation.");
      }
      if (input.op === "palette") {
        const at = Date.now();
        if (palette && (palette.key !== key || palette.expiry <= at)) palette = null;
        activeEditor = { key, at };
        const command = palette?.id ?? null;
        palette = null;
        return { command };
      }
      if (input.op === "local-specs") return { specs: await localSpecs() };
      if (input.op === "local-spec") return { spec: await localSpecs("read", input.name) };
      if (input.op === "edit-local-spec") {
        const display_name = typeof input.displayName === "string" ? input.displayName.trim() : "";
        const language = typeof input.language === "string" ? input.language.trim() : "";
        if (!display_name || display_name.length > 120 || !language || language.length > 64)
          throw Error("Enter a valid display name and language.");
        return { spec: await localSpecs("write", input.name, { display_name, language }) };
      }
      if (input.op === "server-kernel") {
        const cfg = settings(input.url, input.token);
        if (!(await api.getKernelModel(input.id, cfg))) throw Error("Kernel no longer exists.");
        if (input.action === "interrupt") await api.interruptKernel(input.id, cfg);
        else if (input.action === "restart") await api.restartKernel(input.id, cfg);
        else if (input.action === "shutdown") await api.shutdownKernel(input.id, cfg);
        else throw Error("Unknown kernel action.");
        return {};
      }
      if (input.op === "specs") {
        const cfg = settings(input.url, input.token),
          s = await getSpecs(cfg);
        return {
          names: Object.keys(s.kernelspecs),
          specs: Object.fromEntries(Object.entries(s.kernelspecs).map(([name, spec]) => [
            name, { display_name: spec.display_name, language: spec.language },
          ])),
          preferred: s.default,
          running: (await api.listRunning(cfg)).map(({ id, name }) => ({
            id,
            name,
          })),
        };
      }
      if (input.op === "start") {
        let scope = sessions.get(key)?.scope ?? editorScopes.get(key)?.scope;
        if (!scope && orca.storage)
          scope = scopeForLocation(await locate(key,panel,input.editorInstance).catch(() => undefined));
        const result = await startRegular(input);
        // Explicitly choosing a server (or running an SSH notebook locally)
        // suppresses any older automatic choice without storing credentials.
        const choice = input.local && scope?.kind === "local"
          ? {kind:"local", name:result.spec.name} : {kind:"manual"};
        return {...result,...await recordChoice(scope,choice)};
      }
      const s = sessions.get(key);
      if (!s?.conn) throw Error("Select a kernel to start a session.");
      s.lastSeen = Date.now();
      if (input.op === "message-capture") {
        s.conn.messages.set(input.enabled === true);
        return {};
      }
      if (input.op === "message-list") return { messages: s.conn.messages.list() };
      if (input.op === "message-clear") {
        s.conn.messages.clear();
        return {};
      }
      if (input.op === "status") {
        const state = s.conn.connectionState?.() ?? "local";
        return { connected: state === "local" || state === "connected", state };
      }
      if (input.op === "close") {
        await s.conn.close();
        if(s.target) {
          sessions.delete(key);
          await s.file.close();
        } else if(s.file)s.conn=null;
        else sessions.delete(key);
        return {};
      }
      if (input.op === "interrupt") {
        if (s.restarting) throw Error("Kernel is restarting.");
        await s.conn.interrupt();
        return {};
      }
      if (input.op === "restart") {
        if (s.restarting) throw Error("Kernel is restarting.");
        s.restarting = true;
        try {
          const result = await s.conn.restart();
          if (s.job && !s.job.done)
            Object.assign(s.job, {done: true, error: "Kernel restarted during execution."});
          if (result?.identity) s.conn.identity = result.identity;
          return result ?? {};
        } finally {
          s.restarting = false;
        }
      }
      if (input.op === "variables" || input.op === "variable-data") {
        if (s.restarting || (s.job && !s.job.done)) throw Error("Wait for the kernel to finish running.");
        if (!/^python$/i.test(s.conn.spec.language || ""))
          throw Error("Variable inspection requires a Python kernel.");
        const expression = variableExpression(input);
        return decodeVariableReply(await s.conn.query(expression));
      }
      if (input.op === "inspect") {
        if (s.job && !s.job.done) return { text: "" };
        if (typeof input.code !== "string" || !Number.isSafeInteger(input.offset))
          throw Error("Invalid inspection request.");
        const offset = Array.from(input.code.slice(0, input.offset)).length;
        const reply = await s.conn.inspect(input.code, offset, input.detail === 1 ? 1 : 0);
        const text = reply.found && reply.data?.["text/plain"];
        return { text: typeof text === "string" ? text.slice(0, 50000) : "" };
      }
      if (input.op === "run") {
        if (s.restarting || (s.job && !s.job.done)) throw Error("Kernel is busy.");
        const job = { id: randomUUID(), done: false };
        s.job = job;
        s.conn.execute(input.code,input.cell).then(
          (value) => {
            if (!job.done) Object.assign(job, { done: true, value });
          },
          () => {
            if (job.done) return;
            const error = s.restarting ? "Kernel restarted during execution."
              : "Execution connection lost. Check kernel status before retrying.";
            Object.assign(job, { done: true, error });
          },
        );
        return { id: job.id };
      }
      if (input.op === "poll" && s.job?.id === input.id) {
        const job=s.job;
        if(s.file && job.done && !job.error) {
          if(!job.download) {job.download=transfer(JSON.stringify(job.value));delete job.value;}
          return {id:job.id,done:true,transfer:job.download.description};
        }
        return job;
      }
      throw Error("Unknown kernel operation.");
    } catch (e) {
      return {
        error:
          input.local || !["start", "specs", "server-kernel"].includes(input.op)
            ? String(e.message).slice(0, 220)
            : "Jupyter connection failed. Check URL, token, TLS and kernelspec.",
      };
    }
  });
}
export async function deactivate() {
  clearInterval(reaper);
  await Promise.allSettled([...sessions.values()].map((s) => s.file ? s.file.close() : s.conn?.close()));
  sessions.clear();
}
