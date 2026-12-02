import assert from "node:assert/strict";
import test from "node:test";
import { nearbyPlace } from "./pixel-model.mjs";
import { atStrollStop, campusCheckInDate, canCheckInAtStop, restoreStroll, saveStroll, strollCheckInKey,
  strollCheckInStops, strollStops, walkedIntoStop } from "./pixel-stroll.mjs";

const gate = { id: "gate", kind: "place", status: "active", landing: { x: 100, y: 100 } };
const library = { ...gate, id: "library", landing: { x: 250, y: 100 }, interactionRadius: 32 };
const route = { id: "campus-stroll", stops: ["gate", "library"], status: "active" };
const scene = { features: [gate, library], capabilities: { stroll: "public" } };

test("only a continuous approach crosses into a stroll checkpoint", () => {
  const stops = strollStops(scene, route);
  const canStand = () => true;
  assert.equal(atStrollStop(gate, { x: 101, y: 100 }), true);
  assert.equal(walkedIntoStop(stops, { x: 146, y: 100 }, { x: 137, y: 100 }, 32, canStand), gate);
  assert.equal(walkedIntoStop(stops, null, gate.landing, 32, canStand), null);
  assert.equal(walkedIntoStop(stops, { x: 210, y: 100 }, gate.landing, 32, canStand), null);
  assert.equal(walkedIntoStop(stops, gate.landing, { x: 102, y: 100 }, 32, canStand), null);
});

test("nearby prompts and stroll credit respect a wall inside the interaction radius", () => {
  const canStand = ({ x, y }) => x <= 103 || x >= 112 || y > 117;
  const across = { x: 120, y: 100 };
  const throughOpening = { x: 106, y: 138 };
  assert.equal(nearbyPlace(scene, across, gate.id, canStand), null);
  assert.equal(walkedIntoStop([gate], { x: 146, y: 100 }, across, 32, canStand), null);
  assert.equal(nearbyPlace(scene, { x: 102, y: 100 }, "", canStand), gate);
  assert.equal(nearbyPlace(scene, { x: 90, y: 100 }, "", canStand), gate);
  assert.equal(nearbyPlace(scene, { x: 204, y: 100 }, library.id, canStand), null);
  assert.equal(walkedIntoStop([gate], across, throughOpening, 32, canStand), gate);
});

test("a revised route keeps only visits with the same valid checkpoint", () => {
  const progress = saveStroll([gate, library], ["library", "gate", "removed", "gate"]);
  const moved = { ...library, landing: { x: 240, y: 100 } };
  assert.deepEqual(restoreStroll([moved, { ...gate, name: "新称呼" }], progress), ["gate"]);
  assert.deepEqual(strollStops(scene, { ...route, status: "paused" }), []);
  assert.deepEqual(strollStops({ ...scene, features: [gate, { ...library, status: "archived" }] }, route), []);
  assert.deepEqual(strollStops({ ...scene, capabilities: { stroll: "preview" } }, route), []);
});

test("local check-in is limited to the three active Deepzhong stops and cannot cross a collision wall", () => {
  const west = { ...gate, id: "southwest-gate" };
  const garden = { ...gate, id: "wenrui-garden", landing: { x: 180, y: 100 } };
  const deepScene = { ...scene, id: "shenzhou-changjiang-east-road", engine: "b401",
    features: [west, garden, library, gate], routes: [{ ...route, id: "shenzhong-stroll", stops: [west.id, garden.id, library.id, gate.id] }] };
  assert.deepEqual(strollCheckInStops(deepScene).map(({ id }) => id), [west.id, garden.id, library.id]);
  assert.deepEqual(strollCheckInStops({ ...deepScene, id: "another-campus" }), []);
  assert.deepEqual(strollCheckInStops({ ...deepScene, capabilities: { stroll: "closed" } }), []);
  assert.equal(canCheckInAtStop(west, { x: 119, y: 100 }, ({ x }) => x <= 103 || x >= 112), false);
  assert.equal(canCheckInAtStop(west, { x: 103, y: 100 }, ({ x }) => x <= 103 || x >= 112), true);
  assert.equal(canCheckInAtStop(west, { x: 149, y: 100 }, () => true), false);
});

test("check-in day rolls over at campus midnight and storage keys keep visitors, accounts and campus apart", () => {
  assert.equal(campusCheckInDate(Date.parse("2026-12-01T15:59:59Z")), "2026-12-01");
  assert.equal(campusCheckInDate(Date.parse("2026-12-01T16:00:00Z")), "2026-12-02");
  assert.notEqual(strollCheckInKey("deep", "public:visitor", gate.id), strollCheckInKey("deep", "public:account:one", gate.id));
  assert.notEqual(strollCheckInKey("deep", "public:visitor", gate.id), strollCheckInKey("other", "public:visitor", gate.id));
  assert.notEqual(strollCheckInKey("deep", "public:visitor", gate.id), strollCheckInKey("deep", "draft:visitor", gate.id));
});
