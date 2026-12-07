import assert from "node:assert/strict";
import test from "node:test";
import { touchState, walkVector } from "./pixel-input.mjs";

test("floating input follows the initial contact and has slower gradual control", () => {
  assert.deepEqual(walkVector(5, 4), { x: 0, y: 0 });
  assert.ok(walkVector(22, 0).x < walkVector(76, 0).x);
  assert.equal(walkVector(108, 0).x, 1);
  assert.ok(Math.abs(Math.hypot(...Object.values(walkVector(200, 200))) - 1) < 1e-10);
  const actions = [];
  const gestures = touchState({ move: (...args) => actions.push(args), show: (point) => actions.push(point),
    getZoom: () => 1, setZoom: () => {}, min: 1, max: 3 });
  gestures.down({ id: 7, x: 162, y: 584 }, true);
  assert.deepEqual(actions[0], { id: 7, x: 162, y: 584 });
  gestures.update({ id: 7, x: 204, y: 580 });
  assert.ok(actions[1][0] > 0);
  gestures.end(7);
  assert.deepEqual(actions.slice(-2), [[0, 0], null]);
});

test("a pinch cancels walking and a leftover finger cannot restart it", () => {
  const movement = [], zoom = [];
  const state = touchState({ move: (x, y) => movement.push([x, y]), show() {}, getZoom: () => 1.2,
    setZoom: (value) => zoom.push(value), min: 1, max: 2.6 });
  state.down({ id: 1, x: 85, y: 501 }, true);
  state.update({ id: 1, x: 156, y: 501 });
  state.down({ id: 2, x: 206, y: 501 }, false);
  assert.deepEqual(movement.at(-1), [0, 0]);
  state.update({ id: 2, x: 246, y: 501 });
  assert.ok(zoom.at(-1) > 1.2);
  state.end(2);
  state.update({ id: 1, x: 205, y: 501 });
  assert.deepEqual(movement.at(-1), [0, 0]);
  state.end(1);
  state.down({ id: 3, x: 104, y: 529 }, true);
  state.update({ id: 3, x: 152, y: 529 });
  assert.ok(movement.at(-1)[0] > 0);
  assert.deepEqual(state.clear(), [3]);
  assert.deepEqual(movement.at(-1), [0, 0]);
});
