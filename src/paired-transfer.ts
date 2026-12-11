const bytesPerPart = 36 * 1024;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function digest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export async function download(rpc, operation, transfer, fields = {}) {
  const bytes = new Uint8Array(transfer.bytes);
  for (let offset = 0; offset < bytes.length;) {
    const {part} = await rpc(operation, {...fields, offset});
    const data = atob(part);
    if (!data.length || data.length > bytesPerPart || offset + data.length > bytes.length)
      throw Error("Incomplete notebook download.");
    for (let i = 0; i < data.length; ++i) bytes[offset + i] = data.charCodeAt(i);
    offset += data.length;
    if (offset < bytes.length) await wait(140);
  }
  if (await digest(bytes) !== transfer.hash) throw Error("Notebook download checksum mismatch.");
  return new TextDecoder("utf-8", {fatal:true}).decode(bytes);
}

export async function upload(rpc, notebook, revision) {
  const bytes = new TextEncoder().encode(JSON.stringify(notebook, null, 1) + "\n");
  const hash = await digest(bytes);
  const {id} = await rpc("paired-save-begin", {bytes:bytes.length, hash, revision});
  for (let offset = 0; offset < bytes.length; offset += bytesPerPart) {
    const part = btoa(String.fromCharCode(...bytes.subarray(offset, offset + bytesPerPart)));
    const ack = await rpc("paired-save-part", {id, offset, part});
    if (offset + bytesPerPart < bytes.length) await wait(140);
    if (ack.next !== Math.min(offset + bytesPerPart, bytes.length)) throw Error("Incomplete notebook upload.");
  }
  let result = await rpc("paired-save-end", {id});
  while (!result.sha) {
    await wait(500);
    result = await rpc("paired-save-status", {id});
  }
  if (result.sha !== hash) throw Error("Remote file checksum mismatch.");
  return hash;
}
