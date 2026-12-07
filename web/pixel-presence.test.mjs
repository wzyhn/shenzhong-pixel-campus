import assert from "node:assert/strict";
import test from "node:test";
import { createCampusFollowSteering } from "./pixel-peer-layer.mjs";
import { livePresenceEmotes, openLivePresence } from "./pixel-presence.mjs";

const room = "/pixel/social/shenzhou-changjiang-east-road";
const principal = "a-test-principal";
const grant = { principal, challenge: "original-challenge" };
const reply = (data) => new Response(JSON.stringify({ code: 0, data }));

test("live presence sends no location until explicit join and disclosure and filters a hidden peer", async (t) => {
  const commands = [];
  const snapshots = [];
  const session = openLivePresence({ path: room, getPosition: () => ({ x: 960, y: 2048, dir: "up" }),
    pointAllowed: (point) => point.x > 64, update: (snapshot) => snapshots.push(snapshot) });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const command = { action: url.split("/").at(-1), ...JSON.parse(options.body) };
    commands.push(command);
    assert.equal(options.credentials, "same-origin");
    assert.equal(command.expected_principal_id, principal);
    assert.equal(command.expected_challenge_id, grant.challenge);
    return reply({ lease_id: "our-lease", hidden: command.request.hidden,
      players: [{ id: "private", nickname: "同学一", x: 12, y: 14, direction: "down", hidden: true, emote: "wave", emote_id: "private" },
        { id: "public", nickname: "同学二", x: 24, y: 62, direction: "left", hidden: false, emote: "noodles", emote_id: "reaction" },
        { id: "blocked-cell", nickname: "同学三", x: 1, y: 62, direction: "left", hidden: false }] });
  });
  try {
    assert.equal(commands.length, 0);
    await session.action("join", {}, grant);
    assert.deepEqual(Object.keys(commands[0].request).sort(), ["consent", "hidden", "scene", "visit_id"]);
    assert.equal(commands[0].request.hidden, true);
    assert.equal(snapshots[0].positionPublic, false);
    assert.deepEqual(snapshots[0].peers[0], { id: "private", nickname: "同学一" });
    assert.deepEqual(snapshots[0].peers[1].point, { x: 768, y: 1984, dir: "left" });
    assert.equal(snapshots[0].peers[2].point, undefined);
    assert.deepEqual(snapshots[0].events.map(({ id, emoji }) => ({ id, emoji })), [{ id: "reaction", emoji: "🍜" }]);
    await session.action("visibility", { visible: true }, grant);
    assert.deepEqual(commands[1].request, { lease_id: "our-lease", hidden: false, x: 30, y: 64, direction: "up" });
    assert.equal(livePresenceEmotes.length, 17);
    await session.action("react", { emoji: "☀️" }, grant);
    assert.equal(commands[2].request.emote, "sun");
    await session.action("visibility", { visible: false }, grant);
    assert.deepEqual(commands[3].request, { lease_id: "our-lease", hidden: true });
  } finally {
    await session.leave();
  }
  assert.equal(commands.at(-1).action, "leave");
  assert.deepEqual(snapshots.at(-1).peers, []);
});

test("leaving before a pending join returns releases the late lease without displaying peers", async (t) => {
  let finishJoin;
  const views = [], commands = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    const { request, expected_challenge_id } = JSON.parse(options.body);
    assert.equal(expected_challenge_id, grant.challenge);
    commands.push(url.split("/").at(-1));
    if (url.endsWith("/join")) return new Promise((resolve) => { finishJoin = resolve; });
    assert.equal(request.lease_id, "late-lease");
    assert.equal(options.keepalive, true);
    return Promise.resolve(reply({ left: true }));
  });
  const session = openLivePresence({ path: room, getPosition: () => undefined, pointAllowed: () => true,
    update: (snapshot) => views.push(snapshot) });
  const join = session.action("join", {}, grant);
  await session.leave();
  finishJoin(reply({ lease_id: "late-lease", hidden: true }));
  await assert.rejects(join, /已结束/);
  assert.deepEqual(commands, ["join", "leave"]);
  assert.equal(views.length, 0);
  assert.equal(session.state.joinedPresence, false);
});

test("a rate-limited hide stops sending coordinates and clears the lease", async (t) => {
  const commands = [];
  const session = openLivePresence({ path: room, getPosition: () => ({ x: 960, y: 2048, dir: "up" }),
    pointAllowed: () => true, update: () => {} });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const { request } = JSON.parse(options.body);
    const action = url.split("/").at(-1);
    commands.push({ action, request });
    if (action === "leave") return reply({ left: true });
    if (action === "visibility" && request.hidden) return new Response("{}", { status: 429 });
    return reply({ lease_id: "our-lease", hidden: request.hidden });
  });
  await session.action("join", {}, grant);
  await session.action("visibility", { visible: true }, grant);
  const hiding = session.action("visibility", { visible: false }, grant);
  assert.equal(session.state.positionPublic, false);
  await assert.rejects(hiding, /同游连接中断/);
  assert.equal(session.state.joinedPresence, false);
  assert.deepEqual(commands.slice(2), [{ action: "visibility", request: { lease_id: "our-lease", hidden: true } },
    { action: "leave", request: { lease_id: "our-lease" } }]);
});

test("a new visit waits until the previous leave has returned", async (t) => {
  const calls = [];
  let finishLeave;
  const session = openLivePresence({ path: room, getPosition: () => undefined, pointAllowed: () => true, update: () => {} });
  t.mock.method(globalThis, "fetch", (url) => {
    const action = url.split("/").at(-1);
    calls.push(action);
    if (action === "leave" && !finishLeave) return new Promise((resolve) => { finishLeave = resolve; });
    return Promise.resolve(reply({ lease_id: "lease-" + calls.length, hidden: true }));
  });
  await session.action("join", {}, grant);
  const leave = session.leave();
  const join = session.action("join", {}, grant);
  await Promise.resolve();
  assert.deepEqual(calls, ["join", "leave"]);
  finishLeave(reply({ left: true }));
  await leave;
  try {
    await join;
    assert.deepEqual(calls, ["join", "leave", "join"]);
  } finally {
    await session.leave();
  }
});

test("a stale snapshot cannot restore peers after a freshly committed block", async (t) => {
  const peerData = { lease_id: "active", hidden: true,
    players: [{ id: "old-peer", nickname: "已屏蔽同学", x: 23, y: 61, direction: "up", hidden: false }] };
  let finishInvite;
  t.mock.method(globalThis, "fetch", (url) => {
    if (url.endsWith("/invite")) return new Promise((resolve) => { finishInvite = resolve; });
    return Promise.resolve(reply(peerData));
  });
  const session = openLivePresence({ path: room, getPosition: () => undefined, pointAllowed: () => true, update: () => {} });
  try {
    await session.action("join", {}, grant);
    assert.equal(session.state.peers.length, 1);
    const invite = session.action("invite", { place: "southwest-gate" }, grant);
    session.clearPeers();
    assert.equal(session.state.peers.length, 0);
    finishInvite(reply(peerData));
    await invite;
    assert.equal(session.state.peers.length, 0);
    assert.equal(session.state.presenceCount, 1);
  } finally {
    await session.leave();
  }
});

test("a lost join response retries the same visit and public roster consent", async (t) => {
  const visits = [];
  const session = openLivePresence({ path: room, getPosition: () => undefined, pointAllowed: () => true, update: () => {} });
  t.mock.method(globalThis, "fetch", (url, options) => {
    if (!url.endsWith("/join")) return Promise.resolve(reply({ left: true }));
    visits.push(JSON.parse(options.body).request);
    if (visits.length === 1) return Promise.reject(new Error("response lost"));
    return Promise.resolve(reply({ lease_id: "already-open", hidden: true }));
  });
  await assert.rejects(session.action("join", { publicRoster: true }, grant), /response lost/);
  try {
    await session.action("join", { publicRoster: true }, grant);
    assert.equal(visits.length, 2);
    assert.equal(visits[0].public_roster, true);
    assert.equal(visits[0].hidden, true);
    assert.deepEqual(visits[0], visits[1]);
    assert.equal(session.state.joinedPresence, true);
  } finally {
    await session.leave();
  }
});

test("live follow uses the anonymous room ID and stays stopped if a heartbeat arrives during cancellation", async (t) => {
  const commands = [], views = [];
  let finishHeartbeat;
  let hidden = true, state;
  const position = { x: 960, y: 2048, dir: "up" };
  const peer = { id: "room-peer", nickname: "校园同学", x: 31, y: 64, direction: "up", hidden: false };
  const snapshot = () => ({ lease_id: "live-lease", hidden, self_nickname: "结伴同学", ttl_ms: 12000,
    players: [peer], ...(state && { follow: { id: "pair", peer_id: peer.id, state, ttl_ms: 2500 } }) });
  const session = openLivePresence({ path: room, getPosition: () => position, pointAllowed: () => true, update: (view) => views.push(view) });
  t.mock.method(globalThis, "fetch", (url, options) => {
    const { expected_principal_id, request } = JSON.parse(options.body);
    const action = url.split("/").at(-1);
    assert.equal(expected_principal_id, principal);
    commands.push({ action, request });
    if (action === "visibility") hidden = request.hidden;
    if (action === "follow") state = request.action === "invite" ? "outgoing" : undefined;
    if (action === "heartbeat" && request.emote) return new Promise((resolve) => { finishHeartbeat = () => resolve(reply(snapshot())); });
    return Promise.resolve(reply(snapshot()));
  });
  try {
    await session.action("join", {}, grant);
    await assert.rejects(session.action("follow", { verb: "invite", peerId: peer.id }, grant), /公开像素位置/);
    await session.action("visibility", { visible: true }, grant);
    assert.equal(session.state.presenceNickname, "结伴同学");
    await session.action("invite", { place: "southwest-gate" }, grant);
    await session.action("follow", { verb: "invite", peerId: peer.id }, grant);
    assert.deepEqual(commands[2], { action: "invite", request: { lease_id: "live-lease", place_id: "southwest-gate" } });
    assert.deepEqual(commands[3], { action: "follow", request: { lease_id: "live-lease", action: "invite", sequence: 1, peer_id: peer.id } });
    assert.equal(session.state.follow.state, "outgoing");

    state = "following";
    const update = session.action("react", { emoji: "👋" }, grant);
    finishHeartbeat();
    await update;
    assert.equal(session.state.follow.state, "following");
    const heartbeat = session.action("react", { emoji: "👋" }, grant);
    const startedStopping = views.length;
    const stop = session.action("follow", { verb: "stop", followId: "pair" }, grant);
    assert.equal(session.state.follow, null);
    finishHeartbeat();
    await Promise.all([heartbeat, stop]);
    assert.deepEqual(commands.at(-1), { action: "follow", request: { lease_id: "live-lease", action: "stop", sequence: 2, follow_id: "pair" } });
    assert.ok(views.slice(startedStopping).every(({ follow }) => follow === null));
  } finally { await session.leave(); }
});

test("accepted follow expires locally with the target or the lease, whichever expires first", { timeout: 1000 }, async (t) => {
  let viewHadFollow = false;
  const expired = Promise.withResolvers();
  const position = { x: 960, y: 2048, dir: "up" };
  const peer = { id: "room-peer", nickname: "校园同学", x: 31, y: 64, direction: "up", hidden: false };
  const session = openLivePresence({ path: room, getPosition: () => position, pointAllowed: () => true, update(view) {
    if (viewHadFollow && !view.follow) expired.resolve(view);
    viewHadFollow ||= Boolean(view.follow);
  } });
  let hidden = true, accepted = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = url.split("/").at(-1);
    if (action === "visibility") hidden = JSON.parse(options.body).request.hidden;
    if (action === "follow") {
      assert.deepEqual(JSON.parse(options.body).request, { lease_id: "lease", action: "accept", sequence: 1, follow_id: "pair" });
      accepted = true;
    }
    return reply({ lease_id: "lease", hidden, ttl_ms: accepted ? 100 : 12000, players: [peer],
      follow: { id: "pair", peer_id: peer.id, state: accepted ? "leading" : "incoming", ttl_ms: 2750 } });
  });
  try {
    await session.action("join", {}, grant);
    await session.action("visibility", { visible: true }, grant);
    assert.equal(session.state.follow.state, "incoming");
    await session.action("follow", { verb: "accept", followId: "pair" }, grant);
    assert.equal(session.state.follow.state, "leading");
    assert.equal((await expired.promise).follow, null);
    assert.equal(session.state.joinedPresence, true);
  } finally { await session.leave(); }
});

test("a rate-limited invite retries one identical lease and sequence", { timeout: 4000 }, async (t) => {
  const attempts = [];
  const peer = { id: "anonymous-peer", nickname: "校园同学", x: 31, y: 64, direction: "up", hidden: false };
  const session = openLivePresence({ path: room, getPosition: () => ({ x: 960, y: 2048, dir: "up" }),
    pointAllowed: () => true, update: () => {} });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = url.split("/").at(-1);
    if (action === "follow") {
      attempts.push(JSON.parse(options.body).request);
      if (attempts.length === 1) return new Response("{}", { status: 429 });
    }
    return reply({ lease_id: "lease", hidden: action === "join", ttl_ms: 12000, players: [peer],
      ...(action === "follow" && { follow: { id: "pair", peer_id: peer.id, state: "outgoing", ttl_ms: 12000 } }) });
  });
  try {
    await session.action("join", {}, grant);
    await session.action("visibility", { visible: true }, grant);
    const result = await session.action("follow", { verb: "invite", peerId: peer.id }, grant);
    assert.equal(result.follow.state, "outgoing");
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[1], attempts[0]);
  } finally { await session.leave(); }
});

test("follow steering walks around collision, stops nearby, and clears an unusable destination", () => {
  const world = { width: 260, height: 220, tileSize: 32 };
  const stand = ({ x, y }) => x > 6 && x < 254 && y > 6 && y < 214 && !(x >= 110 && x <= 135 && y < 144);
  const steering = createCampusFollowSteering(world, stand);
  const person = { x: 93, y: 109 };
  const leader = { x: 160, y: 109 };
  let wentAround = false;
  for (let now = 0; now < 10000; now += 16) {
    const move = steering.step(person, leader, now);
    if (!move) continue;
    const next = { x: person.x + move.x * 3, y: person.y + move.y * 3 };
    if (stand({ x: next.x, y: person.y })) person.x = next.x;
    if (stand({ x: person.x, y: next.y })) person.y = next.y;
    assert.ok(stand(person));
    wentAround ||= person.y >= 144;
  }
  assert.ok(wentAround);
  assert.ok(Math.hypot(person.x - leader.x, person.y - leader.y) < 39);
  assert.deepEqual(steering.step(person, leader, 10000), { x: 0, y: 0 });
  assert.equal(steering.step(person, { x: 125, y: 90 }, 10016), null);
});

test("the same account's replacement grant cannot operate the previous Web visit", async (t) => {
  const calls = [], expired = [];
  const replacement = { principal, challenge: "replacement-challenge" };
  let activeGrant = grant;
  const session = openLivePresence({ path: room, getPosition: () => ({ x: 960, y: 2048, dir: "up" }),
    pointAllowed: () => true, update: () => {}, onExpired: (scope) => expired.push(scope) });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const action = url.split("/").at(-1);
    const data = JSON.parse(options.body);
    calls.push({ action, ...data });
    if (data.expected_challenge_id !== activeGrant.challenge) return new Response("{}", { status: 401 });
    return reply({ lease_id: activeGrant.challenge, hidden: true, players: [] });
  });
  try {
    await session.action("join", {}, grant);
    activeGrant = replacement;
    await assert.rejects(session.action("visibility", { visible: true }, grant), /过期/);
    assert.deepEqual(expired, [grant]);
    assert.equal(session.state.joinedPresence, false);
    await session.action("join", {}, replacement);
    assert.deepEqual(calls.map((call) => [call.action, call.expected_challenge_id]), [
      ["join", grant.challenge], ["visibility", grant.challenge], ["leave", grant.challenge],
      ["join", replacement.challenge],
    ]);
    assert.notEqual(calls[0].request.visit_id, calls[3].request.visit_id);
    assert.equal(session.state.joinedPresence, true);
  } finally {
    await session.leave();
  }
});
