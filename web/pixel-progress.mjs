import { sceneKey } from "./pixel-model.mjs";

const directions = new Set(["up", "down", "left", "right"]);

export function campusPoseKey(campus, draft, owner) {
  if (!sceneKey(campus) || (owner !== null && (typeof owner !== "string" || !owner))) return "";
  return ["compass-pixel-pose-v1", draft ? "draft" : "public", campus,
    owner === null ? "visitor" : "account:" + encodeURIComponent(owner)].join(":");
}

function mapVersion(scene) {
  return [scene.engine, scene.assetSet || "", scene.world.width, scene.world.height, scene.world.tileSize].join(":");
}

export function encodeCampusPose(scene, pose) {
  const { x, y, dir, zoom } = pose;
  return JSON.stringify({ map: mapVersion(scene), x, y, dir, zoom });
}

export function decodeCampusPose(scene, raw, canStand) {
  let saved;
  try { saved = JSON.parse(raw || "null"); } catch { return null; }
  if (!saved || saved.map !== mapVersion(scene) || ![saved.x, saved.y, saved.zoom].every(Number.isFinite) ||
      !directions.has(saved.dir) || saved.x < 0 || saved.x > scene.world.width || saved.y < 0 || saved.y > scene.world.height) return null;
  const [minimum, maximum] = scene.engine === "b401" ? [1, 2.6] : [0.8, 2.3];
  if (saved.zoom < minimum || saved.zoom > maximum || !canStand(saved)) return null;
  return { x: saved.x, y: saved.y, dir: saved.dir, zoom: saved.zoom };
}
