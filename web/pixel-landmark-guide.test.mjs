import assert from "node:assert/strict";
import test from "node:test";
import { canWalkSegment } from "./pixel-model.mjs";
import { createLandmarkGuide } from "./pixel-landmark-guide.mjs";

const world = { width: 240, height: 240, tileSize: 24 };
const from = { x: 36, y: 120 };
const destination = { x: 156, y: 120 };
const place = { id: "library", landing: destination };
const stand = ({ x, y }) => x >= 0 && y >= 0 && x <= world.width && y <= world.height &&
  (x < 74 || x > 116 || y < 60);

test("landmark guidance detours around a wall and confirms arrival from the walkable side", () => {
  const guide = createLandmarkGuide(world, place, stand);
  const first = guide.update(from, 0);
  assert.equal(first.state, "guiding");
  assert.ok(first.trail.some(({ y }) => y < 60));
  assert.deepEqual(first.trail[0], from);
  assert.deepEqual(first.trail.at(-1), destination);
  assert.ok(first.trail.slice(1).every((point, index) => canWalkSegment(first.trail[index], point, stand)));
  assert.equal(guide.update({ x: 146, y: 120 }, 800).state, "arrived");
});

test("a turn off the route is recalculated even when the player stops while waiting", () => {
  const guide = createLandmarkGuide(world, place, stand);
  guide.update(from, 0);
  const detour = { x: 32, y: 195 };
  const waiting = guide.update(detour, 190);
  assert.equal(waiting.state, "guiding");
  assert.notDeepEqual(waiting.trail[0], detour);
  assert.ok(waiting.trail.slice(1).every((point, index) => canWalkSegment(waiting.trail[index], point, stand)));
  const rerouted = guide.update(detour, 550);
  assert.equal(rerouted.state, "guiding");
  assert.deepEqual(rerouted.trail[0], detour);
  assert.ok(rerouted.trail.slice(1).every((point, index) => canWalkSegment(rerouted.trail[index], point, stand)));
});

test("places outside the walkable network cannot start a guide", () => {
  const blocked = (point) => stand(point) && (point.x < 50 || point.x > 140);
  assert.equal(createLandmarkGuide(world, place, blocked).update(from, 0).state, "unreachable");
});
