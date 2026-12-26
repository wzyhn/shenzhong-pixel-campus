export const compassPixelCampusID = "shenzhou-changjiang-east-road";
export const compassPixelLegacyHost = "shenzhong.wequer.cn";
export const compassPixelPrimaryHost = "xlxw.cc";
export const pixelAccountActions = "challenges|status|exchange|verify|cancel|logout";
const account = `account/(?:(?:${pixelAccountActions})|(?:qr|open)/[0-9a-f-]{36})`;
const social = "social/" + compassPixelCampusID;
const presence = social + "/presence/(?:access|roster|join|heartbeat|visibility|invite|follow|leave)";

export function isCompassPixelHost(host) {
  return host === compassPixelLegacyHost || host === compassPixelPrimaryHost;
}

export function compassPixelShareOrigin(origin, campusSlug, local) {
  return local || campusSlug !== "shenzhong" || origin === "https://" + compassPixelPrimaryHost
    ? origin : "https://" + compassPixelLegacyHost;
}

function compassRoute({ account: login, chat, presence: room }) {
  const routes = [login && account, chat && social, room && presence].filter(Boolean);
  return routes.length ? "^/pixel/(?:" + routes.join("|") + ")$" : "";
}

export const isPixelCompassRoute = new RegExp(compassRoute({ account: true, chat: true, presence: true }));

export function compassSceneCapabilities(scene) {
  const enabled = scene?.id === compassPixelCampusID;
  return {
    account: enabled,
    chat: enabled && scene.capabilities?.chat === "public",
    presence: enabled && scene.capabilities?.presence === "public",
  };
}

export function permitsPixelCompassRoute(path, capabilities) {
  const pattern = compassRoute(capabilities);
  return Boolean(pattern && new RegExp(pattern).test(path));
}

export function pixelCompassUpstream(value, local = false) {
  if (!value) return null;
  const match = /^http:\/\/([a-z][a-z0-9-]{0,62}|127\.0\.0\.1):([1-9][0-9]{0,4})$/.exec(value);
  if (!match || Number(match[2]) > 65535 || (match[1] === "127.0.0.1") !== local) {
    throw new Error(local ? "Compass 联调上游必须是指定端口的 IPv4 回环服务" : "Compass 上游必须是指定端口的容器网络服务名");
  }
  return new URL(value);
}

export function pixelCompassNginx(upstream, capabilities) {
  const pattern = compassRoute(capabilities);
  if (!pattern) return [];
  return [
    'location ~ "' + pattern + '" {',
    '    if ($args != "") { return 400; }',
    '    if ($http_authorization != "") { return 403; }',
    "    client_max_body_size 8k;",
    "    proxy_pass_request_headers off;",
    "    proxy_set_header Host $http_host;",
    "    proxy_set_header Content-Type $content_type;",
    "    proxy_set_header Cookie $http_cookie;",
    "    proxy_set_header Origin $http_origin;",
    "    proxy_set_header Referer $http_referer;",
    "    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;",
    "    proxy_set_header Sec-Fetch-Dest $http_sec_fetch_dest;",
    "    proxy_set_header Sec-Fetch-Mode $http_sec_fetch_mode;",
    "    proxy_hide_header Access-Control-Allow-Origin;",
    "    proxy_hide_header Access-Control-Allow-Credentials;",
    "    proxy_cache off;",
    "    proxy_connect_timeout 2s;",
    "    proxy_read_timeout 12s;",
    "    resolver 127.0.0.11 valid=5s;",
    "    resolver_timeout 2s;",
    "    set $compass_pixel_upstream " + upstream.origin + ";",
    "    proxy_pass $compass_pixel_upstream;", "}",
  ];
}
