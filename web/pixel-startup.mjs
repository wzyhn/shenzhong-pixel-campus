export function startPixelEngineProbe(probe, onFailure, { interval = 130, timeout = 18000, now = () => performance.now() } = {}) {
  let deadline = now() + timeout;
  const stop = () => clearInterval(timer);
  function fail() {
    stop();
    onFailure();
  }
  const timer = setInterval(() => {
    let result;
    try { result = probe(); }
    catch { fail(); return; }
    if (result === "ready") deadline = now() + timeout;
    if (result === "stop") stop();
    else if (result === "failed" || now() >= deadline) fail();
  }, interval);
  return stop;
}

export async function readNativePixelScene(url, parent, { fetchImpl = fetch, timeout = 12000 } = {}) {
  const lifetime = new AbortController();
  function close() {
    lifetime.abort(new Error("这次入园已关闭"));
  }
  if (parent.aborted) close();
  else parent.addEventListener("abort", close, { once: true });

  const timer = setTimeout(() => lifetime.abort(new Error("校园资料响应超时，可以重试")), timeout);
  const { signal } = lifetime;
  let abort;
  try {
    if (signal.aborted) throw signal.reason;
    const stopped = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    async function request() {
      const response = await fetchImpl(url, { signal, credentials: "omit", cache: "no-store" });
      if (signal.aborted) throw signal.reason;
      if (!response.ok) throw new Error("没有找到这所校园");
      return { payload: await response.json(), headers: response.headers };
    }
    return await Promise.race([request(), stopped]);
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
    parent.removeEventListener("abort", close);
  }
}
