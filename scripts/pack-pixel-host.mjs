import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { verifyShenzhongAsset } from "../web/pixel-b401.mjs";
import { compassPixelCampusID, compassPixelLegacyHost } from "../web/pixel-compass-ingress.mjs";
import { projectCompassPlaceFacts, readCompassPlaceFacts } from "../web/pixel-compass-places.mjs";
import { pixelCompassNativeIngress } from "./pixel-compass-native-ingress.mjs";
import { createSceneStore } from "../web/pixel-store.mjs";

const [input, output, campus, expectedManifest, workbenchData, ...options] = process.argv.slice(2);
const flags = new Set(options);
const ingressMode = flags.delete("--compass-native-ingress");
const hostOption = options.find((option) => option.startsWith("--compass-host="));
if (hostOption) flags.delete(hostOption);
const nativeHost = hostOption ? hostOption.slice("--compass-host=".length) : compassPixelLegacyHost;
const browserAccountModes = [flags.delete("--compass-desktop-qr") ? "desktop" : null,
  flags.delete("--compass-mobile-url-link") ? "mobile" : null].filter(Boolean);
const slug = /^[a-z0-9][a-z0-9-]{0,79}$/;
const digest = /^[a-f0-9]{64}$/;
const fileName = /^(?:c\/[a-z0-9-]+\/index\.html|pixel-campus-offline\.js|pixel\/(?:entry\.js|player\.(?:css|js)|capture(?:\.js|-LICENSE\.txt)|scene\/[a-z0-9-]+|assets\/[a-f0-9]{64}\/(?:atlas\.png|engine\.html|avatar\.mjs)))$/;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

if (!input || !output || !workbenchData || !slug.test(campus || "") || !digest.test(expectedManifest || "") ||
    flags.size || new Set(options).size !== options.length || (!ingressMode && (hostOption || browserAccountModes.length))) {
  throw new Error("用法：pack-pixel-host.mjs <公开制品目录> <新镜像构建目录> <默认校区短名> <已核对的清单 SHA256> <私有工作台数据目录> [--compass-native-ingress [--compass-host=域名] [--compass-desktop-qr] [--compass-mobile-url-link]]");
}

const source = path.resolve(input);
const target = path.resolve(output);
const manifestBytes = await readFile(path.join(source, "manifest.json"));
if (sha256(manifestBytes) !== expectedManifest) throw new Error("公开制品清单与已核对指纹不符");
const manifest = JSON.parse(manifestBytes);
if (manifest.schema !== 1 || !manifest.campuses || !manifest.files || !digest.test(manifest.nginx) ||
    typeof manifest.compassBrowserRoutes !== "boolean" || !Object.hasOwn(manifest.campuses, campus) ||
    Object.entries(manifest.campuses).some(([name, version]) => !slug.test(name) || !/^v[1-9][0-9]*$/.test(version))) {
  throw new Error("公开制品清单格式或默认校区无效");
}
if (ingressMode && (campus !== "shenzhong" || Object.keys(manifest.campuses).length !== 1 || manifest.compassBrowserRoutes)) {
  throw new Error("正式像素入口只支持不含开发账号或社交代理的深中独立制品");
}
const nativeIngress = ingressMode && pixelCompassNativeIngress(process.env.PIXEL_COMPASS_TRUSTED_TLS_PROXIES, browserAccountModes, nativeHost);

const files = Object.entries(manifest.files);
if (files.some(([name, hash]) => !fileName.test(name) || !digest.test(hash))) throw new Error("公开制品包含未登记路径");
for (const name of Object.keys(manifest.campuses)) {
  if (!manifest.files["c/" + name + "/index.html"] || !manifest.files["pixel/scene/" + name]) {
    throw new Error("公开制品缺少校区页面或场景：" + name);
  }
}
for (const name of ["pixel-campus-offline.js", "pixel/entry.js", "pixel/player.js", "pixel/player.css", "pixel/capture.js", "pixel/capture-LICENSE.txt"]) {
  if (!manifest.files[name]) throw new Error("公开制品缺少运行文件：" + name);
}

async function checkedFile(file, hash) {
  const absolute = path.join(source, file);
  if (!(await lstat(absolute)).isFile()) throw new Error("公开制品必须为普通文件：" + file);
  const data = await readFile(absolute);
  if (sha256(data) !== hash) throw new Error("公开制品文件指纹不符：" + file);
  return data;
}

const include = await checkedFile("pixel-nginx.inc", manifest.nginx);
const approvedFiles = new Map();
for (const [name, hash] of files) approvedFiles.set(name, await checkedFile("web/" + name, hash));
const data = path.resolve(workbenchData);
const factsFile = process.env.PIXEL_COMPASS_PLACE_FACTS;
const placeFacts = factsFile ? readCompassPlaceFacts(JSON.parse(await readFile(path.resolve(factsFile), "utf8"))) : null;
const store = createSceneStore(path.join(data, "scenes"), { sourceReviews: path.join(data, "source-reviews.json") });
const approvedCampuses = new Set();
const approvedAssets = new Set();
for (const [name, version] of Object.entries(manifest.campuses)) {
  const publication = JSON.parse(approvedFiles.get("pixel/scene/" + name));
  if (publication.version !== version || publication.scene?.slug !== name) throw new Error("场景与公开制品清单不符：" + name);
  const reviewed = await store.public(publication.scene.id, { forExport: true, version });
  const checked = projectCompassPlaceFacts(reviewed, placeFacts);
  if (!isDeepStrictEqual(checked, publication)) throw new Error("场景与当前获准的公开版本或地点资料不符：" + name);
  if (nativeIngress && (checked.scene.id !== compassPixelCampusID ||
      checked.scene.capabilities.chat === "public" || checked.scene.capabilities.presence === "public")) {
    throw new Error("正式像素入口需要深中公开场景，且场景未开放公屏和同游");
  }
  approvedCampuses.add("c/" + name + "/index.html");
  approvedCampuses.add("pixel/scene/" + name);
  const { assetSet, engine } = checked.scene;
  if (!assetSet) continue;
  for (const file of engine === "b401" ? ["atlas.png", "engine.html", "avatar.mjs"] : ["atlas.png"]) {
    const key = `pixel/assets/${assetSet}/${file}`;
    const bytes = approvedFiles.get(key);
    if (!bytes) throw new Error("公开制品缺少校区素材：" + key);
    if (engine === "b401") verifyShenzhongAsset(file, bytes);
    else if (sha256(bytes) !== assetSet) throw new Error("校区底图与已核验指纹不符：" + key);
    approvedAssets.add(key);
  }
}
for (const name of approvedFiles.keys()) {
  if (((name.startsWith("c/") || name.startsWith("pixel/scene/")) && !approvedCampuses.has(name)) ||
      (name.startsWith("pixel/assets/") && !approvedAssets.has(name))) {
    throw new Error("公开制品包含未绑定到已获准校区的内容：" + name);
  }
}
const receipt = {
  schema: 1, artifactSha256: expectedManifest, nginxSha256: manifest.nginx, defaultCampus: campus,
  campuses: manifest.campuses, compassBrowserRoutes: manifest.compassBrowserRoutes,
  ...(nativeIngress && { compassNativeIngress: { host: nativeHost, sha256: sha256(nativeIngress),
    ...(browserAccountModes.length && { browserAccountModes }) } }),
};
const nginx = `pid /tmp/nginx.pid;
error_log /dev/stderr warn;
events {}
http {
  include /etc/nginx/mime.types;
  default_type application/octet-stream;
  access_log /dev/stdout;
  client_body_temp_path /tmp/client;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;
  server {
    listen 8080;
    absolute_redirect off;
    root /srv/pixel/web;
    location = / { return 302 /c/${campus}; }
    location = /.weconq-release.json {
      default_type application/json;
      add_header Cache-Control "no-store" always;
      alias /srv/pixel/release.json;
    }
    location / { try_files $uri =404; }
${nativeIngress ? "    include /srv/pixel/compass-native-ingress.inc;\n" : ""}    include /srv/pixel/pixel-nginx.inc;
  }
}
`;
const dockerfile = `ARG NGINX_BASE=nginx:alpine
FROM \${NGINX_BASE}
LABEL cn.wequer.pixel.artifact-sha256=${expectedManifest}
COPY web/ /srv/pixel/web/
COPY release.json pixel-nginx.inc /srv/pixel/
${nativeIngress ? "COPY compass-native-ingress.inc /srv/pixel/\n" : ""}COPY nginx.conf /etc/nginx/nginx.conf
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:8080/.weconq-release.json || exit 1
ENTRYPOINT ["nginx", "-g", "daemon off;"]
`;

await mkdir(target);
for (const [name, bytes] of approvedFiles) {
  const destination = path.join(target, "web", name);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, bytes, { flag: "wx" });
}
await Promise.all([
  writeFile(path.join(target, "release.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" }),
  writeFile(path.join(target, "nginx.conf"), nginx, { flag: "wx" }),
  writeFile(path.join(target, "pixel-nginx.inc"), include, { flag: "wx" }),
  writeFile(path.join(target, "Dockerfile"), dockerfile, { flag: "wx" }),
  ...(nativeIngress ? [writeFile(path.join(target, "compass-native-ingress.inc"), nativeIngress, { flag: "wx" })] : []),
]);
console.log(JSON.stringify(receipt));
