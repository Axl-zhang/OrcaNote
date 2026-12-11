import {createHash} from "node:crypto";

export type NotebookScope =
  | {kind:"local"; workspace?:string; path:string}
  | {kind:"paired"; host:string; workspace:string; path:string};

type Choice = {kind:"paired"; python:string} | {kind:"local"; name:string} | {kind:"manual"};

export function scopeForLocation(location): NotebookScope | undefined {
  if (location?.kind === "local" && location.path) return location;
  if (location?.kind === "paired" && location.candidates.length === 1 && !location.requiresConfirmation)
    return {kind:"paired", ...location.candidates[0]};
}

function keys(scope: NotebookScope) {
  const hash = parts => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const host = scope.kind === "paired" ? scope.host : process.platform;
  // Local document identity also works outside Orca workspaces. SSH paths can
  // repeat on other hosts and workspaces, so both ids qualify a remote path.
  const identity = scope.kind === "paired" ? [scope.kind, host, scope.workspace] : [scope.kind, host];
  return {document:"kernel.doc." + hash([...identity, scope.path]),
    workspace:scope.workspace && "kernel.ws." + hash([scope.kind, host, scope.workspace])};
}

export function kernelPreferences(storage) {
  let writing = Promise.resolve();
  async function read(scope: NotebookScope): Promise<Choice | undefined> {
    if (!storage || !scope) return;
    await writing;
    const k = keys(scope);
    const choice = await storage.get(k.document) ?? (k.workspace && await storage.get(k.workspace));
    if (choice?.kind === "paired" && scope.kind === "paired" && typeof choice.python === "string" &&
      choice.python.startsWith("/") && !/[\x00-\x1f]/.test(choice.python)) return choice;
    if (choice?.kind === "local" && scope.kind === "local" && typeof choice.name === "string" &&
      /^[a-zA-Z0-9._-]{1,100}$/.test(choice.name)) return choice;
    if (choice?.kind === "manual") return {kind:"manual"};
  }
  async function save(scope: NotebookScope, choice: Choice) {
    if (!storage || !scope) return;
    const k = keys(scope);
    const update = writing.then(async () => {
      await storage.set(k.document, choice);
      if (k.workspace) await storage.set(k.workspace, choice);
    });
    writing = update.catch(() => {});
    await update;
  }
  return {read, save};
}
