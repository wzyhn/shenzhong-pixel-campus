import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { pixelCompassNativeIngress } from "../scripts/pixel-compass-native-ingress.mjs";
import { contentPolicy } from "./pixel-b401.mjs";
import { exportPixelRelease } from "./pixel-release.mjs";
import { compassPixelShareOrigin, compassSceneCapabilities, isPixelCompassRoute, permitsPixelCompassRoute, pixelCompassNginx,
  pixelCompassUpstream } from "./pixel-compass-ingress.mjs";

test("Compass ingress only forwards the account and registered Shenzhou room over a private service", () => {
  for (const route of ["/pixel/account/challenges", "/pixel/account/verify", "/pixel/account/qr/90e89ba3-fe56-4ba0-b39a-96b59e252002",
    "/pixel/social/shenzhou-changjiang-east-road", "/pixel/social/shenzhou-changjiang-east-road/presence/leave"]) {
    assert.equal(isPixelCompassRoute.test(route), true, route);
  }
  for (const route of ["/api/v1/compass/pixel-account", "/pixel/social/workbench-fixture",
    "/pixel/social/shenzhou-changjiang-east-road/presence/admin", "/pixel/account/logout/extra", "/pixel/account/verify/extra"]) {
    assert.equal(isPixelCompassRoute.test(route), false, route);
  }
  assert.equal(pixelCompassUpstream("http://api-compass:8080").origin, "http://api-compass:8080");
  assert.equal(pixelCompassUpstream("http://127.0.0.1:55439", true).origin, "http://127.0.0.1:55439");
  for (const upstream of ["https://api.compass.wequer.cn", "http://api-compass:8080/", "http://user@api-compass:8080",
    "http://127.0.0.1:55439", "http://api-compass:65536"]) assert.throws(() => pixelCompassUpstream(upstream));
  const presenceOnly = compassSceneCapabilities({ id: "shenzhou-changjiang-east-road", capabilities: { presence: "public" } });
  assert.equal(permitsPixelCompassRoute("/pixel/social/shenzhou-changjiang-east-road", presenceOnly), false);
  assert.equal(permitsPixelCompassRoute("/pixel/social/shenzhou-changjiang-east-road/presence/access", presenceOnly), true);
  assert.equal(permitsPixelCompassRoute("/pixel/account/status", { chat: false, presence: false }), false);
});

test("a released walk-only Compass campus can verify an account without exposing either social surface", () => {
  const capabilities = compassSceneCapabilities({ id: "shenzhou-changjiang-east-road", capabilities: { walk: "public" } });
  assert.deepEqual(capabilities, { account: true, chat: false, presence: false });
  assert.equal(permitsPixelCompassRoute("/pixel/account/verify", capabilities), true);
  assert.equal(permitsPixelCompassRoute("/pixel/social/shenzhou-changjiang-east-road", capabilities), false);
  assert.equal(permitsPixelCompassRoute("/pixel/social/shenzhou-changjiang-east-road/presence/access", capabilities), false);
  const nginx = pixelCompassNginx(pixelCompassUpstream("http://api-compass:8080"), capabilities).join("\n");
  assert.match(nginx, /account\/.+\bverify\b/);
  assert.doesNotMatch(nginx, /social\//);
  assert.equal(permitsPixelCompassRoute("/pixel/account/verify", compassSceneCapabilities({ id: "unrelated-campus" })), false);
  assert.equal(permitsPixelCompassRoute("/pixel/account/verify", compassSceneCapabilities()), false);
});

test("formatted production native paths and TLS proxy ranges are explicitly bounded", () => {
  for (const invalid of [undefined, "", "0.0.0.0/0", "::/0", "12.34.56.78", "127.0.0.10/33", "::1/129",
    "fe80::1%eth0/128", "127.0.0.1/32;", "127.0.0.1/32,", "ingress/32"]) {
    assert.throws(() => pixelCompassNativeIngress(invalid), /受信任 TLS 代理 CIDR/);
  }
  const nginx = pixelCompassNativeIngress("192.0.2.25/32, 2001:db8::a/128,192.0.2.25/32");
  assert.deepEqual(nginx.match(/^set_real_ip_from .+;$/gm), ["set_real_ip_from 192.0.2.25/32;", "set_real_ip_from 2001:db8::a/128;"]);
  const locations = [...nginx.matchAll(/^location ~ "([^"\n]+)"/gm)].map((match) => match[1]);
  assert.deepEqual(locations, ["^/pixel/account/(?:challenges|status|exchange|verify|cancel|logout)$"]);
  assert.match(nginx, /if \(\$request_uri != \$uri\)/);
  assert.match(nginx, /if \(\$request_method != POST\)/);
  assert.match(nginx, /set \$compass_native_upstream http:\/\/weconq-compass-api:8080;/);
  assert.match(nginx, /proxy_set_header Host shenzhong\.wequer\.cn;/);
  assert.match(nginx, /proxy_pass_request_headers off;/);
  assert.match(nginx, /proxy_set_header X-Forwarded-For \$remote_addr;/);
});

test("compiled production confirmation routes open only the opted-in channel and lowercase v4 IDs", () => {
  const id = "67f7506b-3332-4dd1-a9aa-04ba9b27cf0f";
  for (const [mode, accepted, disabled] of [["desktop", "qr", "open"], ["mobile", "open", "qr"]]) {
    const nginx = pixelCompassNativeIngress("127.0.0.10/32", [mode]);
    const paths = [...nginx.matchAll(/^location ~ "([^"\n]+)"/gm)].map((match) => new RegExp(match[1]));
    assert.equal(paths.length, 2);
    const confirmation = paths[1];
    assert.ok(confirmation.test(`/pixel/account/${accepted}/${id}`));
    for (const invalid of [`${accepted}/${id.toUpperCase()}`, `${accepted}/${id.replace("4dd1", "5dd1")}`, `${disabled}/${id}`,
      `${accepted}/${id}?x=1`, `${accepted}/${id}/`]) assert.ok(!confirmation.test(`/pixel/account/${invalid}`));
    assert.match(nginx, /if \(\$request_method != GET\)/);
    assert.match(nginx, /proxy_set_header Referer \$http_referer;/);
    assert.match(nginx, /proxy_next_upstream off;/);
  }
});

test("the new campus origin keeps both confirmation routes and share links on the bound site", () => {
  const nginx = pixelCompassNativeIngress("127.0.0.10/32", ["desktop", "mobile"], "xlxw.cc");
  const locations = [...nginx.matchAll(/^location ~ "([^"\n]+)"/gm)].map(([, location]) => new RegExp(location));
  const challenge = "67f7506b-3332-4dd1-a9aa-04ba9b27cf0f";
  assert.ok(locations[1].test("/pixel/account/qr/" + challenge));
  assert.ok(locations[1].test("/pixel/account/open/" + challenge));
  assert.equal(nginx.match(/if \(\$http_host != xlxw\.cc\)/g).length, 2);
  assert.equal(nginx.match(/proxy_set_header Host xlxw\.cc;/g).length, 2);
  assert.doesNotMatch(nginx, /shenzhong\.wequer\.cn/);
  for (const host of ["", "https://xlxw.cc", "www.xlxw.cc", "xlxw.cc:443"]) {
    assert.throws(() => pixelCompassNativeIngress("127.0.0.10/32", [], host), /未登记的域名/);
  }

  assert.equal(compassPixelShareOrigin("https://xlxw.cc", "shenzhong", false), "https://xlxw.cc");
  assert.equal(compassPixelShareOrigin("https://shenzhong.wequer.cn", "shenzhong", false), "https://shenzhong.wequer.cn");
  assert.equal(compassPixelShareOrigin("https://preview.example.test", "shenzhong", false), "https://shenzhong.wequer.cn");
  assert.equal(compassPixelShareOrigin("http://127.0.0.1:3000", "shenzhong", true), "http://127.0.0.1:3000");
});

test("protected admission does not receive the public offline shell or entry module", async () => {
  const origin = "https://campus.example.test";
  const callbacks = new Map();
  const source = await readFile(new URL("./pixel-offline-worker.js", import.meta.url), "utf8");
  const fixture = { id: "test", campuses: { shenzhong: { "/pixel/entry.js": "digest" } } };
  let cacheReads = 0;
  const networkUnavailable = new Error("offline");
  runInNewContext(source, { URL, Map, Set, pixelRelease: fixture, Response,
    self: { location: { origin }, addEventListener(name, callback) { callbacks.set(name, callback); } },
    fetch: async () => { throw networkUnavailable; },
    caches: { async open() { cacheReads++; return { async match() { return null; } }; } },
  });
  function intercept(path, mode, referrer = "") {
    const request = { method: "GET", mode, url: origin + path, referrer, headers: new Headers() };
    let result;
    callbacks.get("fetch")({ request, respondWith(response) { result = response; } });
    return result;
  }
  const protectedPath = "/c/shenzhong/p/southwest-gate?host=mini&compassEntry=1";
  assert.equal(intercept(protectedPath, "navigate"), undefined);
  assert.equal(intercept("/pixel/scene/shenzhong?compassEntry=1", "cors", origin + protectedPath), undefined);
  await assert.rejects(intercept("/pixel/entry.js", "cors", origin + protectedPath), networkUnavailable);
  assert.equal(cacheReads, 0);
  assert.equal((await intercept("/c/shenzhong/p/southwest-gate?host=mini", "navigate")).status, 503);
  assert.equal(cacheReads, 1);
});

test("each independent original engine receives its own CSP and campus route", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "pixel-release-"));
  try {
    const built = path.join(root, "built"), assets = path.join(root, "assets"), destination = path.join(root, "release");
    await mkdir(built);
    for (const file of ["pixel.html", "entry.js", "player.js", "player.css", "capture.js", "capture-LICENSE.txt"]) {
      await writeFile(path.join(built, file), file === "pixel.html" ? "<!doctype html><head></head><body></body>" : file);
    }

    const gridAtlas = Buffer.from("grid fixture");
    const gridDigest = createHash("sha256").update(gridAtlas).digest("hex");
    await mkdir(path.join(assets, gridDigest), { recursive: true });
    await writeFile(path.join(assets, gridDigest, "atlas.png"), gridAtlas);
    const records = [{ version: "v1", scene: { id: "shenzhou-changjiang-east-road", schoolId: "grid-fixture",
      slug: "grid-fixture", engine: "grid", assetSet: gridDigest, features: [], capabilities: { chat: "public", presence: "public" } } }];
    const originals = [];
    for (const slug of ["original-a", "original-b"]) {
      const html = `<html><script>globalThis.fixture = '${slug}'</script></html>`;
      const assetSet = createHash("sha256").update(html).digest("hex");
      const directory = path.join(assets, assetSet);
      const policy = contentPolicy(html);
      await mkdir(directory);
      await writeFile(path.join(directory, "engine.html"), html);
      await writeFile(path.join(directory, "policy.txt"), policy);
      await writeFile(path.join(directory, "avatar.mjs"), "export {};");
      await writeFile(path.join(directory, "atlas.png"), slug);
      records.push({ version: "v1", scene: { id: slug, schoolId: slug, slug, engine: "b401", assetSet, features: [] } });
      originals.push({ policy, slug, assetSet });
    }

    const unverifiedScene = { ...records[0].scene, features: [{ id: "gate", name: "未核对校门",
      status: "active", real: { poiId: "unknown-gate", accuracy: "verified" } }] };
    await assert.rejects(exportPixelRelease({ destination, built, assets, campusIds: [unverifiedScene.id],
      store: { public: () => ({ version: "v2", scene: unverifiedScene }) } }), /归属或关联精度尚未核验/);
    const release = await exportPixelRelease({ destination, built, assets, campusIds: records.map(({ scene }) => scene.id),
      store: { public(id, options) {
        assert.deepEqual(options, { forExport: true });
        return { ...records.find(({ scene }) => scene.id === id), privateReview: "only in the store" };
      } }, compassUpstream: "http://api-compass:8080" });
    const nginx = await readFile(path.join(destination, "pixel-nginx.inc"), "utf8");
    assert.equal(Object.keys(release.campuses).length, 3);
    assert.equal(release.compassBrowserRoutes, true);
    assert.ok(nginx.includes("resolver 127.0.0.11 valid=5s;"));
    assert.ok(nginx.includes("set $compass_pixel_upstream http://api-compass:8080;"));
    assert.ok(nginx.includes("proxy_pass $compass_pixel_upstream;"));
    assert.ok(nginx.includes("proxy_set_header Host $http_host;"));
    assert.ok(nginx.includes("proxy_pass_request_headers off;"));
    for (const route of [
      "location = /pixel-campus-offline", "location ^~ /pixel/scene/",
      "location ~ ^/pixel/(?:entry", "location ~ ^/c/[a-z0-9-]+/index",
    ]) {
      const block = nginx.slice(nginx.indexOf(route)).split("}", 1)[0];
      assert.match(block, /\betag off;/, route);
      assert.match(block, /\bif_modified_since off;/, route);
    }
    const offlineSource = await readFile(path.join(destination, "web", "pixel-campus-offline.js"), "utf8");
    const { campuses } = JSON.parse(offlineSource.split("\n")[0].slice("const pixelRelease = ".length, -1));
    assert.deepEqual(Object.keys(campuses), ["grid-fixture", "original-a", "original-b"]);
    for (const [slug, files] of Object.entries(campuses)) {
      assert.ok(files[`/c/${slug}/index.html`]);
      assert.ok(files[`/pixel/scene/${slug}`]);
      assert.ok(files["/pixel/capture.js"]);
      assert.ok(Object.keys(files).every((file) => !file.startsWith("/pixel/account/") && !file.startsWith("/pixel/social/")));
      for (const [file, digest] of Object.entries(files)) assert.equal(release.files[file.slice(1)], digest);
    }
    assert.match(await readFile(path.join(destination, "web", "c", "grid-fixture", "index.html"), "utf8"), /campus-offline/);
    const projected = JSON.parse(await readFile(path.join(destination, "web", "pixel", "scene", "grid-fixture"), "utf8"));
    assert.deepEqual(Object.keys(projected), ["version", "scene"]);
    for (const { policy, slug, assetSet } of originals) {
      const entry = `location = /pixel/assets/${assetSet}/engine.html {\n`;
      const block = nginx.split(entry)[1]?.split("\n}")[0];
      assert.ok(block?.includes(`return 302 /c/${slug};`));
      assert.ok(block?.includes(`Content-Security-Policy "${policy}"`));
      assert.ok(block?.includes('Cache-Control "no-cache"'));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
