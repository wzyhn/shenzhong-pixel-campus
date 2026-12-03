import { createPixelAccountHandoff, isNativePixelLaunchReference } from "./pixel-account.mjs";

const campusID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const launchKeys = ["compassLaunch", "compassCampus", "compassRecovery"];
const protectedQueryKey = "compassEntry";
const protectedHistoryKey = "pixelProtectedEntry";
const terminalStates = new Set(["denied", "cancelled", "expired"]);

export function consumeNativePixelLaunch(browserLocation, browserHistory) {
  const url = new URL(browserLocation.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const references = fragment.getAll("compassLaunch");
  const campuses = fragment.getAll("compassCampus");
  const recoveries = fragment.getAll("compassRecovery");
  const entrances = fragment.getAll("compassReturn");
  const protectedMarkers = url.searchParams.getAll(protectedQueryKey);
  const misplaced = launchKeys.some((key) => url.searchParams.has(key));
  const marked = references.length || campuses.length || recoveries.length || misplaced;
  const entry = browserHistory.state;
  if (!marked) return protectedMarkers.length || entry?.[protectedHistoryKey] === true ? { scrubbed: true } : null;

  for (const key of launchKeys) fragment.delete(key);
  // Keep the original query intact for the configured native entry and public place fallback.
  if (misplaced) for (const key of launchKeys) url.searchParams.delete(key);
  url.hash = fragment.toString();
  try {
    browserHistory.replaceState({ ...entry, [protectedHistoryKey]: true }, "", url.href);
    if (browserLocation.href !== url.href) return { scrubbed: false };
  } catch { return { scrubbed: false }; }

  const hosts = url.searchParams.getAll("host");
  const invalidMarker = protectedMarkers.length && (protectedMarkers.length !== 1 || protectedMarkers[0] !== "1");
  if (misplaced || invalidMarker || hosts.length !== 1 || hosts[0] !== "mini" || references.length !== 1 || campuses.length !== 1 ||
      !isNativePixelLaunchReference(references[0]) || !campusID.test(campuses[0])) return { scrubbed: true };
  const launch = { scrubbed: true, reference: references[0], campus: campuses[0] };
  if (recoveries.length === 1 && recoveries[0] === "1" && entrances.length === 1 && entrances[0] === "home") {
    launch.recovery = true;
  }
  return launch;
}

export function createNativePixelHandoff({ launch, origin, openConfirmation, hidden, fetchImpl, now = Date.now, timeout = 30000 }) {
  const lifetime = new AbortController();
  let attempt, running, wake, grant, completed = false;

  function wait(delay) {
    return new Promise((resolve) => {
      const ready = () => { clearTimeout(timer); wake = undefined; resolve(); };
      const timer = setTimeout(ready, delay);
      wake = ready;
    });
  }

  function checkOpen() {
    if (lifetime.signal.aborted) throw new Error("这次入园已关闭");
  }

  function clearAttempt() {
    attempt?.close(false);
    attempt = undefined;
  }

  function ended() {
    return Object.assign(new Error("请返回小程序后重新进入校园"), { returnRequired: true });
  }

  async function connect() {
    checkOpen();
    if (!launch?.reference) throw ended();
    const retry = Boolean(attempt);
    const client = attempt ||= createPixelAccountHandoff({ origin, campus: launch.campus, mode: "mini",
      nativeReference: launch.reference, fetchImpl, now });
    let state = await client.start();
    checkOpen();
    // An earlier native confirmation may have finished while the WebView was covered.
    if (retry && state.state === "pending") state = await readStatus(client);
    if (state.state === "pending") state = await waitForApproval(client, state);
    checkOpen();
    if (terminalStates.has(state.state)) {
      clearAttempt();
      throw new Error("入园确认已结束，可以重试");
    }
    try {
      const principal = await client.exchange();
      checkOpen();
      completed = true;
      grant = { principal, challenge: state.id };
      clearAttempt();
      return principal;
    } catch (error) {
      if (error.restartRequired) throw ended();
      throw error;
    }
  }

  async function readStatus(client) {
    try { return await client.status(); }
    catch (error) {
      if (error.status === 404 && error.code === 10004) {
        clearAttempt();
        throw new Error("入园确认已过期，可以重试");
      }
      if ((error.status === 401 && error.code === 10002) || (error.status === 403 && error.code === 10003)) throw ended();
      throw error;
    }
  }

  async function waitForApproval(client, state) {
    const finishBy = Math.min(state.expiry, now() + timeout);
    let open = true, failed = false;
    try {
      await openConfirmation(state.confirmation.page, lifetime.signal, () => {
        if (!open || lifetime.signal.aborted) return;
        failed = true;
        wake?.();
      });
      while (state.state === "pending") {
        checkOpen();
        if (now() >= finishBy) break;
        if (!failed) await wait(Math.min(finishBy - now(), hidden() ? 2800 : 1000));
        checkOpen();
        try { state = await readStatus(client); }
        catch (error) {
          if (error.returnRequired || client !== attempt) throw error;
          checkOpen();
        }
        if (failed && state.state === "pending") throw new Error("暂时无法打开小程序入园确认，可以重试");
      }
      if (state.state === "pending") throw new Error("还未收到入园确认，可以重试");
      return state;
    } finally { open = false; }
  }

  return {
    get grant() { return grant; },
    connect() {
      return running ||= connect().finally(() => { if (!completed) running = undefined; });
    },
    resume() { wake?.(); },
    close() {
      lifetime.abort();
      attempt?.close(!completed);
      attempt = undefined;
      running = undefined;
      grant = undefined;
      wake?.();
    },
  };
}
