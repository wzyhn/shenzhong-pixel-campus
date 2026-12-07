import { canWalkSegment } from "./pixel-model.mjs";
import { findCampusPath } from "./pixel-peer-layer.mjs";

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function distanceFromLine(point, start, end) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  if (!length) return distance(point, start);
  const along = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / length));
  return Math.hypot(point.x - start.x - dx * along, point.y - start.y - dy * along);
}

export function createLandmarkGuide(world, place, canStand) {
  const destination = place.landing;
  const arrivalRadius = Math.min(22, world.tileSize * 0.68);
  let trail, previous, cursor = 1, updatedAt = -Infinity, plannedAt = -Infinity;
  let awaitingPlan = false;

  return {
    place,
    update(point, now) {
      if (!point || !destination || !canStand(point) || !canStand(destination)) return { state: "unreachable" };
      if (distance(point, destination) <= arrivalRadius && canWalkSegment(point, destination, canStand)) {
        return { state: "arrived" };
      }
      if (previous && ((!awaitingPlan && distance(point, previous) < 5) || now - updatedAt < 140)) return null;
      previous = point;
      updatedAt = now;
      while (trail && cursor < trail.length - 1 && distance(point, trail[cursor]) <= 9) cursor++;
      const start = trail?.[cursor - 1], next = trail?.[cursor];
      const stillOnRoute = next && distanceFromLine(point, start, next) <= world.tileSize * 0.75 &&
        canWalkSegment(point, next, canStand);
      if (!stillOnRoute) {
        // Preserve a responsive input loop when several samples report the same detour.
        if (now - plannedAt < 350) {
          awaitingPlan = true;
          return { state: "guiding", trail: trail.slice(cursor - 1) };
        }
        trail = findCampusPath(world, point, destination, canStand);
        cursor = 1;
        plannedAt = now;
        if (!trail) return { state: "unreachable" };
      }
      awaitingPlan = false;
      return { state: "guiding", trail: [point, ...trail.slice(cursor)] };
    },
  };
}
