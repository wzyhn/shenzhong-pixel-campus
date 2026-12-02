import assert from "node:assert/strict";
import test from "node:test";
import { campusPoseKey, decodeCampusPose, encodeCampusPose } from "./pixel-progress.mjs";

const scene = { id: "deepzhong", engine: "b401", assetSet: "authored-map", world: { width: 1984, height: 2176, tileSize: 32 } };
const pose = { x: 1344, y: 1824, zoom: 1.65, dir: "left" };

test("walking state uses separate guest, principal, campus and draft keys", () => {
  const key = (owner) => campusPoseKey(scene.id, false, owner);
  assert.equal(key(undefined), "");
  const scopes = [key(null), key("red"), key("blue"), campusPoseKey("another-campus", false, "red"), campusPoseKey(scene.id, true, "red")];
  assert.equal(new Set(scopes).size, scopes.length);
  assert.ok(scopes.every((scope) => scope.startsWith("compass-pixel-pose-v1:")));
});

test("position, direction and zoom are restored only on the same valid walkable scene", () => {
  const encoded = encodeCampusPose(scene, pose);
  assert.deepEqual(decodeCampusPose(scene, encoded, () => true), pose);
  assert.equal(decodeCampusPose(scene, encoded, () => false), null);
  assert.equal(decodeCampusPose(scene, JSON.stringify({ x: pose.x, y: pose.y, d: pose.dir, z: pose.zoom }), () => true), null);
  assert.equal(decodeCampusPose({ ...scene, assetSet: "other-release" }, encoded, () => true), null);
  assert.equal(decodeCampusPose(scene, encodeCampusPose(scene, { ...pose, x: 2200 }), () => true), null);
  assert.equal(decodeCampusPose(scene, encodeCampusPose(scene, { ...pose, zoom: 3.2 }), () => true), null);
});
