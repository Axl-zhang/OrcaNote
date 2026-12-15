import React, { useLayoutEffect, useRef } from "react";

async function pngData(image) {
  if (image.classList.contains("js-plotly-plot"))
    return window.Plotly.toImage(image, {format:"png", width:image.clientWidth, height:image.clientHeight});
  if (!image.src || !image.complete || !image.naturalWidth) await image.decode();
  if (image.src.startsWith("data:image/png;base64,")) return image.src;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d").drawImage(image, 0, 0);
  return canvas.toDataURL("image/png");
}

async function copyImage(image, rpc) {
  const url = await pngData(image);
  const prefix = "data:image/png;base64,";
  if (!url.startsWith(prefix)) throw Error("The output could not be converted to PNG.");
  const base64 = url.slice(prefix.length).replace(/\s/g, "");
  if (!/Windows/i.test(navigator.userAgent) && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      await navigator.clipboard.write([new ClipboardItem({"image/png":new Blob([bytes], {type:"image/png"})})]);
      return;
    } catch { /* Isolated editors can deny the browser clipboard API. */ }
  }
  const id = crypto.randomUUID();
  // Stay below Orca's per-request size limit, including JSON framing.
  for (let offset = 0; offset < base64.length; offset += 49152) {
    await rpc("clipboard-image-part", {id, offset, total:base64.length, part:base64.slice(offset, offset + 49152)});
  }
}

async function fileLocation(remote, rpc) {
  if (remote) return {path:remote.path, host:remote.host, environment:remote.environment, workspace:remote.workspace};
  const location = await rpc("image-location");
  if (location.kind === "local") return {path:location.path};
  if (location.kind === "paired") {
    // Environment IDs are durable. A custom display name can also be a URL.
    const workspaceOf = c => ({host:/^[\w.:-]+$/.test(c.hostName) ? c.hostName : undefined,
      environment:c.host, workspace:c.workspace, workspacePath:c.workspacePath});
    const first = location.candidates[0];
    if (location.candidates.length === 1 && !location.requiresConfirmation)
      return {path:first.path, ...workspaceOf(first)};
    return {path:first.path, locationNote:"SSH workspace unconfirmed. Matching connected workspaces are listed.",
      candidates:location.candidates.map(workspaceOf)};
  }
  return {path:location.path || null, locationNote:location.reason};
}

export function ImageMenu({target, rpc, remote, report, close}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    menu.style.left = Math.max(0, Math.min(target.x, innerWidth - menu.offsetWidth)) + "px";
    menu.style.top = Math.max(0, Math.min(target.y, innerHeight - menu.offsetHeight)) + "px";
    menu.firstElementChild.focus({preventScroll:true});
    const outside = event => { if (!menu.contains(event.target)) close(); };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [target]);
  async function copy(idOnly) {
    close();
    try {
      if (!idOnly) {
        await copyImage(target.image, rpc);
        report("Image copied.");
        return;
      }
      const file = await fileLocation(remote, rpc).catch(() => ({path:null,
        locationNote:"Orca could not resolve the notebook path for this editor tab."}));
      const id = JSON.stringify({notebook:file, cellId:target.cellId || null, indexBase:0,
        cellIndex:target.cellIndex, outputIndex:target.outputIndex, imageIndex:target.imageIndex}, null, 2);
      try { await navigator.clipboard.writeText(id); }
      catch { await rpc("clipboard-text", {text:id}); }
      report(file.locationNote ? "Image ID copied. " + file.locationNote : "Image ID copied.");
    } catch (error) { report((idOnly ? "Copy Image ID" : "Copy Image") + " failed: " + error.message); }
  }
  return <div className="image-menu" role="menu" aria-label="Output image actions" ref={ref}
    onKeyDown={event => {
      if (event.key === "Escape") { event.stopPropagation(); close(); }
      if (["ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        const [first, second] = ref.current.children;
        (event.target === first ? second : first).focus();
      }
    }}>
    <button role="menuitem" onClick={() => copy(false)}>Copy Image</button>
    <button role="menuitem" onClick={() => copy(true)}>Copy Image ID</button>
  </div>;
}
