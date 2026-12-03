const endpoint = "/pixel/account/";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const browserChallenge = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const approval = /^[a-f0-9]{32}$/;
const phases = new Set(["pending", "approved", "denied", "cancelled", "expired", "issued"]);
const browserModes = new Set(["desktop", "mobile"]);
const modes = new Set([...browserModes, "mini"]);
const campusId = /^[a-z0-9][a-z0-9-]{0,79}$/;
const terminalExchangeCodes = { 401: 10002, 404: 10004, 409: 10005 };

export function isNativePixelLaunchReference(value) {
  return typeof value === "string" && approval.test(value);
}

export function hasPixelAccountHandoff(path) {
  return path === endpoint + "challenges";
}

export async function readPublishedBrowserModes({ origin, slug, version, signal, fetchImpl = fetch }) {
  const site = new URL(origin);
  if (site.protocol !== "https:") return [];
  const response = await fetchImpl("/.weconq-release.json", { credentials: "omit", cache: "no-store", redirect: "error", signal });
  if (!response.ok) return [];
  const receipt = await response.json();
  const ingress = receipt?.compassNativeIngress;
  const enabled = ingress?.browserAccountModes;
  if (receipt?.schema !== 1 || receipt.defaultCampus !== slug || receipt.campuses?.[slug] !== version ||
      ingress?.host !== site.host || !Array.isArray(enabled) || enabled.some((mode) => !browserModes.has(mode))) return [];
  return [...new Set(enabled)];
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function validCampus(value) {
  return typeof value === "string" && campusId.test(value);
}

function validPrincipal(value) {
  return uuid.test(value || "") && value !== "00000000-0000-0000-0000-000000000000";
}

export function pixelAccountPrincipal(viewer) {
  const principal = viewer?.principal_id || viewer?.id;
  return validPrincipal(principal) ? principal : "";
}

export function pixelSocialViewerGrant(viewer) {
  const principal = pixelAccountPrincipal(viewer);
  return principal && browserChallenge.test(viewer?.challenge_id || "") ? { principal, challenge: viewer.challenge_id } : null;
}

export function samePixelSocialGrant(first, second) {
  return Boolean(first?.principal && first?.challenge &&
    first.principal === second?.principal && first.challenge === second?.challenge);
}

async function postPixelAccount(fetchImpl, action, body, signal) {
  if (signal?.aborted) throw new Error("这次登录已关闭");
  const operation = new AbortController();
  const abort = () => operation.abort();
  const timer = setTimeout(abort, 8500);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetchImpl(endpoint + action, { method: "POST", credentials: "same-origin", cache: "no-store",
      redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: operation.signal });
    const data = await response.json().catch(() => null);
    if (signal?.aborted) throw new Error("这次登录已关闭");
    if (response.status === 429) throw new Error("操作较频繁，请稍后再试");
    if (!response.ok || !data) throw Object.assign(new Error("结果暂时无法确认，可以稍后再试"), {
      status: response.status, code: data?.code,
    });
    return data;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}

export async function lookupPixelBrowserAccount({ campus, enabledModes, signal, fetchImpl = fetch }) {
  if (!validCampus(campus)) throw new Error("当前校区无法核对");
  let result;
  try { result = await postPixelAccount(fetchImpl, "verify", { campus_id: campus }, signal); }
  catch (error) {
    if (error.status === 401 && error.code === 10002) return null;
    throw error;
  }
  if (result.campus_id !== campus || !validPrincipal(result.principal_id) || !browserChallenge.test(result.challenge_id || "") ||
      !browserModes.has(result.mode) || Object.hasOwn(result, "token")) throw new Error("当前网页账号无法核对");
  return enabledModes.includes(result.mode) ? { principal: result.principal_id, challenge: result.challenge_id, mode: result.mode } : null;
}

export async function logoutPixelAccount({ campus, principal, challenge, operationId, fetchImpl = fetch }) {
  if (!validCampus(campus) || !validPrincipal(principal) || !uuid.test(operationId || "") ||
      (challenge !== undefined && !browserChallenge.test(challenge))) throw new Error("当前网页账号无法核对");
  const result = await postPixelAccount(fetchImpl, "logout", { campus_id: campus, operation_id: operationId,
    expected_principal_id: principal, ...(challenge && { expected_challenge_id: challenge }) });
  if (result.revoked !== true) throw new Error("退出结果暂时无法确认");
}

export function pixelAccountConfirmation(id, mode, approvalId, nativeReference = "") {
  if (!uuid.test(id || "") || (nativeReference && (mode !== "mini" || !isNativePixelLaunchReference(nativeReference)))) return null;
  if (browserModes.has(mode) && !browserChallenge.test(id)) return null;
  if (mode === "desktop") return { qr: endpoint + "qr/" + id };
  if (mode === "mobile") return { href: endpoint + "open/" + id };
  if (mode === "mini" && approval.test(approvalId || "")) {
    const launch = nativeReference ? "&compassLaunch=" + nativeReference : "";
    return { page: "/subpackages/pixel-web/pages/confirm/index?approval=" + approvalId + launch };
  }
  return null;
}

export function createPixelAccountHandoff({ origin, campus, mode, nativeReference = "", fetchImpl = fetch, now = Date.now }) {
  if (!validCampus(campus) || !modes.has(mode) || (nativeReference &&
      (mode !== "mini" || !isNativePixelLaunchReference(nativeReference)))) throw new Error("账号接续场景无效");
  const lifetime = new AbortController();
  let attempt, verifier, exchangeBody, startBody, starting, exchanging, exchangeReceipt;

  const post = (action, body) => postPixelAccount(fetchImpl, action, body, lifetime.signal);

  async function startAttempt() {
    if (!startBody) {
      verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const code = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      if (lifetime.signal.aborted) throw new Error("这次登录已关闭");
      startBody = { operation_id: crypto.randomUUID(), campus_id: campus, mode,
        code_challenge_method: "S256", code_challenge: base64url(new Uint8Array(code)) };
    }
    const response = await post("challenges", startBody);
    if (lifetime.signal.aborted) throw new Error("这次登录已关闭");
    return attempt = accept(response);
  }

  function accept(data, previous) {
    const expiry = Date.parse(data.expires_at);
    const proof = data.approved_principal;
    const confirmation = pixelAccountConfirmation(data.challenge_id, mode, data.approval_id || previous?.approvalId, nativeReference);
    if (!(mode === "mini" ? uuid : browserChallenge).test(data.challenge_id || "") || data.campus_id !== campus || data.browser_origin !== origin ||
      data.mode !== mode || !phases.has(data.state) || !Number.isFinite(expiry) || expiry > now() + 10 * 60 * 1000 ||
      (previous && (data.challenge_id !== previous.id || expiry !== previous.expiry)) ||
      Object.hasOwn(data, "token") || (data.state === "pending" && !confirmation) ||
      (previous?.approvalId && data.approval_id && previous.approvalId !== data.approval_id) ||
      (["approved", "issued"].includes(data.state) && !validPrincipal(proof?.principal_id))) {
      throw new Error("这次申请与当前校园或浏览器不匹配");
    }
    const state = now() >= expiry ? "expired" : data.state;
    return { id: data.challenge_id, mode, state, expiry, confirmation, approvalId: data.approval_id || previous?.approvalId,
      approvedId: proof?.principal_id || "", approvedName: typeof proof?.nickname === "string" ? Array.from(proof.nickname).slice(0, 24).join("") : "" };
  }

  function requireMatchingReceipt(receipt) {
    if (receipt.challenge_id !== attempt.id || receipt.operation_id !== exchangeBody.operation_id ||
        receipt.principal_id !== attempt.approvedId || receipt.campus_id !== campus || receipt.browser_origin !== origin ||
        Object.hasOwn(receipt, "token")) throw new Error("登录回执无法与这次申请对应");
    return receipt;
  }

  function exchangeEnded() {
    attempt = { ...attempt, state: "cancelled", approvedId: "", approvedName: "" };
    return Object.assign(new Error("这次登录已结束，请重新发起"), { restartRequired: true });
  }

  async function exchangeAttempt() {
    if (lifetime.signal.aborted) throw new Error("这次登录已关闭");
    if (!attempt || !["approved", "issued"].includes(attempt.state)) throw new Error("请先在小程序确认账号");
    if (attempt.state === "issued") {
      if (!exchangeReceipt) throw exchangeEnded();
      return attempt.approvedId;
    }
    if (!exchangeBody && now() >= attempt.expiry) {
      attempt = { ...attempt, state: "expired" };
      throw Object.assign(new Error("申请已过期，请重新发起"), { restartRequired: true });
    }
    exchangeBody ||= { operation_id: crypto.randomUUID(), challenge_id: attempt.id,
      code_verifier: verifier, expected_principal_id: attempt.approvedId };

    if (!exchangeReceipt) {
      let receipt;
      try { receipt = await post("exchange", exchangeBody); }
      catch (error) {
        if ((error.code && terminalExchangeCodes[error.status] === error.code) ||
            (nativeReference && error.status === 403 && error.code === 10003)) throw exchangeEnded();
        throw error;
      }
      exchangeReceipt = requireMatchingReceipt(receipt);
    }
    const { challenge_id, code_verifier, operation_id } = exchangeBody;
    let receipt;
    try { receipt = await post("verify", { challenge_id, code_verifier, operation_id }); }
    catch (error) {
      if (error.status === 401 && error.code === 10002) {
        // A manual retry reuses the original exchange and its approved principal.
        exchangeReceipt = undefined;
        throw new Error("网页会话暂未接续，可以重试");
      }
      if ((error.status === 404 && error.code === 10004) || (error.status === 403 && error.code === 10003)) throw exchangeEnded();
      throw error;
    }
    requireMatchingReceipt(receipt);
    attempt = { ...attempt, state: "issued" };
    return exchangeReceipt.principal_id;
  }

  return {
    async start() {
      if (lifetime.signal.aborted) throw new Error("这次登录已关闭");
      if (attempt) return attempt;
      return starting ||= startAttempt().finally(() => { starting = null; });
    },
    async status() {
      if (!attempt) return null;
      if (attempt.state === "issued" || (attempt.state === "approved" && exchangeBody)) return attempt;
      if (now() >= attempt.expiry) return attempt = { ...attempt, state: "expired" };
      if (attempt.state !== "pending") return attempt;
      const original = attempt;
      const data = await post("status", { challenge_id: original.id, code_verifier: verifier });
      if (attempt === original) attempt = accept(data, original);
      return attempt;
    },
    exchange() {
      return exchanging ||= exchangeAttempt().finally(() => { exchanging = undefined; });
    },
    close(cancel = true) {
      if (cancel && attempt && ["pending", "approved", "issued"].includes(attempt.state)) {
        void fetchImpl(endpoint + "cancel", { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json" }, keepalive: true,
          body: JSON.stringify({ operation_id: crypto.randomUUID(), challenge_id: attempt.id, code_verifier: verifier }) }).catch(() => {});
      }
      lifetime.abort();
      verifier = "";
      startBody = exchangeBody = exchangeReceipt = attempt = null;
    },
  };
}
