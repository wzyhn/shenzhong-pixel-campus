import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createPixelAccountHandoff, hasPixelAccountHandoff, logoutPixelAccount, lookupPixelBrowserAccount, pixelAccountConfirmation,
  readPublishedBrowserModes } from "./pixel-account.mjs";

const origin = "https://shenzhong.wequer.cn";
const campus = "shenzhou-changjiang-east-road";
const challenge = "67f7506b-3332-4dd1-a9aa-04ba9b27cf0f";
const seat = "987f55ab-c0bf-470a-ad31-795836e63778";
const approval = "6abf32f1b0c34308b2698b802c568d99";
const nativeReference = "70741d12471942d9901972255589fe39";
const beginning = 1784000000000;
const descriptor = { challenge_id: challenge, browser_origin: origin, campus_id: campus, mode: "desktop",
  state: "pending", expires_at: new Date(beginning + 5000).toISOString() };

test("only same-origin account flow can open a confirmation target", () => {
  assert.equal(hasPixelAccountHandoff("/pixel/account/challenges"), true);
  assert.equal(hasPixelAccountHandoff("//other.test/pixel/account/challenges"), false);
  assert.equal(hasPixelAccountHandoff("/pixel/account/challenges?token=x"), false);
  assert.equal(pixelAccountConfirmation(challenge, "mini", approval + "&token=x"), null);
  assert.deepEqual(pixelAccountConfirmation(challenge, "mobile"), { href: "/pixel/account/open/" + challenge });
  assert.deepEqual(pixelAccountConfirmation(challenge, "mini", approval), { page: "/subpackages/pixel-web/pages/confirm/index?approval=" + approval });
  assert.deepEqual(pixelAccountConfirmation(challenge, "mini", approval, nativeReference), {
    page: `/subpackages/pixel-web/pages/confirm/index?approval=${approval}&compassLaunch=${nativeReference}`,
  });
  assert.equal(pixelAccountConfirmation(challenge, "mobile", approval, nativeReference), null);
  assert.equal(pixelAccountConfirmation(challenge, "mini", approval, nativeReference + "&token=x"), null);
  for (const invalid of [challenge.toUpperCase(), challenge.replace("4dd1", "1dd1"), challenge.replace("a9aa", "39aa")]) {
    assert.equal(pixelAccountConfirmation(invalid, "desktop"), null);
    assert.equal(pixelAccountConfirmation(invalid, "mobile"), null);
  }
});

test("the original browser proves the challenge and retries an uncertain exchange with the same operation", async () => {
  const calls = [];
  let clock = beginning;
  const client = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => clock, fetchImpl: async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.redirect, "error");
    calls.push({ url, body });
    if (url.endsWith("challenges")) return Response.json(descriptor);
    if (url.endsWith("status")) return Response.json({ ...descriptor, state: "approved", approved_principal: { principal_id: seat, nickname: "校友" } });
    if (calls.filter((call) => call.url.endsWith("exchange")).length === 1) throw new TypeError("connection interrupted");
    return Response.json({ challenge_id: challenge, campus_id: campus, browser_origin: origin, operation_id: body.operation_id, principal_id: seat });
  } });
  assert.equal((await client.start()).confirmation.qr, "/pixel/account/qr/" + challenge);
  await assert.rejects(client.exchange(), /确认账号/);
  assert.equal((await client.status()).approvedName, "校友");
  await assert.rejects(client.exchange());
  clock += 6000;
  assert.equal((await client.status()).state, "approved");
  await assert.doesNotReject(client.exchange());
  assert.equal((await client.status()).state, "issued");
  assert.equal(await client.exchange(), seat);
  assert.equal(calls[0].body.code_challenge, createHash("sha256").update(calls[1].body.code_verifier).digest("base64url"));
  assert.equal(calls[0].body.code_verifier, undefined);
  assert.deepEqual(calls[2].body, calls[3].body);
  assert.equal(calls[3].body.expected_principal_id, seat);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[4], { url: "/pixel/account/verify", body: {
    challenge_id: challenge, code_verifier: calls[3].body.code_verifier, operation_id: calls[3].body.operation_id,
  } });
  client.close(false);
});

test("concurrent starts share the same challenge and proof", async () => {
  let requests = 0;
  const client = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => beginning,
    fetchImpl: async () => { requests++; return Response.json(descriptor); } });
  const [first, second] = await Promise.all([client.start(), client.start()]);
  assert.equal(first, second);
  assert.equal(requests, 1);
  client.close(false);
});

test("only a confirmed exchange error requires a new login", async () => {
  const responses = [Response.json({ message: "upstream unavailable" }, { status: 404 }),
    Response.json({ code: 10002 }, { status: 401 })];
  const operations = [];
  const client = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => beginning,
    fetchImpl: async (url, options) => {
      if (url.endsWith("challenges")) return Response.json(descriptor);
      if (url.endsWith("status")) return Response.json({ ...descriptor, state: "approved", approved_principal: { principal_id: seat } });
      operations.push(JSON.parse(options.body).operation_id);
      return responses.shift();
    } });
  await client.start();
  await client.status();
  await assert.rejects(client.exchange(), (error) => !error.restartRequired);
  assert.equal((await client.status()).state, "approved");
  await assert.rejects(client.exchange(), { restartRequired: true });
  assert.equal((await client.status()).state, "cancelled");
  assert.equal(operations[0], operations[1]);
  client.close(false);
});

test("a closed browser attempt discards a late answer and cancellation only contains its own proof", async () => {
  const calls = [];
  let completeStatus;
  const client = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => beginning, fetchImpl: async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    if (url.endsWith("challenges")) return Response.json(descriptor);
    if (url.endsWith("status")) return new Promise((resolve) => { completeStatus = resolve; });
    return Response.json({ state: "cancelled" });
  } });
  await client.start();
  const unfinished = client.status();
  client.close();
  completeStatus(Response.json({ ...descriptor, state: "approved", approved_principal: { principal_id: seat } }));
  await assert.rejects(unfinished, /已关闭/);
  assert.equal(calls[2].url, "/pixel/account/cancel");
  assert.equal(calls[2].body.code_verifier, calls[1].body.code_verifier);
  assert.equal(await client.status(), null);
});

test("closing before account adoption cancels even after the browser receives the exchange", async () => {
  const calls = [];
  const client = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => beginning, fetchImpl: async (url, options) => {
    const action = url.split("/").at(-1);
    const body = JSON.parse(options.body);
    calls.push({ action, body, keepalive: options.keepalive });
    if (action === "challenges") return Response.json(descriptor);
    if (action === "status") return Response.json({ ...descriptor, state: "approved", approved_principal: { principal_id: seat } });
    if (action === "cancel") return Response.json({ state: "cancelled" });
    return Response.json({ challenge_id: challenge, campus_id: campus, browser_origin: origin,
      operation_id: body.operation_id, principal_id: seat });
  } });
  await client.start();
  await client.status();
  assert.equal(await client.exchange(), seat);
  client.close();
  assert.deepEqual(calls.map(({ action }) => action), ["challenges", "status", "exchange", "verify", "cancel"]);
  assert.equal(calls[4].body.challenge_id, calls[2].body.challenge_id);
  assert.equal(calls[4].body.code_verifier, calls[2].body.code_verifier);
  assert.equal(calls[4].keepalive, true);
});

test("standalone recovery checks a current cookie alone and logout names the exact grant", async () => {
  const calls = [];
  const granted = { principal_id: seat, challenge_id: challenge, campus_id: campus, mode: "desktop" };
  let result = Response.json(granted);
  const fetchImpl = async (url, options) => {
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.cache, "no-store");
    calls.push([url, JSON.parse(options.body)]);
    return result;
  };
  const lookup = () => lookupPixelBrowserAccount({ campus, enabledModes: ["desktop"], fetchImpl });
  assert.deepEqual(await lookup(), { principal: seat, challenge, mode: "desktop" });
  assert.deepEqual(calls.pop(), ["/pixel/account/verify", { campus_id: campus }]);
  result = Response.json({ ...granted, mode: "mobile" });
  assert.equal(await lookup(), null);
  result = Response.json({ ...granted, mode: "mini" });
  await assert.rejects(lookup(), /无法核对/);
  result = Response.json({ ...granted, campus_id: "other-campus" });
  await assert.rejects(lookup(), /无法核对/);
  result = Response.json({ code: 10002 }, { status: 401 });
  assert.equal(await lookup(), null);
  result = Response.json({ revoked: true });
  await logoutPixelAccount({ campus, principal: seat, challenge, operationId: challenge, fetchImpl });
  assert.deepEqual(calls.pop(), ["/pixel/account/logout", { campus_id: campus, operation_id: challenge,
    expected_principal_id: seat, expected_challenge_id: challenge }]);
});

test("standalone sign-in follows the exact host and current publication", async () => {
  const receipt = { schema: 1, defaultCampus: "shenzhong", campuses: { shenzhong: "v5" },
    compassNativeIngress: { host: "shenzhong.wequer.cn", browserAccountModes: ["desktop"] } };
  const fetchImpl = async (url, options) => {
    assert.equal(url, "/.weconq-release.json");
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    return Response.json(receipt);
  };
  const params = { origin, slug: "shenzhong", version: "v5", fetchImpl };
  assert.deepEqual(await readPublishedBrowserModes(params), ["desktop"]);
  assert.deepEqual(await readPublishedBrowserModes({ ...params, version: "v6" }), []);
  assert.deepEqual(await readPublishedBrowserModes({ ...params, origin: "https://other.test" }), []);
  assert.deepEqual(await readPublishedBrowserModes({ ...params, origin: "http://127.0.0.1:3000" }), []);
  receipt.compassNativeIngress.browserAccountModes = ["desktop", "mini"];
  assert.deepEqual(await readPublishedBrowserModes(params), []);
  receipt.compassNativeIngress = { host: "xlxw.cc", browserAccountModes: ["desktop", "mobile"] };
  assert.deepEqual(await readPublishedBrowserModes(params), []);
  assert.deepEqual(await readPublishedBrowserModes({ ...params, origin: "https://xlxw.cc" }), ["desktop", "mobile"]);
});

test("the browser rejects another campus and will not exchange an expired challenge", async () => {
  const wrong = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => beginning,
    fetchImpl: async () => Response.json({ ...descriptor, campus_id: "different-campus" }) });
  await assert.rejects(wrong.start(), /不匹配/);
  wrong.close();
  let clock = beginning;
  const old = createPixelAccountHandoff({ origin, campus, mode: "desktop", now: () => clock,
    fetchImpl: async () => Response.json(descriptor) });
  await old.start();
  clock += 5500;
  assert.equal((await old.status()).state, "expired");
  await assert.rejects(old.exchange(), /确认/);
  old.close();
});

test("native boot retries a missing cookie with the original exchange operation and resolves only after verification", async () => {
  const calls = [];
  let verification = 0;
  const client = createPixelAccountHandoff({ origin, campus, mode: "mini", nativeReference, now: () => beginning,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      const action = url.split("/").at(-1);
      calls.push({ action, body });
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.cache, "no-store");
      assert.equal(options.body.includes(nativeReference), false);
      if (action === "challenges") return Response.json({ ...descriptor, mode: "mini", approval_id: approval });
      if (action === "status") return Response.json({ ...descriptor, mode: "mini", state: "approved", approved_principal: { principal_id: seat } });
      if (action === "verify" && ++verification === 1) return Response.json({ code: 10002 }, { status: 401 });
      return Response.json({ challenge_id: challenge, campus_id: campus, browser_origin: origin, operation_id: body.operation_id, principal_id: seat });
    },
  });
  await client.start();
  await client.status();
  const first = client.exchange();
  assert.equal(client.exchange(), first);
  await assert.rejects(first, /网页会话暂未接续/);
  assert.equal((await client.status()).state, "approved");
  assert.equal(await client.exchange(), seat);
  assert.deepEqual(calls.map(({ action }) => action), ["challenges", "status", "exchange", "verify", "exchange", "verify"]);
  const exchange = calls[2].body;
  const verify = { challenge_id: exchange.challenge_id, code_verifier: exchange.code_verifier, operation_id: exchange.operation_id };
  assert.deepEqual(calls[3].body, verify);
  assert.deepEqual(calls[4].body, exchange);
  assert.deepEqual(calls[5].body, verify);
  client.close(false);
});

test("native boot will not use an issued status without the original exchange operation", async () => {
  const calls = [];
  const client = createPixelAccountHandoff({ origin, campus, mode: "mini", nativeReference, now: () => beginning,
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.endsWith("challenges")) return Response.json({ ...descriptor, mode: "mini", approval_id: approval });
      return Response.json({ ...descriptor, mode: "mini", state: "issued", approved_principal: { principal_id: seat } });
    },
  });
  await client.start();
  await client.status();
  await assert.rejects(client.exchange(), { restartRequired: true });
  assert.deepEqual(calls, ["/pixel/account/challenges", "/pixel/account/status"]);
  client.close(false);
});

test("a different verification receipt never unlocks native boot and can retry the same verification", async () => {
  const calls = [];
  let expectedAccount = false;
  const client = createPixelAccountHandoff({ origin, campus, mode: "mini", nativeReference, now: () => beginning,
    fetchImpl: async (url, options) => {
      const body = JSON.parse(options.body);
      const action = url.split("/").at(-1);
      calls.push({ action, body });
      if (action === "challenges") return Response.json({ ...descriptor, mode: "mini", approval_id: approval });
      if (action === "status") return Response.json({ ...descriptor, mode: "mini", state: "approved", approved_principal: { principal_id: seat } });
      return Response.json({ challenge_id: challenge, campus_id: campus, browser_origin: origin, operation_id: body.operation_id,
        principal_id: action === "verify" && !expectedAccount ? "8078bf59-85cc-4da3-89f5-ad80780e9701" : seat });
    },
  });
  await client.start();
  await client.status();
  await assert.rejects(client.exchange(), /回执无法/);
  assert.equal((await client.status()).state, "approved");
  expectedAccount = true;
  assert.equal(await client.exchange(), seat);
  assert.deepEqual(calls.map(({ action }) => action), ["challenges", "status", "exchange", "verify", "verify"]);
  assert.deepEqual(calls[3].body, calls[4].body);
  client.close(false);
});
