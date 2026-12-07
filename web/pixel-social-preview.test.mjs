import assert from "node:assert/strict";
import test from "node:test";
import { createPixelPreviewRooms, newPixelPreviewCredentials, parsePixelPreviewCredentials } from "../scripts/pixel-social-preview.mjs";
import { fixtureScene } from "./pixel-fixture.mjs";
import { findCampusPath } from "./pixel-peer-layer.mjs";
import { campusChannelAccess } from "./pixel-social-model.mjs";

test("web live sessions require an authenticated reader and explicit write entitlement", () => {
  const channel = { mode: "live", chat: true, presence: true };
  const viewer = { id: "p1", nickname: "校友" };
  assert.deepEqual(campusChannelAccess(channel), { viewer: null, read: false, write: false, presence: false });
  assert.deepEqual(campusChannelAccess({ ...channel, viewer }), { viewer, read: true, write: false, presence: true });
  assert.equal(campusChannelAccess({ ...channel, viewer, can_send: true }).write, true);
  assert.equal(campusChannelAccess({ ...channel, viewer: { ...viewer, can_send: false }, can_send: true }).write, false);
  assert.equal(campusChannelAccess({ ...channel, viewer, can_read: false, can_send: true }).write, false);
  assert.equal(campusChannelAccess({ ...channel, mode: "preview" }).read, true);
});

test("two actual test sessions share a room and never disclose hidden positions", () => {
  let tick = 1000;
  const creds = newPixelPreviewCredentials();
  const rooms = createPixelPreviewRooms({ identities: parsePixelPreviewCredentials(creds), now: () => tick });
  const scene = fixtureScene;
  const post = (cookie, action, body = {}, campus = scene) => rooms.request(campus, "POST", { cookie }, { action, ...body });
  const view = (cookie, campus = scene) => rooms.request(campus, "GET", { cookie }).body;
  const first = post("", "signin", { code: creds[0].code }).cookie.split(";")[0];
  tick += 500;
  const second = post("", "signin", { code: creds[1].code }).cookie.split(";")[0];
  post(first, "heartbeat", { tab: "one", point: scene.spawn });
  post(first, "heartbeat", { tab: "two", point: scene.spawn });
  post(second, "heartbeat", { tab: "three", point: scene.spawn });
  assert.equal(view("").peers.length, 2);
  assert.equal(view(first).peers.every((peer) => !peer.point), true);
  post(second, "visibility", { visible: true });
  post(second, "heartbeat", { tab: "three", point: scene.spawn });
  assert.equal(view(first).peers.find((peer) => peer.id === creds[1].id).point.x, scene.spawn.x);
  post(second, "leave", { tab: "three" });
  post(second, "heartbeat", { tab: "three", point: scene.spawn });
  assert.equal(view(first).peers.some((peer) => peer.id === creds[1].id), false);
  post(second, "heartbeat", { tab: "resumed", point: scene.spawn });
  assert.equal(view(first).peers.find((peer) => peer.id === creds[1].id).point.x, scene.spawn.x);
  post(second, "react", { emoji: "🍜" });
  assert.equal(view(first).events[0].emoji, "🍜");
  post(second, "visibility", { visible: false });
  assert.equal(view(first).peers.find((peer) => peer.id === creds[1].id).point, undefined);
  assert.equal(view(first).events.length, 0);
  assert.equal(view("", { ...scene, id: "other-campus" }).peers.length, 0);
  tick += 19000;
  assert.equal(view(first).peers.length, 0);
});

test("only the confirmed send is shown and actions enforce scoped ownership", () => {
  let tick = 1000;
  const creds = newPixelPreviewCredentials();
  const rooms = createPixelPreviewRooms({ identities: parsePixelPreviewCredentials(creds), now: () => tick });
  const post = (cookie, action, data = {}) => rooms.request(fixtureScene, "POST", { cookie }, { action, ...data });
  const read = (cookie = "") => rooms.request(fixtureScene, "GET", { cookie }).body;
  const first = post("", "signin", { code: creds[0].code }).cookie.split(";")[0];
  tick += 500;
  const second = post("", "signin", { code: creds[1].code }).cookie.split(";")[0];
  assert.throws(() => post("", "send", { text: "图书馆见", operationId: "test" }), { status: 401 });
  assert.throws(() => post(first, "send", { text: "未进入联调白名单", operationId: "test" }), { status: 422 });
  const action = { text: "图书馆见", operationId: "test" };
  const sent = post(first, "send", action).body;
  const id = sent.messages[0].id;
  assert.equal(post(first, "send", action).body.messages.length, 1);
  assert.throws(() => post(first, "send", { ...action, text: "你好" }), { status: 409 });
  assert.equal(read(second).messages[0].text, "图书馆见");
  assert.equal(read().messages[0].own, false);
  assert.throws(() => post(second, "revoke", { messageId: id }), { status: 403 });
  post(second, "report", { messageId: id, reason: "spam" });
  post(second, "block", { author: creds[0].id });
  assert.equal(read(second).messages.length, 0);
  post(first, "revoke", { messageId: id });
  assert.equal(read().messages.length, 0);
  assert.equal(post(first, "send", action).body.messages.length, 0);
});

test("find-classmate routes must actually connect on walkable ground", () => {
  const world = { width: 160, height: 120, tileSize: 24 };
  const from = { x: 20, y: 48 }, to = { x: 140, y: 46 };
  const denied = ({ x }) => x < 67 || x > 91;
  assert.equal(findCampusPath(world, from, to, denied), null);
  const open = ({ x, y }) => denied({ x }) || y > 70;
  const route = findCampusPath(world, from, to, open);
  assert.deepEqual(route[0], from);
  assert.deepEqual(route.at(-1), to);
  assert.ok(route.some(({ y }) => y > 70));
});
