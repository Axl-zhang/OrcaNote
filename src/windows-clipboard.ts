import {execFile} from "node:child_process";
import {join} from "node:path";

function writeClipboard(kind: "png" | "text", base64: string) {
  if (process.platform !== "win32") throw Error("System clipboard access is unavailable on this platform.");
  const setData = kind === "text"
    ? "[Windows.Forms.Clipboard]::SetText([Text.Encoding]::UTF8.GetString($bytes))"
    : `Add-Type -AssemblyName PresentationCore
$stream = [IO.MemoryStream]::new($bytes)
$image = [Windows.Media.Imaging.BitmapFrame]::Create($stream)
$encoder = [Windows.Media.Imaging.BmpBitmapEncoder]::new()
$encoder.Frames.Add($image)
$bmp = [IO.MemoryStream]::new()
$encoder.Save($bmp)
# CF_DIB starts at the info header, after the 14-byte bitmap file header.
$dib = [IO.MemoryStream]::new()
$bmp.Position = 14
$bmp.CopyTo($dib)
$dib.Position = 0
$stream.Position = 0
$data = [Windows.DataObject]::new()
$data.SetData('DeviceIndependentBitmap', $dib)
$data.SetData('PNG', $stream)
[Windows.Clipboard]::SetDataObject($data, $true)`;
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,PresentationFramework
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
${setData}`;
  return new Promise<void>((resolve, reject) => {
    const shell = join(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    const child = execFile(shell, ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64")], {windowsHide:true, timeout:15000},
      error => error ? reject(Error("Windows could not write the clipboard.")) : resolve());
    child.stdin.on("error", () => {}); // execFile reports child exit and startup failures.
    child.stdin.end(base64);
  });
}

export function clipboardRequests() {
  const pending = new Map();
  return async (key, input) => {
    if (input.op === "clipboard-text") {
      if (typeof input.text !== "string" || input.text.length > 32768) throw Error("Invalid image ID.");
      await writeClipboard("text", Buffer.from(input.text).toString("base64"));
      return {};
    }
    const {id, offset, part, total} = input;
    if (typeof id !== "string" || !Number.isSafeInteger(total) || total <= 0 || total > 90 * 1024 * 1024 ||
        typeof part !== "string" || !part.length || part.length > 49152 || !/^[A-Za-z0-9+/=]+$/.test(part))
      throw Error("Invalid image transfer or image exceeds the clipboard size limit.");
    let transfer = pending.get(key);
    if (offset === 0) {
      if (!part.startsWith("iVBORw0KGgo")) throw Error("Invalid PNG data.");
      if (transfer) clearTimeout(transfer.timer);
      transfer = {id, total, received:0, parts:[], timer:setTimeout(() => pending.delete(key), 120000)};
      pending.set(key, transfer);
    }
    if (transfer?.id !== id || transfer.total !== total || offset !== transfer.received || offset + part.length > total)
      throw Error("Image transfer interrupted. Copy the image again.");
    transfer.timer.refresh();
    transfer.received += part.length;
    transfer.parts.push(part);
    if (transfer.received === total) {
      clearTimeout(transfer.timer);
      pending.delete(key);
      await writeClipboard("png", transfer.parts.join(""));
    }
    return {};
  };
}
