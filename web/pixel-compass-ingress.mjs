import { isIP } from "node:net";

export const compassPixelCampusID = "shenzhou-changjiang-east-road";
export const compassNativeIngressHost = "shenzhong.wequer.cn";
const accountActions = "challenges|status|exchange|verify|cancel|logout";
const account = `account/(?:(?:${accountActions})|(?:qr|open)/[0-9a-f-]{36})`;
const social = "social/" + compassPixelCampusID;
const presence = social + "/presence/(?:access|roster|join|heartbeat|visibility|invite|follow|leave)";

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

export function pixelCompassNativeIngress(trustedTLSProxies) {
  const ranges = [...new Set((trustedTLSProxies || "").split(",").map((value) => value.trim()))];
  for (const range of ranges) {
    const match = /^([a-fA-F0-9.:]+)\/([1-9][0-9]{0,2})$/.exec(range);
    const family = match && isIP(match[1]);
    if (!family || Number(match[2]) > (family === 4 ? 32 : 128)) {
      throw new Error("正式像素入口需要显式的受信任 TLS 代理 CIDR");
    }
  }
  return [
    ...ranges.map((range) => `set_real_ip_from ${range};`),
    "real_ip_header X-Forwarded-For;",
    "real_ip_recursive off;",
    `location ~ "^/pixel/account/(?:${accountActions})$" {`,
    '    if ($request_uri != $uri) { return 404; }',
    `    if ($http_host != ${compassNativeIngressHost}) { return 404; }`,
    '    if ($request_method != POST) {',
    '        add_header Allow POST always;',
    '        add_header Cache-Control "no-store" always;',
    '        return 405;',
    '    }',
    '    if ($http_authorization != "") { return 403; }',
    '    if ($remote_addr = $realip_remote_addr) { return 403; }',
    "    client_max_body_size 8k;",
    "    proxy_pass_request_headers off;",
    `    proxy_set_header Host ${compassNativeIngressHost};`,
    "    proxy_set_header Content-Type $content_type;",
    "    proxy_set_header Cookie $http_cookie;",
    "    proxy_set_header Origin $http_origin;",
    "    proxy_set_header Sec-Fetch-Site $http_sec_fetch_site;",
    "    proxy_set_header X-Forwarded-For $remote_addr;",
    "    proxy_set_header X-Real-IP $remote_addr;",
    "    proxy_set_header X-Forwarded-Proto https;",
    "    proxy_hide_header Cache-Control;",
    "    proxy_hide_header Access-Control-Allow-Origin;",
    "    proxy_hide_header Access-Control-Allow-Credentials;",
    "    proxy_ignore_headers X-Accel-Redirect;",
    '    add_header Cache-Control "no-store" always;',
    "    proxy_cache off;",
    "    proxy_redirect off;",
    "    proxy_next_upstream off;",
    "    proxy_connect_timeout 2s;",
    "    proxy_read_timeout 12s;",
    "    resolver 127.0.0.11 valid=5s;",
    "    resolver_timeout 2s;",
    "    set $compass_native_upstream http://weconq-compass-api:8080;",
    "    proxy_pass $compass_native_upstream$uri;",
    "}", "",
  ].join("\n");
}
