import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {join, posix, win32} from "node:path";
import {promisify} from "node:util";
import {localWorktrees, pairedEnvironments, pairedRoots} from "./paired";

const exec = promisify(execFile);

// Orca 1.4.301's document API omits the path. On Windows the editor header
// exposes its full path as UI Automation HelpText. The per-frame marker and
// its containing Jupyter frame identify the pane even when focus has moved.
const readEditorHeader = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$element = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$marker = [System.Windows.Automation.PropertyCondition]::new($element::NameProperty, $env:ORCA_NOTEBOOK_MARKER)
$header = [System.Windows.Automation.PropertyCondition]::new($element::ClassNameProperty, 'editor-header-path')
$hits = @()
foreach ($process in @(Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0)) {
  $window = $element::FromHandle($process.MainWindowHandle)
  foreach ($item in $window.FindAll($scope::Descendants, $marker)) {
    if ($item.Current.IsOffscreen) { continue }
    $frame = $item
    for ($i = 0; $i -lt 8 -and $frame; $i++) {
      if ($frame.Current.Name -cin @('Jupyter Notebook', 'OrcaNote') -and $frame.Current.ControlType -eq [System.Windows.Automation.ControlType]::Group) { break }
      $frame = $walker.GetParent($frame)
    }
    if (!$frame -or $frame.Current.Name -cnotin @('Jupyter Notebook', 'OrcaNote')) { continue }
    $pane = $walker.GetParent($frame)
    if (!$pane) { continue }
    # Only siblings of the guest are eligible. Read the native button's title,
    # since Chromium may add spaces between the visual directory and basename.
    $frameRect = $frame.Current.BoundingRectangle
    foreach ($candidate in $pane.FindAll($scope::Children, $header)) {
      $button = $candidate.Current
      if ($button.IsOffscreen -or $button.ControlType -ne [System.Windows.Automation.ControlType]::Button) { continue }
      $buttonRect = $button.BoundingRectangle
      if ($buttonRect.Left -lt $frameRect.Left - 2 -or $buttonRect.Right -gt $frameRect.Right + 2 -or
          $buttonRect.Bottom -gt $frameRect.Top + 2 -or $frameRect.Top - $buttonRect.Bottom -gt 80) { continue }
      if ($item.Current.Name -ceq $env:ORCA_NOTEBOOK_MARKER) {
        $hits += $button.HelpText
      }
    }
  }
}
if ($hits.Count -eq 1) { [Console]::Write($hits[0]) }
`;

const unresolved = (reason: string) => ({kind: "unresolved" as const, reason});

export async function resolveNativeTarget(panel, editorInstance: string, storage?) {
  if (panel?.surface !== "editor" || !/^[a-f\d-]{36}$/i.test(editorInstance))
    return unresolved("Open the kernel picker in the notebook editor.");
  if (process.platform !== "win32")
    return unresolved("This version of Orca does not expose the notebook path on this platform.");

  let path: string;
  try {
    const shell = join(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const result = await exec(shell, ["-NoProfile", "-NonInteractive", "-EncodedCommand",
      Buffer.from(readEditorHeader, "utf16le").toString("base64")], {
      encoding: "utf8", timeout: 10000, windowsHide: true, maxBuffer: 65536,
      env: {...process.env, ORCA_NOTEBOOK_MARKER: "Notebook kernel picker " + editorInstance},
    });
    path = result.stdout;
  } catch {
    return unresolved("The notebook header could not be read in this editor tab.");
  }
  return resolveNotebookPath(path, storage);
}

export async function resolveNotebookPath(path: string, storage?) {
  if (!/\.ipynb$/i.test(path) || /[\x00-\x1f]/.test(path))
    return unresolved("Orca did not expose a notebook filename in this editor tab.");
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)) {
    // The SDK's current workspace follows focus, which may already be in a
    // different pane. Only share a default when this path identifies one root.
    const worktrees = await localWorktrees().catch(() => []);
    const matches = worktrees.filter(w => {
      if (typeof w.path !== "string" || !win32.isAbsolute(w.path)) return false;
      const relative = win32.relative(w.path, path);
      return relative && relative !== ".." && !relative.startsWith("..\\") && !win32.isAbsolute(relative);
    });
    return {kind: "local" as const, path:win32.normalize(path),
      ...(matches.length === 1 && {workspace:matches[0].id})};
  }
  if (!path.startsWith("/") || path.startsWith("//") || posix.normalize(path) !== path)
    return unresolved("Orca did not expose an absolute Linux notebook path.");

  // List paired workspace *metadata* only. Paths can be identical on several
  // hosts or belong to nested workspaces. The picker displays each identity.
  const environments = await pairedEnvironments().catch(() => []);
  const listings = await Promise.allSettled(environments.map(async host => {
    const fingerprint = value => createHash("sha256").update(value).digest("hex");
    const indexKey = "kernel.roots." + fingerprint(host.id);
    const known = await storage?.get(indexKey).catch(() => null);
    if (!host.connected) {
      // A disconnected host with a different known set of workspace roots
      // need not interrupt this editor. Never route to a disconnected host.
      const parents = [];
      for (let dir = posix.dirname(path); ; dir = posix.dirname(dir)) {
        parents.push(fingerprint(dir));
        if (dir === "/") break;
      }
      return {confirm:!Array.isArray(known) || parents.some(p => known.includes(p)), candidates:[]};
    }
    const roots = await pairedRoots(host.id);
    const complete = roots.length < 500;
    if (complete && storage) {
      const hashes = [...new Set(roots.map(root => fingerprint(posix.resolve(root.path))))].sort();
      if (JSON.stringify(known) !== JSON.stringify(hashes)) await storage.set(indexKey, hashes).catch(() => {});
    }
    const candidates = roots.filter(root => path.startsWith(root.path.replace(/\/$/, "") + "/"))
      .map(root => ({host:host.id, hostName:host.name, workspace:root.id, workspacePath:root.path, path}));
    return {confirm:!complete, candidates};
  }));
  const candidates = listings.flatMap(listing => listing.status === "fulfilled" ? listing.value.candidates : []);
  if (candidates.length) return {kind: "paired" as const, candidates,
    requiresConfirmation:listings.some(listing => listing.status === "rejected" || listing.value.confirm)};
  return {...unresolved("Orca could not confirm the paired SSH workspace containing this file."), path};
}
