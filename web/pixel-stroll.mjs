import { canWalkSegment } from "./pixel-model.mjs";

const deepCampus = "shenzhou-changjiang-east-road";
const deepCheckInStops = new Set(["southwest-gate", "wenrui-garden", "library"]);
const campusCalendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });

export function strollStops(scene, route) {
  if (scene?.capabilities?.stroll !== "public" || route?.status !== "active") return [];
  const stops = route.stops.map((id) => scene.features.find((item) =>
    item.id === id && item.kind === "place" && item.status === "active" && item.landing));
  return stops.every(Boolean) ? stops : [];
}

export function atStrollStop(place, point) {
  return Boolean(point && Math.hypot(point.x - place.landing.x, point.y - place.landing.y) <=
    (place.interactionRadius || 40));
}

export function walkedIntoStop(stops, before, after, tileSize, canStand) {
  if (!before || !after || !canStand) return null;
  const distance = Math.hypot(after.x - before.x, after.y - before.y);
  if (!distance || distance > tileSize * 1.5) return null;
  return stops.find((stop) => canCheckInAtStop(stop, after, canStand) &&
    !canCheckInAtStop(stop, before, canStand)) || null;
}

function stopKey(stop) {
  return JSON.stringify([stop.landing.x, stop.landing.y, stop.interactionRadius || 40]);
}

export function restoreStroll(stops, saved) {
  return stops.filter((stop) => saved?.[stop.id] === stopKey(stop)).map((stop) => stop.id);
}

export function saveStroll(stops, visited) {
  return Object.fromEntries(stops.filter((stop) => visited.includes(stop.id)).map((stop) => [stop.id, stopKey(stop)]));
}
export function strollCheckInStops(scene) {
  if (scene?.id !== deepCampus || scene.engine !== "b401") return [];
  return strollStops(scene, scene.routes.find(({ id }) => id === "shenzhong-stroll"))
    .filter(({ id }) => deepCheckInStops.has(id));
}

export function canCheckInAtStop(stop, point, canStand) {
  return Boolean(stop && atStrollStop(stop, point) && canWalkSegment(point, stop.landing, canStand));
}

export function campusCheckInDate(now = Date.now()) {
  return campusCalendar.format(now);
}

export function strollCheckInKey(campus, owner, stop) {
  return ["compass-pixel-check-in-v1", campus, encodeURIComponent(owner), stop].join(":");
}
