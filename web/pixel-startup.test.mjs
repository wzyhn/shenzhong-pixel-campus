import assert from "node:assert/strict";
import test from "node:test";
import { consumeNativePixelLaunch } from "./pixel-native-launch.mjs";
import { hasNativeCampusRecovery, openNativeCampusRecovery } from "./pixel-mini-bridge.mjs";
import { readNativePixelScene, startPixelEngineProbe } from "./pixel-startup.mjs";

const reference = "7e76e20c90a646f894c605efe90939f0";
const campus = "shenzhou-changjiang-east-road";

function consume(path) {
  const location = { href: "https://campus.example.test/c/shenzhong/p/southwest-gate" + path };
  const history = { replaceState(state, _, href) { this.state = state; location.href = href; } };
  return { launch: consumeNativePixelLaunch(location, history), href: location.href };
}

test("only a fresh, scrubbed Home launch can request native recovery", () => {
  const markers = "&compassLaunch=" + reference + "&compassCampus=" + campus;
  const path = "?host=mini&compassEntry=1#compassReturn=home&compassRecovery=1" + markers;
  const { launch, href } = consume(path);
  assert.equal(hasNativeCampusRecovery(launch), true);
  assert.equal(href, "https://campus.example.test/c/shenzhong/p/southwest-gate?host=mini&compassEntry=1#compassReturn=home");
  for (const invalid of [
    path.replace("compassReturn=home", "compassReturn=external"),
    path.replace("#compass", "#compassReturn=home&compass"),
    path.replace("compassRecovery=1", "compassRecovery=0"),
    path.replace("compassRecovery=1", "compassRecovery=1&compassRecovery=1"),
    path.replace("?host=mini", "?host=mini&compassRecovery=1"),
    path.replace("?host=mini", "?host=web"),
    path.replace(reference, "bad"),
    "?host=mini&compassEntry=1#compassReturn=home",
  ]) {
    assert.equal(hasNativeCampusRecovery(consume(invalid).launch), false, invalid);
  }
});

test("recovery opens only the existing native confirmation and handles SDK rejection safely", async (t) => {
  let calls = 0;
  let accept = true;
  t.mock.method(globalThis, "fetch", () => { assert.fail("private launch reference must never enter an HTTP fetch"); });
  const priorWindow = globalThis.window;
  globalThis.window = { wx: { miniProgram: {
    navigateTo(request) {
      calls++;
      assert.equal(request.url,
        "/subpackages/pixel-web/pages/confirm/index?compassRecovery=1&compassLaunch=" + reference);
      if (accept) request.success();
      else request.fail();
    },
  } } };
  t.after(() => { if (priorWindow) globalThis.window = priorWindow; else delete globalThis.window; });
  const active = { reference, recovery: true, scrubbed: true };
  assert.equal(await openNativeCampusRecovery(active, new AbortController().signal), "opened");
  accept = false;
  assert.equal(await openNativeCampusRecovery(active, new AbortController().signal), "failed");
  assert.equal(await openNativeCampusRecovery({ ...active, recovery: false }, new AbortController().signal), "failed");
  assert.equal(await openNativeCampusRecovery(active, AbortSignal.abort()), "failed");
  assert.equal(calls, 2);
});

test("protected scene retains uncached credential-free reads and bounds the response body", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const url = "/pixel/scene/shenzhong?compassEntry=1";
  const parent = new AbortController();
  const { payload } = await readNativePixelScene(url, parent.signal, {
    fetchImpl: async (input, options) => {
      assert.equal(input, url);
      assert.equal(options.credentials, "omit");
      assert.equal(options.cache, "no-store");
      return Response.json({ scene: { id: campus } });
    },
  });
  assert.equal(payload.scene.id, campus);
  let readSignal;
  const read = readNativePixelScene(url, parent.signal, {
    timeout: 10,
    fetchImpl: async (_, options) => {
      readSignal = options.signal;
      return { ok: true, json: () => new Promise(() => {}) };
    },
  });
  await Promise.resolve();
  t.mock.timers.tick(10);
  await assert.rejects(read, /校园资料响应超时/);
  assert.equal(readSignal.aborted, true);
});

test("disposing a protected visit cancels a stalled fetch with no public retry", async () => {
  const parent = new AbortController();
  let requested = 0;
  const read = readNativePixelScene("/pixel/scene/shenzhong?compassEntry=1", parent.signal, {
    fetchImpl: () => { requested++; return new Promise(() => {}); },
  });
  parent.abort();
  await assert.rejects(read, /这次入园已关闭/);
  await assert.rejects(readNativePixelScene("/pixel/scene/shenzhong?compassEntry=1", parent.signal, {
    fetchImpl: () => { requested++; },
  }), /这次入园已关闭/);
  assert.equal(requested, 1);
});

test("throwing during B401 bootstrap shows recovery once and ends polling", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let calls = 0, failed = 0;
  startPixelEngineProbe(() => {
    calls++;
    throw new Error("peer wiring failed");
  }, () => { failed++; }, { interval: 5 });
  t.mock.timers.tick(25);
  assert.equal(calls, 1);
  assert.equal(failed, 1);
});

test("B401 keeps updating a ready frame, times out a waiting frame and ignores disposal", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let clock = 0, readyFrames = 0, state = "ready", failed = 0;
  const stop = startPixelEngineProbe(() => {
    if (state === "ready") readyFrames++;
    return state;
  }, () => { failed++; }, { interval: 5, timeout: 12, now: () => clock });
  for (clock = 5; clock <= 25; clock += 5) t.mock.timers.tick(5);
  assert.equal(readyFrames, 5);
  assert.equal(failed, 0);
  state = "waiting";
  t.mock.timers.tick(5);
  assert.equal(failed, 0);
  clock = 40;
  t.mock.timers.tick(5);
  assert.equal(failed, 1);
  stop();
  startPixelEngineProbe(() => "stop", () => { failed++; }, { interval: 5, now: () => clock });
  t.mock.timers.tick(50);
  assert.equal(failed, 1);
});
