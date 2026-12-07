import { validPosition } from "./pixel-social-model.mjs";
import { canWalkSegment } from "./pixel-model.mjs";

function stageActors(snapshot, self) {
  if (!snapshot) return [];
  const peers = snapshot.peers.filter((user) => user.id !== snapshot.viewer?.id && user.point);
  const nickname = snapshot.mode === "live" ? snapshot.presenceNickname : snapshot.viewer?.nickname;
  return self && snapshot.viewer && nickname
    ? [...peers, { id: snapshot.viewer.id, nickname, self: true, point: self }] : peers;
}

function shortLabel(text, limit) { return Array.from(text || "").slice(0, limit).join(""); }

function lastAuthored(list, id, after) {
  for (let i = list.length - 1; i >= 0 && list[i].at > after; i--) {
    if (list[i].author.id === id) return list[i];
  }
  return null;
}

export function paintActorLabels(ctx, view, snapshot, self) {
  const actors = stageActors(snapshot, self);
  const regions = [];
  const { a, d, e, f } = ctx.getTransform();
  const time = Date.now();
  for (const actor of actors) {
    const x = (actor.point.x - view.x) * view.zoom, y = (actor.point.y - view.y) * view.zoom - 25 * view.zoom;
    if (x < 12 || x > view.w - 12 || y < 24 || y > view.h) continue;
    const reaction = lastAuthored(snapshot.events, actor.id, time - 6600);
    const chat = lastAuthored(snapshot.messages, actor.id, time - 6000);
    const name = shortLabel(actor.nickname, 18);
    const speech = shortLabel(reaction?.emoji || chat?.text, 18);
    const label = (text, top, shade, color) => {
      const width = Math.ceil(ctx.measureText(text).width) + 12;
      ctx.fillStyle = shade;
      ctx.fillRect(x - width / 2, top - 15, width, 21);
      ctx.fillStyle = color;
      ctx.fillText(text, x, top);
      regions.push([(a * (x - width / 2) + e) / ctx.canvas.width, (d * (top - 15) + f) / ctx.canvas.height,
        (a * (x + width / 2) + e) / ctx.canvas.width, (d * (top + 6) + f) / ctx.canvas.height]);
    };
    ctx.save();
    ctx.font = "600 12px system-ui,sans-serif";
    ctx.textAlign = "center";
    label(name, y - 2, "#142c26db", actor.self ? "#fefcf7" : "#bdebd9");
    if (speech) {
      ctx.font = "13px system-ui,sans-serif";
      label(speech, y - 27, "#f8fcf6f2", "#14312a");
    }
    ctx.restore();
  }
  return regions;
}

export function connectB401PeerLayer(child, runtime, onView) {
  const overlay = child.PPPresence;
  if (!overlay) return null;
  const previous = { drawWorld: overlay.drawWorld, drawLabels: overlay.drawLabels };
  let snapshot, guide;
  let regions = [];
  overlay.drawWorld = function(ctx, actor, drawSelf, selfY, left, top, width, height) {
    paintGuidePath(ctx, guide);
    if (!snapshot) return drawSelf();
    const peers = snapshot.peers.filter((peer) => peer.id !== snapshot.viewer?.id && peer.point &&
      peer.point.x >= left - 30 && peer.point.x <= left + width + 30 &&
      peer.point.y >= top - 30 && peer.point.y <= top + height + 30).sort((a, b) => a.point.y - b.point.y);
    let drewSelf = false;
    for (const { point } of peers) {
      if (!drewSelf && point.y > selfY * 32) { drawSelf(); drewSelf = true; }
      actor(point.x, point.y, point.dir, 0, false);
    }
    if (!drewSelf) drawSelf();
  };
  overlay.drawLabels = function(ctx, view) {
    regions = [];
    onView?.(view);
    if (!snapshot || child.__paperCaptureRequested) return;
    const self = runtime.state();
    regions = paintActorLabels(ctx, view, snapshot, { x: self.x * 32, y: self.y * 32 });
  };
  return {
    update(next) { snapshot = next; },
    setGuide(next) { guide = next; },
    labels: () => regions,
    stop() { Object.assign(overlay, previous); snapshot = null; },
  };
}

export function paintGuidePath(ctx, points) {
  if (!points || points.length < 2) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#154438";
  ctx.stroke();
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#e7fbdc";
  ctx.stroke();
  ctx.restore();
}

export function findCampusPath(world, from, to, stand) {
  if (!validPosition(from, world) || !validPosition(to, world) || !stand(from) || !stand(to)) return null;
  if (canWalkSegment(from, to, stand)) return [from, to];
  const step = Math.min(12, Math.max(5, Math.floor(world.tileSize / 3)));
  const columns = Math.floor(world.width / step) + 1;
  const rows = Math.floor(world.height / step) + 1;
  if (columns * rows > 160_000) return null;
  const size = columns * rows;
  const point = (index) => ({ x: index % columns * step, y: Math.floor(index / columns) * step });
  function adjacent(target) {
    const x = Math.round(target.x / step), y = Math.round(target.y / step), result = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const col = x + dx, row = y + dy;
      if (col < 0 || row < 0 || col >= columns || row >= rows) continue;
      const index = row * columns + col;
      const candidate = point(index);
      if (canWalkSegment(target, candidate, stand)) result.push(index);
    }
    return result;
  }
  const goals = new Set(adjacent(to));
  const parent = new Int32Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  for (const index of adjacent(from)) {
    parent[index] = index;
    queue[tail++] = index;
  }
  while (head < tail) {
    const index = queue[head++], current = point(index);
    if (goals.has(index)) {
      const path = [to, current];
      let cursor = index;
      while (parent[cursor] !== cursor) {
        cursor = parent[cursor];
        path.push(point(cursor));
      }
      path.push(from);
      path.reverse();
      return path.filter((p, i) => {
        if (!i || i === path.length - 1) return true;
        const before = path[i - 1], after = path[i + 1];
        return (p.x - before.x) * (after.y - p.y) !== (p.y - before.y) * (after.x - p.x);
      });
    }
    for (const [dx, dy] of [[1,0], [0,1], [-1,0], [0,-1]]) {
      const col = index % columns + dx, row = Math.floor(index / columns) + dy;
      if (col < 0 || row < 0 || col >= columns || row >= rows) continue;
      const next = row * columns + col, neighbor = point(next);
      if (parent[next] !== -1 || !canWalkSegment(current, neighbor, stand)) continue;
      parent[next] = index;
      queue[tail++] = next;
    }
  }
  return null;
}

const stopped = Object.freeze({ x: 0, y: 0 });
const distance = (from, to) => Math.hypot(to.x - from.x, to.y - from.y);

export function createCampusFollowSteering(world, stand) {
  const trailingGap = world.tileSize * 1.125;
  let targetAtPlan, waypoints = [], planAfter = 0;

  function clear() {
    targetAtPlan = undefined;
    waypoints = [];
    planAfter = 0;
  }

  function vector(from, to, gap) {
    const length = distance(from, to);
    const available = length - gap;
    if (available <= 2) return stopped;
    const strength = Math.min(1, available / 23);
    return { x: (to.x - from.x) * strength / length, y: (to.y - from.y) * strength / length };
  }

  return {
    clear,
    step(from, target, now) {
      if (!validPosition(from, world) || !validPosition(target, world) || !stand(from) || !stand(target)) {
        clear();
        return null;
      }
      if (canWalkSegment(from, target, stand)) {
        clear();
        return vector(from, target, trailingGap);
      }
      if (now >= planAfter && (!targetAtPlan || !waypoints.length || distance(targetAtPlan, target) >= 12)) {
        waypoints = findCampusPath(world, from, target, stand)?.slice(1) || [];
        targetAtPlan = target;
        planAfter = now + 500;
      }
      while (waypoints.length && distance(from, waypoints[0]) <= 2) waypoints.shift();
      const next = waypoints[0];
      if (next && canWalkSegment(from, next, stand)) return vector(from, next, 0);
      waypoints = [];
      return null;
    },
  };
}
