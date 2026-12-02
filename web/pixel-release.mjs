import path from "node:path";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { assetSet as approvedB401Assets, contentPolicy, isolateB401Pose, verifyShenzhongAsset } from "./pixel-b401.mjs";
import { compassPixelCampusID, compassSceneCapabilities, pixelCompassNginx, pixelCompassUpstream } from "./pixel-compass-ingress.mjs";
import { projectCompassPlaceFacts, verifyCompassPlaceBindings } from "./pixel-compass-places.mjs";

const shell = ["pixel.html", "entry.js", "player.js", "player.css", "capture.js", "capture-LICENSE.txt"];
const offlineShell = ["entry.js", "player.js", "player.css", "capture.js"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function exportPixelRelease({ destination, built, assets, store, campusIds, placeFacts, compassUpstream }) {
  if (!campusIds?.length) throw new Error("需要至少一个已发布校区");
  const records = await Promise.all(campusIds.map(async (id) =>
    projectCompassPlaceFacts(await store.public(id, { forExport: true }), placeFacts)));
  for (const { scene } of records) verifyCompassPlaceBindings(scene);
  const upstream = pixelCompassUpstream(compassUpstream);
  const compassRoutes = upstream
    ? pixelCompassNginx(upstream, compassSceneCapabilities(records.find(({ scene }) => scene.id === compassPixelCampusID)?.scene))
    : [];
  const snapshot = new Map();
  const pages = new Map();
  const bootstrap = (await readFile(path.join(built, "pixel.html"), "utf8"))
    .replace("</head>", '<meta name="campus-offline" content="public-release"></head>');
  for (const name of shell.filter((name) => name !== "pixel.html")) {
    snapshot.set("pixel/" + name, await readFile(path.join(built, name)));
  }
  const enginePolicies = [];
  for (const record of records) {
    const { scene, version } = record;
    if (scene.schoolId === "workbench-fixture") throw new Error("合成校区不能进入公开制品");
    if (pages.has(scene.slug)) throw new Error("重复制品短路径");
    pages.set(scene.slug, version);
    const payload = { version, scene, ...(record.placeFacts && { placeFacts: record.placeFacts }) };
    snapshot.set("pixel/scene/" + scene.slug, Buffer.from(JSON.stringify(payload)));
    const route = "c/" + scene.slug;
    snapshot.set(route + "/index.html", Buffer.from(bootstrap));

    if (!scene.assetSet) continue;
    for (const name of scene.engine === "b401" ? ["atlas.png", "engine.html", "avatar.mjs"] : ["atlas.png"]) {
      const asset = "pixel/assets/" + scene.assetSet + "/" + name;
      if (snapshot.has(asset)) continue;
      const bytes = await readFile(path.join(assets, scene.assetSet, name));
      if (scene.assetSet === approvedB401Assets) verifyShenzhongAsset(name, bytes);
      if (name === "atlas.png" && scene.engine === "grid" && sha(bytes) !== scene.assetSet) {
        throw new Error("校区底图已偏离登记指纹");
      }
      if (name === "engine.html") {
        const html = bytes.toString("utf8");
        const policy = contentPolicy(html);
        const stored = await readFile(path.join(assets, scene.assetSet, "policy.txt"), "utf8");
        if (policy !== stored) throw new Error("已编译运行时与安全策略不一致");
        const engine = scene.assetSet === approvedB401Assets ? isolateB401Pose(html) : html;
        if (scene.assetSet === approvedB401Assets) verifyShenzhongAsset(name, Buffer.from(engine));
        snapshot.set(asset, Buffer.from(engine));
        enginePolicies.push({ policy: contentPolicy(engine), asset, slug: scene.slug });
      } else snapshot.set(asset, bytes);
    }
  }
  const offlineCampuses = Object.fromEntries(records.map(({ scene }) => {
    const paths = [`c/${scene.slug}/index.html`, `pixel/scene/${scene.slug}`, ...offlineShell.map((file) => `pixel/${file}`)];
    if (scene.assetSet) paths.push(...[...snapshot.keys()].filter((file) => file.startsWith(`pixel/assets/${scene.assetSet}/`)));
    return [scene.slug, Object.fromEntries(paths.map((file) => ["/" + file, sha(snapshot.get(file))]))];
  }));
  const offlinePlan = { id: sha(JSON.stringify(offlineCampuses)).slice(0, 20), campuses: offlineCampuses };
  const worker = await readFile(new URL("./pixel-offline-worker.js", import.meta.url), "utf8");
  snapshot.set("pixel-campus-offline.js", Buffer.from(`const pixelRelease = ${JSON.stringify(offlinePlan)};\n${worker}`));
  // The same path can carry different bytes after a release switch, even with identical size and mtime.
  const mutableCache = 'etag off; if_modified_since off; add_header Cache-Control "no-cache" always;';
  const headers = [
    ...compassRoutes,
    `location = /pixel-campus-offline.js { default_type text/javascript; ${mutableCache} add_header X-Content-Type-Options nosniff always; try_files $uri =404; }`,
    `location ^~ /pixel/scene/ { default_type application/json; gzip on; gzip_types application/json; gzip_vary on; ${mutableCache} try_files $uri =404; }`,
    `location ~ ^/pixel/(?:entry[.]js|player[.](?:js|css)|capture[.]js)$ { gzip on; gzip_types application/javascript text/javascript text/css; gzip_vary on; ${mutableCache} try_files $uri =404; }`,
    "location ~ \"^/pixel/assets/[a-f0-9]{64}/avatar[.]mjs$\" { default_type text/javascript; gzip on; gzip_types text/javascript; gzip_vary on; add_header Cache-Control \"no-cache\" always; try_files $uri =404; }",
    "location ~ ^/c/[a-z0-9-]+/p/[a-z0-9-]+/?$ { rewrite ^(/c/[a-z0-9-]+)/p/[a-z0-9-]+/?$ $1/index.html last; }",
    "location ~ ^/c/[a-z0-9-]+/?$ { rewrite ^(/c/[a-z0-9-]+)/?$ $1/index.html last; }",
    "location ~ ^/c/[a-z0-9-]+/index[.]html$ {",
    "    add_header Content-Security-Policy \"default-src 'self'; script-src 'self' https://res.wx.qq.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\" always;",
    "    add_header X-Content-Type-Options nosniff always;",
    `    ${mutableCache}`,
    "    try_files $uri =404;", "}",
  ];
  for (const { policy, asset, slug } of enginePolicies) {
    headers.push("location = /" + asset + " {",
      "    if ($http_sec_fetch_dest = document) { return 302 /c/" + slug + "; }",
      "    add_header Content-Security-Policy \"" + policy + "\" always;",
      "    add_header X-Content-Type-Options nosniff always;",
      `    ${mutableCache}`,
      "    gzip on; gzip_vary on;",
      "    try_files $uri =404;", "}");
  }
  await mkdir(destination);
  for (const [name, content] of snapshot) {
    const target = path.join(destination, "web", name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { flag: "wx" });
  }
  const nginx = headers.join("\n") + "\n";
  await writeFile(path.join(destination, "pixel-nginx.inc"), nginx, { flag: "wx" });
  const manifest = { schema: 1, campuses: Object.fromEntries(pages), files: Object.fromEntries(
    [...snapshot].sort(([a], [b]) => a.localeCompare(b)).map(([name, bytes]) => [name, sha(bytes)])),
    nginx: sha(nginx), compassBrowserRoutes: compassRoutes.length > 0 };
  await writeFile(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  return manifest;
}
