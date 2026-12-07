import { sceneError, sceneKey } from "./pixel-model.mjs";
import { compassPixelCampusID } from "./pixel-compass-ingress.mjs";

// Each record is reviewed for one pixel anchor. Another gate or shared place
// may reuse a POI ID only through its own reviewed record.
const compassPlaces = [
  {
    poiId: "shenzhou-southwest-gate",
    schoolId: "hs-f26dd337e0",
    campusId: compassPixelCampusID,
    placeId: "southwest-gate",
    mapCampusId: compassPixelCampusID,
    mapPlaceId: "southwest-gate",
    accuracy: "approximate",
    observedAt: "2026-11-23",
    evidenceVersion: 1,
    source: "https://www.hbszzx.com/newsinfo/9079233.html",
  },
  ...["field", "main-teaching", "east-teaching", "zhigu-garden", "basketball", "canteen", "library",
    "red-century-square", "wenrui-garden"].map((placeId) => ({
    poiId: "shenzhou-" + placeId,
    schoolId: "hs-f26dd337e0",
    campusId: compassPixelCampusID,
    placeId,
    mapCampusId: compassPixelCampusID,
    mapPlaceId: placeId,
    accuracy: "approximate",
  })),
];

export function reviewedCompassPlace(scene, feature) {
  if (!feature?.real) return undefined;
  return compassPlaces.find((approved) => approved.poiId === feature.real.poiId &&
    approved.schoolId === scene.schoolId && approved.campusId === scene.id &&
    approved.placeId === feature.id &&
    (approved.accuracy === "verified" || feature.real.accuracy === approved.accuracy));
}

function candidateCompassPlace(scene, feature) {
  if (feature.real) return reviewedCompassPlace(scene, feature);
  return compassPlaces.find((approved) => approved.schoolId === scene.schoolId && approved.campusId === scene.id &&
    approved.placeId === feature.id);
}

export function coldCompassMapURL(slug, placeId) {
  const home = "/pages/index/index";
  if (slug !== "shenzhong") return home;
  const query = new URLSearchParams({ campus: compassPixelCampusID });
  const binding = compassPlaces.find((entry) => entry.campusId === compassPixelCampusID && entry.placeId === placeId);
  if (binding) query.set("place", binding.mapPlaceId);
  query.set("view", "map");
  return home + "?" + query;
}

export function verifyCompassPlaceBindings(scene) {
  for (const feature of scene.features) {
    if (feature.status === "active" && feature.real && !reviewedCompassPlace(scene, feature)) {
      throw sceneError("此地点的真实 POI 归属或关联精度尚未核验：" + feature.name + "（" + feature.real.poiId + "）");
    }
  }
}

export function publicCompassPlaceBindings(scene) {
  return {
    ...scene,
    features: scene.features.map((feature) => {
      if (!feature.real || reviewedCompassPlace(scene, feature)) return feature;
      const { real, ...unlinked } = feature;
      return unlinked;
    }),
  };
}

export function readCompassPlaceFacts(value) {
  const text = (entry, max) => typeof entry === "string" && Boolean(entry.trim()) && entry.length <= max;
  const source = (entry) => {
    if (!text(entry?.title, 56) || !text(entry?.url, 300)) return false;
    try {
      const url = new URL(entry.url);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch { return false; }
  };
  if (value?.schema !== 1 || !/^[a-f0-9]{64}$/.test(value.sourceSha256) || !Array.isArray(value.places) ||
      value.places.length > 1200 || value.places.some((place) =>
        !place || ![place.campusId, place.poiId, place.placeId].every(sceneKey) ||
        !text(place.mapName, 80) || !["estimated", "verified"].includes(place.positionStatus) ||
        (place.mapLabel !== undefined && !text(place.mapLabel, 80)) ||
        (place.description !== undefined && !text(place.description, 180)) ||
        (place.positionStatus === "estimated" && (!Number.isFinite(place.uncertaintyM) || place.uncertaintyM <= 0)) ||
        (place.tabs !== undefined && (!Array.isArray(place.tabs) || place.tabs.length > 2 ||
          new Set(place.tabs).size !== place.tabs.length || place.tabs.some((tab) => !["guide", "talk"].includes(tab)))) ||
        !Array.isArray(place.sources) || !place.sources.length || place.sources.length > 8 || !place.sources.every(source))) {
    throw sceneError("Compass 地点资料格式无效");
  }
  const key = ({ campusId, poiId, placeId }) => [campusId, poiId, placeId].join(":");
  const places = new Map(value.places.map((place) => [key(place), place]));
  if (places.size !== value.places.length) throw sceneError("Compass 公开地点资料重复");
  return {
    sourceSha256: value.sourceSha256,
    get(campusId, poiId, placeId) { return places.get(key({ campusId, poiId, placeId })); },
  };
}

export function projectCompassPlaceFacts(record, catalogue) {
  if (!catalogue) return record;
  const places = {};
  let linked = false;
  const features = record.scene.features.map((feature) => {
    const binding = feature.kind === "place" && feature.status === "active" && candidateCompassPlace(record.scene, feature);
    const facts = binding && catalogue.get(binding.mapCampusId, binding.poiId, binding.mapPlaceId);
    if (!facts || (facts.positionStatus === "verified" && binding.accuracy !== "verified")) return feature;
    const { mapName, mapLabel, positionStatus, uncertaintyM, description, tabs } = facts;
    places[feature.id] = {
      mapName, ...(mapLabel && { mapLabel }), positionStatus, ...(positionStatus === "estimated" && { uncertaintyM }),
      ...(description && { description }), ...(tabs?.length && { tabs: [...tabs] }),
      sources: facts.sources.map(({ title, url }) => ({ title, url })),
    };
    if (feature.real) return feature;
    linked = true;
    return { ...feature, real: { poiId: binding.poiId, accuracy: binding.accuracy } };
  });
  if (!Object.keys(places).length) return record;
  return {
    ...record, ...(linked && { scene: { ...record.scene, features } }),
    placeFacts: { sourceSha256: catalogue.sourceSha256, places },
  };
}
