import assert from "node:assert/strict";
import test from "node:test";
import { consumeNativePixelLaunch, createNativePixelHandoff } from "./pixel-native-launch.mjs";
import { coldCompassMapURL } from "./pixel-compass-places.mjs";

const origin = "https://campus.example.test";
const place = "/c/shenzhong/p/southwest-gate";
const campus = "shenzhou-changjiang-east-road";
const reference = "7e76e20c90a646f894c605efe90939f0";
const challenge = "67f7506b-3332-4dd1-a9aa-04ba9b27cf0f";
const approval = "6abf32f1b0c34308b2698b802c568d99";
const principal = "987f55ab-c0bf-470a-ad31-795836e63778";
const start = 1784000000000;
const pending = { challenge_id: challenge, browser_origin: origin, campus_id: campus, mode: "mini", approval_id: approval,
  state: "pending", expires_at: new Date(start + 20000).toISOString() };
const approved = { ...pending, state: "approved", approved_principal: { principal_id: principal } };

function browserAt(path, initialHistory = null) {
  const location = { href: origin + path };
  const history = { state: initialHistory, replaceState(state, _, href) { this.state = state; location.href = href; } };
  return { location, history };
}

function receipt(body) {
  return Response.json({ challenge_id: challenge, operation_id: body.operation_id, principal_id: principal, campus_id: campus, browser_origin: origin });
}

test("native boot removes both markers while preserving the place, host and Home return", () => {
  const { location, history } = browserAt(`${place}?host=mini&compassEntry=1#compassReturn=home&compassLaunch=${reference}&compassCampus=${campus}`, { original: 1 });
  assert.deepEqual(consumeNativePixelLaunch(location, history), { scrubbed: true, reference, campus });
  assert.equal(location.href, origin + place + "?host=mini&compassEntry=1#compassReturn=home");
  assert.deepEqual(history.state, { original: 1, pixelProtectedEntry: true });
  assert.deepEqual(consumeNativePixelLaunch(location, history), { scrubbed: true }, "refresh cannot adopt an existing cookie");
  const cold = browserAt(place + "?host=mini&compassEntry=1");
  assert.deepEqual(consumeNativePixelLaunch(cold.location, cold.history), { scrubbed: true }, "the public marker also guards an entry without history");
});

test("public and existing mini previews keep their URLs, while malformed and query launch markers fail closed", () => {
  for (const path of [place, "/#place=library", place + "?host=mini#compassReturn=home"]) {
    const { location, history } = browserAt(path);
    assert.equal(consumeNativePixelLaunch(location, history), null);
    assert.equal(location.href, origin + path);
    assert.equal(history.state, null);
  }
  for (const path of [
    `${place}#compassLaunch=${reference}&compassCampus=${campus}`,
    `${place}?host=mini&compassLaunch=${reference}#compassCampus=${campus}`,
    `${place}?host=mini#compassLaunch=${reference}&compassLaunch=${reference}&compassCampus=${campus}`,
    `${place}?host=mini#compassLaunch=${reference}`,
    `${place}?host=mini&host=mini#compassLaunch=${reference}&compassCampus=${campus}`,
    `${place}?host=mini&compassEntry=0#compassLaunch=${reference}&compassCampus=${campus}`,
    `${place}?host=mini&compassEntry=1&compassEntry=1#compassLaunch=${reference}&compassCampus=${campus}`,
  ]) {
    const { location, history } = browserAt(path);
    assert.deepEqual(consumeNativePixelLaunch(location, history), { scrubbed: true });
    assert.equal(location.href.includes(reference), false);
    assert.equal(location.href.includes(campus), false);
  }
  const { location, history } = browserAt(`${place}?host=mini#compassLaunch=${reference}&compassCampus=${campus}`);
  history.replaceState = () => { throw new Error("history disabled"); };
  assert.deepEqual(consumeNativePixelLaunch(location, history), { scrubbed: false });
});

test("cold native Return uses only the reviewed public campus and map place", () => {
  assert.equal(coldCompassMapURL("shenzhong", "southwest-gate"), `/pages/index/index?campus=${campus}&place=southwest-gate&view=map`);
  assert.equal(coldCompassMapURL("shenzhong", "southwest-gate&compassLaunch=" + reference), `/pages/index/index?campus=${campus}&view=map`);
  assert.equal(coldCompassMapURL("other-school", "southwest-gate"), "/pages/index/index");
});

test("a timeout can recover an approval with the same browser proof without opening WeChat again", async () => {
  const requests = [];
  let navigation = 0, didApprove = false;
  const handoff = createNativePixelHandoff({ launch: { reference, campus }, origin, hidden: () => true, now: () => start, timeout: 0,
    openConfirmation(page) {
      assert.equal(page, `/subpackages/pixel-web/pages/confirm/index?approval=${approval}&compassLaunch=${reference}`);
      navigation++;
    },
    async fetchImpl(url, options) {
      const action = url.split("/").at(-1);
      const body = JSON.parse(options.body);
      requests.push(action);
      if (action === "challenges") return Response.json(pending);
      if (action === "status") return Response.json(didApprove ? approved : pending);
      return receipt(body);
    },
  });
  const connection = handoff.connect();
  assert.equal(handoff.connect(), connection);
  await assert.rejects(connection, /还未收到入园确认/);
  assert.deepEqual(requests, ["challenges"]);
  didApprove = true;
  assert.equal(handoff.grant, undefined);
  assert.equal(await handoff.connect(), principal);
  assert.deepEqual(handoff.grant, { principal, challenge });
  assert.deepEqual(requests, ["challenges", "status", "exchange", "verify"]);
  assert.equal(navigation, 1);
  handoff.close();
});

test("native bridge failure can reopen the original challenge and hidden WebView re-entry polls for the result", async () => {
  const navigated = Promise.withResolvers();
  const actions = [];
  let opens = 0;
  const handoff = createNativePixelHandoff({ launch: { reference, campus }, origin, hidden: () => true, now: () => start,
    openConfirmation(_page, _signal, failed) {
      opens++;
      if (opens === 1) failed();
      else navigated.resolve();
    },
    async fetchImpl(url, options) {
      const action = url.split("/").at(-1);
      actions.push(action);
      if (action === "challenges") return Response.json(pending);
      if (action === "status") return Response.json(opens > 1 ? approved : pending);
      return receipt(JSON.parse(options.body));
    },
  });
  await assert.rejects(handoff.connect(), /无法打开小程序/);
  const next = handoff.connect();
  await navigated.promise;
  await new Promise(setImmediate);
  handoff.resume();
  assert.equal(await next, principal);
  assert.deepEqual(actions, ["challenges", "status", "status", "status", "exchange", "verify"]);
  handoff.close();
});

test("a late verification cannot complete a returned WebView", async () => {
  const verifyStarted = Promise.withResolvers();
  const verifyResponse = Promise.withResolvers();
  const requests = [];
  const handoff = createNativePixelHandoff({ launch: { reference, campus }, origin, hidden: () => false, now: () => start,
    openConfirmation(_page, _signal, failed) { failed(); },
    async fetchImpl(url, options) {
      const action = url.split("/").at(-1);
      const body = JSON.parse(options.body);
      requests.push(action);
      if (action === "challenges") return Response.json(pending);
      if (action === "status") return Response.json(approved);
      if (action === "verify") {
        verifyStarted.resolve(body);
        return verifyResponse.promise;
      }
      return receipt(body);
    },
  });
  const connection = handoff.connect();
  const body = await verifyStarted.promise;
  handoff.close();
  verifyResponse.resolve(receipt(body));
  await assert.rejects(connection, /已关闭/);
  assert.deepEqual(requests, ["challenges", "status", "exchange", "verify", "cancel"]);
});

test("a protected reload without an in-memory reference requires Return without attempting browser auth", async () => {
  const handoff = createNativePixelHandoff({ launch: { scrubbed: true }, origin,
    openConfirmation: () => assert.fail("must not navigate"), fetchImpl: () => assert.fail("must not use the cookie") });
  await assert.rejects(handoff.connect(), { returnRequired: true });
});
