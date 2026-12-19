import { isIP } from "node:net";
import { compassPixelLegacyHost, isCompassPixelHost, pixelAccountActions } from "../web/pixel-compass-ingress.mjs";

const confirmationID = "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";

export function pixelCompassNativeIngress(trustedTLSProxies, browserAccountModes = [], host = compassPixelLegacyHost) {
  if (!isCompassPixelHost(host)) throw new Error("正式像素入口使用了未登记的域名");
  const ranges = [...new Set((trustedTLSProxies || "").split(",").map((value) => value.trim()))];
  for (const range of ranges) {
    const match = /^([a-fA-F0-9.:]+)\/([1-9][0-9]{0,2})$/.exec(range);
    const family = match && isIP(match[1]);
    if (!family || Number(match[2]) > (family === 4 ? 32 : 128)) {
      throw new Error("正式像素入口需要显式的受信任 TLS 代理 CIDR");
    }
  }
  const confirmations = browserAccountModes.map((mode) => {
    if (mode === "desktop") return "qr";
    if (mode === "mobile") return "open";
    throw new Error("正式像素入口的网页登录渠道无效");
  });
  return [
    ...ranges.map((range) => `set_real_ip_from ${range};`),
    "real_ip_header X-Forwarded-For;",
    "real_ip_recursive off;",
    ...publishedAccountLocation(host, `(?:${pixelAccountActions})`, "POST"),
    ...(confirmations.length ? publishedAccountLocation(host, `(?:${confirmations.join("|")})/${confirmationID}`, "GET") : []),
    "",
  ].join("\n");
}

function publishedAccountLocation(host, path, method) {
  return [
    `location ~ "^/pixel/account/${path}$" {`,
    '    if ($request_uri != $uri) { return 404; }',
    `    if ($http_host != ${host}) { return 404; }`,
    `    if ($request_method != ${method}) {`,
    `        add_header Allow ${method} always;`,
    '        add_header Cache-Control "no-store" always;',
    '        return 405;',
    '    }',
    '    if ($http_authorization != "") { return 403; }',
    '    if ($remote_addr = $realip_remote_addr) { return 403; }',
    ...(method === "GET" ? [
      '    if ($content_length !~ "^0?$") { return 400; }',
      '    if ($http_transfer_encoding != "") { return 400; }',
      "    proxy_set_header Referer $http_referer;",
    ] : []),
    "    client_max_body_size 8k;",
    "    proxy_pass_request_headers off;",
    `    proxy_set_header Host ${host};`,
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
    "}",
  ];
}
