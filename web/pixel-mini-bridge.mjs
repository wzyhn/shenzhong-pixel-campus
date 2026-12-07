import { isNativePixelLaunchReference } from "./pixel-account.mjs";

export function miniSDK() {
  if (new URLSearchParams(location.search).get("host") !== "mini" || window.wx?.miniProgram) return;
  const existing = document.querySelector("#campus-wx-sdk");
  if (existing) return existing;
  const script = document.createElement("script");
  script.id = "campus-wx-sdk";
  script.src = "https://res.wx.qq.com/open/js/jweixin-1.6.0.js";
  script.async = true;
  script.addEventListener("error", () => script.remove(), { once: true });
  document.head.append(script);
  return script;
}

export function miniProgramBridge(method, signal) {
  const failure = () => new Error("暂时无法连接小程序，可以重试");
  if (signal?.aborted) return Promise.reject(failure());
  const api = window.wx?.miniProgram;
  if (typeof api?.[method] === "function") return Promise.resolve(api);
  const script = miniSDK();
  if (!script) return Promise.reject(failure());
  return new Promise((resolve, reject) => {
    const clear = () => {
      clearTimeout(timer);
      script.removeEventListener("load", loaded);
      script.removeEventListener("error", failed);
      signal?.removeEventListener("abort", failed);
    };
    const failed = () => { clear(); reject(failure()); };
    const loaded = () => {
      const current = window.wx?.miniProgram;
      if (typeof current?.[method] !== "function") { failed(); return; }
      clear();
      resolve(current);
    };
    const timer = setTimeout(() => { script.remove(); failed(); }, 6000);
    script.addEventListener("load", loaded, { once: true });
    script.addEventListener("error", failed, { once: true });
    signal?.addEventListener("abort", failed, { once: true });
  });
}

export function miniProgramReturn(api, method, target, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve("unknown"); return; }
    const finish = (outcome) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", interrupted);
      resolve(outcome);
    };
    const interrupted = () => finish("unknown");
    const timer = setTimeout(interrupted, 5000);
    signal.addEventListener("abort", interrupted, { once: true });
    try { api[method]({ ...target, success: () => finish("opened"), fail: () => finish("failed") }); }
    catch { finish("failed"); }
  });
}

export function hasNativeCampusRecovery(launch) {
  return launch?.scrubbed === true && launch.recovery === true && isNativePixelLaunchReference(launch.reference);
}

export async function openNativeCampusRecovery(launch, signal) {
  if (!hasNativeCampusRecovery(launch) || signal.aborted) return "failed";
  const query = new URLSearchParams({ compassRecovery: "1", compassLaunch: launch.reference });
  const url = "/subpackages/pixel-web/pages/confirm/index?" + query.toString();
  try {
    const api = await miniProgramBridge("navigateTo", signal);
    return await miniProgramReturn(api, "navigateTo", { url }, signal);
  } catch { return signal.aborted ? "unknown" : "failed"; }
}
