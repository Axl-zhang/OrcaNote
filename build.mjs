import { build } from "esbuild";
import fs from "node:fs/promises";
const packages = new Set(["plotly.js-basic-dist-min"]);
async function bundle(options) {
  const result = await build({ ...options, metafile: true });
  for (const file of Object.keys(result.metafile.inputs)) {
    const match = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file);
    if (match) packages.add(match[1]);
  }
}
const out = "jupyter-notebook";
await bundle({
  entryPoints: ["src/kernel.ts"],
  outfile: out + "/kernel.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  minify: true,
  loader: { ".py": "text" },
  banner: {
    js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url);",
  },
  external: ["bufferutil", "utf-8-validate"],
});
await bundle({
  entryPoints: ["src/app.tsx"],
  outfile: out + "/editor/app.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  minify: true,
  loader: { ".ttf": "dataurl", ".woff": "dataurl", ".woff2": "dataurl" },
  define: { "process.env.NODE_ENV": '"production"' },
});
await bundle({
  entryPoints: ["src/monaco.ts"],
  outfile: out + "/editor/monaco.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  minify: true,
  loader: { ".ttf": "dataurl" },
});
await fs.copyFile(
  "node_modules/plotly.js-basic-dist-min/plotly-basic.min.js",
  out + "/editor/plotly.min.js",
);
const notices = [];
for (const name of [...packages].sort()) {
  const dir = "node_modules/" + name;
  const paths = (await fs.readdir(dir)).filter((n) =>
    /^licen[sc]e|^copying|^notice/i.test(n),
  );
  const meta = JSON.parse(await fs.readFile(dir + "/package.json", "utf8"));
  notices.push(name + " " + meta.version + " (" + meta.license + ")");
  for (const path of paths) {
    if ((await fs.stat(dir + "/" + path)).isFile())
      notices.push(await fs.readFile(dir + "/" + path, "utf8"));
  }
}
await fs.writeFile(out + "/THIRD-PARTY.txt", notices.join("\n\n"));
