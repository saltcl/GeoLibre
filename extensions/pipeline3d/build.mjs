import { mkdir, copyFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import manifest from "./plugin.json" with { type: "json" };

const { id, entry } = manifest;
const root = dirname(fileURLToPath(import.meta.url));
const output = process.argv.includes("--install")
  ? resolve(root, "../../apps/geolibre-desktop/public/plugins", id)
  : resolve(root, "dist", id);

await mkdir(output, { recursive: true });
await build({
  entryPoints: [resolve(root, "index.ts")],
  outfile: resolve(output, entry),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  loader: { ".glb": "binary" },
});
await copyFile(resolve(root, "plugin.json"), resolve(output, "plugin.json"));
console.log(output);
