import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { createReadStream } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assetSet as shenzhongAssets, contentPolicy, importDeepCampus, verifyAuthoredScene, verifyShenzhongAsset } from "../web/pixel-b401.mjs";
import { createSceneStore } from "../web/pixel-store.mjs";
import { fixtureScene } from "../web/pixel-fixture.mjs";
import { sceneError, sceneKey } from "../web/pixel-model.mjs";
import { exportPixelRelease } from "../web/pixel-release.mjs";
import { projectCompassPlaceFacts, readCompassPlaceFacts } from "../web/pixel-compass-places.mjs";
import {
  compassPixelCampusID, compassSceneCapabilities, isPixelCompassRoute, permitsPixelCompassRoute, pixelCompassUpstream,
} from "../web/pixel-compass-ingress.mjs";
import { importGridArt, verifyGridArt } from "../web/pixel-grid-art.mjs";
import { createPixelPreviewRooms, newPixelPreviewCredentials, parsePixelPreviewCredentials } from "./pixel-social-preview.mjs";

const [command, dataPath, arg, original] = process.argv.slice(2);
if (!command || !dataPath) throw new Error("Usage: pixel-campus.mjs init-example <data> | init <data> <approved-export> <approved-html> | init-social-preview <data> | serve <data> <port> | import-art <data> <png> <credit> | source-fingerprint <data> <campus-id> [version] | export <data> <out> <campus-ids>");
const data = path.resolve(dataPath);
const assets = path.join(data, "assets");
const store = createSceneStore(path.join(data, "scenes"), { sourceReviews: path.join(data, "source-reviews.json"), async verify(scene) {
  if (scene.engine === "grid") await verifyGridArt(assets, scene);
  else {
    for (const name of ["atlas.png", "engine.html", "avatar.mjs"]) {
      verifyShenzhongAsset(name, await readFile(path.join(assets, scene.assetSet, name)));
    }
  }
  verifyAuthoredScene(scene, assets);
} });
const built = process.env.PIXEL_PLAYER_BUILD_DIR
  ? path.resolve(process.env.PIXEL_PLAYER_BUILD_DIR)
  : path.resolve(import.meta.dirname, "../web/.build/pixel");
const creator = path.resolve(import.meta.dirname, "../web/pixel-start");
const factsFile = process.env.PIXEL_COMPASS_PLACE_FACTS;
const placeFacts = factsFile && ["serve", "export"].includes(command)
  ? readCompassPlaceFacts(JSON.parse(await readFile(path.resolve(factsFile), "utf8"))) : null;

if (command === "init-social-preview") {
  await mkdir(data, { recursive: true });
  const file = path.join(data, "social-preview.json");
  await writeFile(file, JSON.stringify(newPixelPreviewCredentials(), null, 2), { flag: "wx", mode: 0o600 });
  console.log("本机联调凭据在 " + file);
} else if (command === "init" || command === "init-example") {
  const examples = [fixtureScene];
  if (command === "init") {
    if (!arg || !original) throw new Error("需要授权导出和原运行时路径");
    examples.unshift(await importDeepCampus(path.resolve(arg), path.resolve(original), assets));
  }
  for (const scene of examples) {
    const exists = await store.get(scene.id).catch((error) => { if (error.status !== 404) throw error; return null; });
    const interruptedExample = command === "init-example" && exists?.revision === 1 && !exists.published &&
      isDeepStrictEqual(exists.draft, fixtureScene);
    if (exists && !interruptedExample) continue;
    const draft = exists || await store.create(scene);
    const published = await store.publish(scene.id, draft.revision);
    process.stdout.write(scene.id + " " + published.published + " " + scene.features.length + "\n");
  }
} else if (command === "import-art") {
  if (!arg || !original) throw new Error("需要 PNG 路径和底图署名");
  console.log(JSON.stringify(await importGridArt(assets, path.resolve(arg), original)));
} else if (command === "source-fingerprint") {
  const entry = await store.get(arg);
  const scene = original ? entry.history.find(({ version }) => version === original)?.scene : entry.draft;
  if (!scene) throw new Error("找不到该校区版本");
  console.log(JSON.stringify({ ...await store.sourceReview(scene), revision: original || entry.revision }));
} else if (command === "export") {
  const ids = (original || "").split(",").filter(Boolean);
  if (!arg || !ids.length || ids.some((id) => !sceneKey(id))) throw new Error("需要新制品目录和已发布校区 ID");
  if (new Set(ids).size !== ids.length) throw new Error("校区 ID 重复");
  const manifest = await exportPixelRelease({ destination: path.resolve(arg), built, assets, store, campusIds: ids, placeFacts,
    compassUpstream: process.env.PIXEL_COMPASS_PRIVATE_UPSTREAM });
  console.log(JSON.stringify({ campuses: manifest.campuses, files: Object.keys(manifest.files).length,
    compassBrowserRoutes: manifest.compassBrowserRoutes }));
} else if (command === "serve") {
  const port = Number(arg);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("无效的本机端口");
  await mkdir(data, { recursive: true });
  await stat(path.join(built, "pixel.html"));
  const token = process.env.PIXEL_WORKBENCH_TOKEN || randomBytes(32).toString("hex");
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("本机工作台凭据必须为 32 字节的十六进制随机值");
  const origin = "http://127.0.0.1:" + port;
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".txt": "text/plain; charset=utf-8" };
  const privateToken = Buffer.from("Bearer " + token);
  const preview = process.env.PIXEL_SOCIAL_PREVIEW === "1" ? createPixelPreviewRooms({
    identities: parsePixelPreviewCredentials(JSON.parse(await readFile(path.join(data, "social-preview.json"), "utf8"))),
  }) : null;
  const upstream = pixelCompassUpstream(process.env.PIXEL_COMPASS_LOOPBACK, true);
  if (preview && upstream) throw new Error("Compass 联调与合成房需要独立工作台");
  const standardCsp = "default-src 'self'; script-src 'self' https://res.wx.qq.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  function authorized(req) {
    const header = Buffer.from(req.headers.authorization || "");
    return header.length === privateToken.length && timingSafeEqual(header, privateToken);
  }

  const draftCookieName = `pixel_workbench_preview_${port}`;
  const draftPreviewLifetime = 30 * 60;
  const draftPreviewKey = randomBytes(32);
  function previewDigest(record, expires) {
    return createHmac("sha256", draftPreviewKey)
      .update(JSON.stringify([origin, record.draft.id, record.revision, record.draft.assetSet, expires])).digest("hex");
  }

  function startDraftPreview(res, record) {
    const expires = Date.now() + draftPreviewLifetime * 1000;
    res.setHeader("Set-Cookie", `${draftCookieName}=${expires}.${previewDigest(record, expires)}; ` +
      `Path=/pixel/draft-assets/${record.draft.id}/; Max-Age=${draftPreviewLifetime}; HttpOnly; SameSite=Strict`);
  }

  function mayReadDraftAsset(req, record) {
    const cookies = (req.headers.cookie || "").split(";").map((item) => item.trim())
      .filter((item) => item.startsWith(draftCookieName + "="));
    if (cookies.length !== 1) return false;
    const match = /^(\d+)\.([a-f0-9]{64})$/.exec(cookies[0].slice(draftCookieName.length + 1));
    if (!match) return false;
    const expires = Number(match[1]);
    if (!Number.isSafeInteger(expires) || expires <= Date.now()) return false;
    return timingSafeEqual(Buffer.from(match[2]), Buffer.from(previewDigest(record, expires)));
  }

  async function adminRecord(record) {
    const report = (scene) => store.sourceReview(scene).catch(() => ({ status: "unavailable" }));
    const live = record.history.find(({ version }) => version === record.published);
    const sourceReview = await report(record.draft);
    const liveReview = live ? await report(live.scene) : null;
    return { ...record, sourceReview, publishedAvailable: ["approved", "local"].includes(liveReview?.status) };
  }

  function json(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
  }

  async function body(req) {
    if (req.headers.origin !== origin || !/^application\/json(?:;|$)/.test(req.headers["content-type"] || "")) {
      throw Object.assign(new Error("请求来源或内容格式无效"), { status: 403 });
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) throw Object.assign(new Error("请求过大"), { status: 413 });
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks)); }
    catch { throw Object.assign(new Error("无效的 JSON"), { status: 400 }); }
  }

  async function staticFile(req, res, file, csp = standardCsp) {
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return json(res, 404, { message: "资源不存在" });
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
      "Content-Length": info.size, "Content-Security-Policy": csp, "Cache-Control": "no-cache" });
    if (req.method === "HEAD") return res.end();
    const stream = createReadStream(file);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  }

  async function sceneAsset(req, res, folder, name, slug, privateAccess = false) {
    if (folder !== shenzhongAssets && name !== "atlas.png") return json(res, 404, { message: "资源不存在" });
    if (name === "engine.html" && !["iframe", undefined].includes(req.headers["sec-fetch-dest"])) {
      res.writeHead(302, { Location: "/c/" + slug });
      return res.end();
    }
    const bytes = await readFile(path.join(assets, folder, name));
    if (folder === shenzhongAssets) verifyShenzhongAsset(name, bytes);
    else if (createHash("sha256").update(bytes).digest("hex") !== folder) throw sceneError("校区底图已偏离登记指纹");
    const csp = name === "engine.html" ? contentPolicy(bytes.toString("utf8")) : standardCsp;
    res.writeHead(200, { "Content-Type": MIME[path.extname(name)], "Content-Length": bytes.length,
      "Content-Security-Policy": csp, "Cache-Control": privateAccess ? "private, no-store" : "no-cache",
      ...(privateAccess && { "Cross-Origin-Resource-Policy": "same-origin" }) });
    return res.end(req.method === "HEAD" ? undefined : bytes);
  }

  function proxyCompass(req, res, route) {
    if (req.url !== route) return json(res, 400, { message: "Compass 地址无效" });
    if (req.headersDistinct.authorization) return json(res, 403, { message: "账号只使用同源会话" });
    const headers = {};
    for (const name of ["host", "content-type", "content-length", "cookie", "origin", "referer",
      "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest"]) {
      const values = req.headersDistinct[name];
      if (values?.length > 1) return json(res, 400, { message: "Compass 请求头无效" });
      if (values?.length) headers[name] = values[0];
    }
    if (Number(headers["content-length"]) > 8192) return json(res, 413, { message: "Compass 请求过大" });
    const conn = httpRequest(new URL(route, upstream), { method: req.method, headers }, (incoming) => {
      for (const key of ["content-type", "content-length", "content-security-policy", "location",
        "set-cookie", "retry-after", "cross-origin-resource-policy", "x-emergency-flag"]) {
        if (incoming.headers[key] !== undefined) res.setHeader(key, incoming.headers[key]);
      }
      res.writeHead(incoming.statusCode || 503, { "Cache-Control": "private, no-store" });
      incoming.on("error", () => res.destroy());
      incoming.pipe(res);
    });
    conn.setTimeout(12000, () => conn.destroy());
    conn.on("error", () => {
      if (res.headersSent) res.destroy();
      else json(res, 503, { message: "Compass 联调服务暂不可用" });
    });
    res.on("close", () => { if (!res.writableEnded) conn.destroy(); });
    req.pipe(conn);
  }

  createServer({ requestTimeout: 15_000, headersTimeout: 8_000 }, async (req, res) => {
    try {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (req.headers.host !== new URL(origin).host) return json(res, 421, { message: "本机地址无效" });
      const url = new URL(req.url, origin);
      const route = url.pathname;
      const method = req.method;
      if (upstream && isPixelCompassRoute.test(route)) {
        const { scene } = await store.public(compassPixelCampusID);
        if (permitsPixelCompassRoute(route, compassSceneCapabilities(scene))) return proxyCompass(req, res, route);
        return json(res, 404, { message: "校区互动尚未开放" });
      }
      const social = /^\/pixel\/social\/([a-z0-9-]+)$/.exec(route);
      if (social) {
        if (!preview) return json(res, 404, { message: "校区公屏尚未开放" });
        const { scene } = await store.public(social[1]);
        const result = preview.request(scene, method, req.headers, method === "POST" ? await body(req) : null);
        if (result.cookie) res.setHeader("Set-Cookie", result.cookie);
        return json(res, 200, result.body);
      }
      const adminArt = /^\/pixel-workbench\/assets\/([a-f0-9]{64})\/atlas\.png$/.exec(route);
      if (adminArt && (method === "GET" || method === "HEAD")) {
        if (!authorized(req)) return json(res, 401, { message: "需要本机工作台凭据" });
        return await sceneAsset(req, res, adminArt[1], "atlas.png", "", true);
      }
      const admin = /^\/pixel-workbench\/api(?:\/([A-Za-z0-9-]+))?(?:\/(publish|rollback))?$/.exec(route);
      if (admin) {
        if (!authorized(req)) return json(res, 401, { message: "需要本机工作台凭据" });
        const [, id, action] = admin;
        if (method === "GET" && !action) {
          if (id) {
            const record = await adminRecord(await store.get(id));
            if (url.searchParams.get("preview") === "1" && record.draft.assetSet) startDraftPreview(res, record);
            return json(res, 200, record);
          }
          const list = await store.list();
          return json(res, 200, list.map(({ draft, revision, published }) => ({
            id: draft.id, label: draft.schoolName + " · " + draft.name, revision, published,
          })));
        }
        if (method === "POST" && !id) return json(res, 201, await adminRecord(await store.create(await body(req))));
        if (id && method === "PUT" && !action) {
          const { revision, scene } = await body(req);
          return json(res, 200, await adminRecord(await store.save(id, revision, scene)));
        }
        if (id && method === "POST" && action) {
          const { revision, version } = await body(req);
          return json(res, 200, await adminRecord(await (action === "publish"
            ? store.publish(id, revision) : store.rollback(id, revision, version))));
        }
        return json(res, 405, { message: "不支持该操作" });
      }
      if (method !== "GET" && method !== "HEAD") return json(res, 405, { message: "不支持该操作" });
      const manifest = /^\/pixel\/scene\/([a-z0-9-]+)$/.exec(route);
      if (manifest) return json(res, 200, projectCompassPlaceFacts(await store.publicBySlug(manifest[1]), placeFacts));
      const draftFile = /^\/pixel\/draft-assets\/([A-Za-z0-9-]+)\/([a-f0-9]{64})\/(atlas\.png|engine\.html|avatar\.mjs)$/.exec(route);
      if (draftFile) {
        const [, id, folder, name] = draftFile;
        const record = await store.get(id);
        if (record.draft.assetSet !== folder || (name !== "atlas.png" && record.draft.engine !== "b401") ||
            !mayReadDraftAsset(req, record)) {
          return json(res, 404, { message: "预览已失效，请从工作台重新打开草稿" });
        }
        return await sceneAsset(req, res, folder, name, record.draft.slug, true);
      }
      const file = /^\/pixel\/assets\/([a-f0-9]{64})\/(atlas\.png|engine\.html|avatar\.mjs)$/.exec(route);
      if (file) {
        const [, folder, name] = file;
        const scene = await store.publishedAsset(folder);
        if (name !== "atlas.png" && scene.engine !== "b401") return json(res, 404, { message: "资源不存在" });
        return await sceneAsset(req, res, folder, name, scene.slug);
      }
      if (route === "/create" || route === "/create/") {
        return staticFile(req, res, path.join(creator, "index.html"));
      }
      if (["/create/start.css", "/create/start.mjs", "/create/example.png"].includes(route)) {
        return staticFile(req, res, path.join(creator, path.basename(route)));
      }
      if (route === "/" || route === "/pixel-workbench" || /^\/c\/[a-z0-9-]+(?:\/p\/[a-z0-9-]+)?\/?$/.test(route)) {
        return staticFile(req, res, path.join(built, "pixel.html"));
      }
      if (/^\/pixel\/(?:player|workbench)\.(?:js|css)$/.test(route) ||
          ["/pixel/entry.js", "/pixel/capture.js", "/pixel/capture-LICENSE.txt"].includes(route)) {
        return staticFile(req, res, path.join(built, path.basename(route)));
      }
      return json(res, 404, { message: "页面不存在" });
    } catch (error) {
      if (res.headersSent) return res.end();
      const status = error.status || (error.code === "ENOENT" ? 404 : 500);
      if (status === 500) console.error(error);
      json(res, status, { message: status === 500 ? "工作台暂时不可用" : error.message });
    }
  }).listen(port, "127.0.0.1", () => {
    console.log("Creator guide " + origin + "/create");
    console.log("Pixel campus " + origin + "/c/shenzhong");
    console.log("Local workbench " + origin + "/pixel-workbench");
    if (!process.env.PIXEL_WORKBENCH_TOKEN) console.log("Workbench token " + token);
  });
} else {
  throw new Error("未知操作：" + command);
}
