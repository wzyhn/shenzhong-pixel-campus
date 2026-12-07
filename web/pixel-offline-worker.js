/* pixelRelease is generated from the published files by pixel-release.mjs. */
const cachePrefix = "wq-pixel-public-v1:";
const cacheRelease = cachePrefix + pixelRelease.id + ":";
const lifetime = 24 * 60 * 60 * 1000;
const membership = new Map(Object.entries(pixelRelease.campuses));
const saving = new Map();
const offlineClients = new Map();
const commitPath = "/.weconq-pixel-offline-complete";
const unavailableStatuses = new Set([401, 403, 404, 410]);

function campusRoute(address) {
  const url = new URL(address);
  const match = /^\/c\/([a-z0-9-]+)(?:\/p\/[a-z0-9-]+)?\/?$/.exec(url.pathname);
  // Admission must fetch the current shell. Earlier workers reject this query key via the allowlist below.
  if (url.searchParams.has("compassEntry")) return null;
  if (url.origin !== self.location.origin || !match || !membership.has(match[1])) return null;
  const fields = [...url.searchParams];
  if (new Set(fields.map(([key]) => key)).size !== fields.length || fields.some(([key, value]) =>
    !(key === "host" && value === "mini") && !(key === "place" && /^[a-z0-9-]+$/.test(value)))) return null;
  return match[1];
}

function cacheKey(file) {
  return new URL(file, self.location.origin).href;
}

async function verified(response, expected) {
  if (response.status !== 200 || response.redirected || response.type !== "basic" ||
      /(?:^|,)\s*(?:private|no-store)\b/i.test(response.headers.get("Cache-Control") || "") ||
      (response.headers.get("Vary") || "").split(",").some((header) =>
        ["*", "cookie", "authorization"].includes(header.trim().toLowerCase()))) return false;
  const hash = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("") === expected;
}

async function committed(campus) {
  const cache = await caches.open(cacheRelease + campus);
  const marker = await cache.match(cacheKey(commitPath));
  const saved = marker && Number(await marker.text());
  const age = Date.now() - saved;
  return saved && age >= 0 && age < lifetime ? { cache, age } : null;
}

async function publishedFile(key, expected, reuseStatic) {
  const options = { credentials: "omit", redirect: "error" };
  if (reuseStatic) {
    const cached = await fetch(key, { ...options, cache: "force-cache" }).catch(() => null);
    if (cached && await verified(cached, expected)) return cached;
  }
  const fresh = await fetch(key, { ...options, cache: "no-store" });
  return await verified(fresh, expected) ? fresh : null;
}

async function saveCampus(campus, pending) {
  const existing = await committed(campus);
  if (existing?.age < lifetime / 2) return;
  const cache = existing?.cache || await caches.open(cacheRelease + campus);
  const files = membership.get(campus);
  for (const [file, expected] of Object.entries(files)) {
    if (pending.cancelled) return;
    const key = cacheKey(file);
    // Always consult the server for the entry and publication. Static bytes must match the release digest either way.
    const response = await publishedFile(key, expected, file.startsWith("/pixel/") && !file.startsWith("/pixel/scene/"));
    if (!response) return discardCampus(campus);
    if (pending.cancelled) return;
    await cache.put(key, response);
  }
  if (!pending.cancelled) await cache.put(cacheKey(commitPath), new Response(String(Date.now())));
}

async function discardCampus(campus) {
  const pending = saving.get(campus);
  if (pending) pending.cancelled = true;
  await caches.delete(cacheRelease + campus);
}

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith(cachePrefix) && !key.startsWith(cacheRelease))
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  if (event.data !== "cache-public-campus" || !event.source?.url) return;
  const campus = campusRoute(event.source.url);
  if (!campus) return;
  let pending = saving.get(campus);
  if (!pending) {
    pending = { cancelled: false };
    pending.done = saveCampus(campus, pending).catch(() => {}).finally(() => saving.delete(campus));
    saving.set(campus, pending);
  }
  event.waitUntil(pending.done);
});

function unavailable(url) {
  const href = (url.pathname + url.search).replaceAll("&", "&amp;");
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>像素校园</title><main><h1>校园暂时打不开</h1><p>联网后可以重新打开校园。</p><a href="${href}">重新打开</a></main>`, {
    status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" },
  });
}

async function fromCampus(campus, file, offlineScene = false) {
  const pack = await committed(campus);
  if (!pack) return null;
  const entry = await pack.cache.match(cacheKey(file));
  if (!entry || !offlineScene) return entry;
  const headers = new Headers(entry.headers);
  headers.set("X-Campus-Offline", "1");
  return new Response(entry.body, { headers });
}

async function cachedCampusDocument(campus) {
  const pack = await committed(campus);
  if (!pack) return null;
  const present = new Set((await pack.cache.keys()).map(({ url }) => url));
  if (Object.keys(membership.get(campus)).some((file) => !present.has(cacheKey(file)))) {
    await discardCampus(campus);
    return null;
  }
  return pack.cache.match(cacheKey(`/c/${campus}/index.html`));
}

function pinOffline(clientId, campus) {
  if (!clientId) return;
  offlineClients.set(clientId, campus);
  if (offlineClients.size > 64) offlineClients.delete(offlineClients.keys().next().value);
}

async function navigate(event, campus, url) {
  let response;
  try { response = await fetch(event.request); }
  catch {
    const cached = await cachedCampusDocument(campus);
    if (!cached) return unavailable(url);
    pinOffline(event.resultingClientId, campus);
    return cached;
  }
  if (unavailableStatuses.has(response.status)) await discardCampus(campus);
  return response;
}

async function resource(event, url) {
  const { clientId, request } = event;
  const pinned = offlineClients.get(clientId);
  const parent = clientId && await self.clients.get(clientId);
  const campus = pinned || (parent?.url && campusRoute(parent.url)) || (request.referrer && campusRoute(request.referrer));
  const scene = campus && url.pathname === `/pixel/scene/${campus}`;
  const expected = campus && membership.get(campus)?.[url.pathname];
  if (!expected) return fetch(request);
  if (pinned) return await fromCampus(campus, url.pathname, scene) || Response.error();
  let response;
  try { response = await fetch(request); }
  catch (error) {
    const cached = await fromCampus(campus, url.pathname, scene);
    if (cached) {
      if (scene) pinOffline(clientId, campus);
      return cached;
    }
    throw error;
  }
  if (scene && (unavailableStatuses.has(response.status) ||
      (response.ok && !await verified(response, expected)))) await discardCampus(campus);
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization") || request.headers.has("Range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const campus = request.mode === "navigate" && campusRoute(url);
  if (campus) event.respondWith(navigate(event, campus, url));
  else if (!url.search && (/^\/pixel\/(?:entry\.js|player\.(?:css|js)|capture\.js|scene\/[a-z0-9-]+|assets\/[a-f0-9]{64}\/(?:atlas\.png|engine\.html|avatar\.mjs))$/.test(url.pathname)) &&
           (request.mode !== "navigate" || request.destination === "iframe")) event.respondWith(resource(event, url));
});
