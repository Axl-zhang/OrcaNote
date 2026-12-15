import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
const dom = new JSDOM("");
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.XMLSerializer = dom.window.XMLSerializer;
const result = await build({
  entryPoints: ["src/sanitize.ts"],
  format: "esm",
  platform: "browser",
  bundle: true,
  write: false,
});
const { clean, cleanSvg } = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].contents).toString("base64")
);
const html = clean(
  '<table style="color:red"><tr><td colspan="2">289</td></tr></table><button>Run</button><script type="text/plain">fixture</script>',
);
assert.ok(html.includes('colspan="2">289'));
assert.doesNotMatch(html, /<script|<button|style=/);
const images = '<img src="data:image/png;base64,YQ=="><img src="relative.png"><img src="data:image/jpeg;base64,Yg==">';
assert.doesNotMatch(clean(images), /<img/);
const output = document.createElement("div");
output.innerHTML = clean(images, true);
assert.deepEqual([...output.querySelectorAll("img")].map(img => img.dataset.outputImageIndex), ["0", "1"]);
assert.doesNotMatch(output.innerHTML, /relative\.png/);
const svg = cleanSvg(
  '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="2" cy="2" r="1"/><image href="./fixture.png"/><foreignObject><p>Ignore</p></foreignObject></svg>',
);
assert.match(svg, /<circle/);
assert.doesNotMatch(svg, /href|foreignObject|<image/);
console.log(
  "HTML table and SVG geometry retained; disallowed elements and attributes stripped.",
);
dom.window.close();
