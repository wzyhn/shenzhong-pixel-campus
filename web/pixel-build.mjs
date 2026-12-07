import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const cwd = import.meta.dirname;
const out = path.resolve(process.argv[2] || path.join(cwd, ".build/pixel"));
await mkdir(out, { recursive: true });
await Promise.all([
  cp(path.join(cwd, "pixel.html"), path.join(out, "pixel.html")),
  cp(path.join(cwd, "node_modules/@zumer/snapdom/LICENSE"), path.join(out, "capture-LICENSE.txt")),
]);
await build({
  absWorkingDir: cwd,
  entryPoints: { entry: "pixel-entry.mjs", player: "pixel-player.mjs", workbench: "pixel-workbench.mjs", capture: "pixel-capture.mjs" },
  external: ["/pixel/capture.js", "/pixel/player.js", "/pixel/workbench.js"],
  outdir: out,
  bundle: true, format: "esm", target: ["chrome91", "safari15.4"], minify: true,
  define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "false",
    __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" },
});
