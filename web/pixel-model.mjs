const key = /^[a-z0-9][a-z0-9-]{0,79}$/i;
const color = /^#[0-9a-f]{6}$/i;
const digest = /^[a-f0-9]{64}$/;
export const featureKinds = Object.freeze({
  place: "地点", building: "建筑", road: "道路", terrain: "地表",
  obstacle: "碰撞", occluder: "遮挡",
});
export const capabilityModes = ["closed", "preview", "public"];
export const capabilityKinds = ["walk", "camera", "stroll", "guide", "stories", "ratings", "chat", "presence"];

export function sceneKey(value) {
  return typeof value === "string" && key.test(value);
}

export function sceneError(message) {
  return Object.assign(new Error(message), { status: 422 });
}

function requireThat(value, message) {
  if (!value) throw sceneError(message);
}

function label(value, limit, field, empty = false) {
  requireThat(typeof value === "string" && value.trim() === value && value.length <= limit &&
    (empty || value.length > 0) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), field);
}

function numberIn(n, min, max) {
  return Number.isFinite(n) && n >= min && n <= max;
}

function pointIn(point, world) {
  return point && numberIn(point.x, 0, world.width) && numberIn(point.y, 0, world.height);
}

function only(object, fields, message) {
  requireThat(object && typeof object === "object" && !Array.isArray(object) &&
    Object.keys(object).every((field) => fields.includes(field)), message);
}

export function contains(points, { x, y }) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function featurePoint(feature) {
  return feature?.geometry?.points?.[0] || null;
}

function samePoint(a, b) {
  return a.x === b.x && a.y === b.y;
}

function signedArea(points) {
  return points.reduce((area, point, i) => {
    const next = points[(i + 1) % points.length];
    return area + point.x * next.y - next.x * point.y;
  }, 0);
}

function validateFeature(feature, world) {
  const tag = feature?.id || "未命名要素";
  only(feature, ["id", "kind", "name", "aliases", "category", "description", "geometry", "landing", "interactionRadius", "real", "source", "status", "fill"], tag + " 含未知字段");
  requireThat(sceneKey(feature.id) && Object.hasOwn(featureKinds, feature.kind), tag + " 类型或 ID 无效");
  requireThat(["active", "archived", "withdrawn"].includes(feature.status), tag + " 状态无效");
  label(feature.name, 100, tag + " 名称无效");
  if (feature.category != null) label(feature.category, 32, tag + " 分类无效");
  if (feature.description != null) label(feature.description, 600, tag + " 说明无效", true);
  if (feature.aliases != null) {
    requireThat(Array.isArray(feature.aliases) && feature.aliases.length <= 20 &&
      new Set(feature.aliases).size === feature.aliases.length, tag + " 别名无效");
    feature.aliases.forEach((name) => label(name, 40, tag + " 别名无效"));
  }
  if (feature.source != null) label(feature.source, 160, tag + " 来源无效", true);
  if (feature.fill != null) requireThat(color.test(feature.fill), tag + " 颜色无效");
  only(feature.geometry, ["type", "points"], tag + " 形状无效");
  const { type, points } = feature.geometry;
  requireThat(Array.isArray(points) && points.length <= 512 && points.every((point) => {
    only(point, ["x", "y"], tag + " 坐标无效");
    return pointIn(point, world);
  }), tag + " 坐标越界");
  if (feature.kind === "place") requireThat(type === "point" && points.length === 1, tag + " 需要一个标记位置");
  else if (feature.kind === "road") requireThat(type === "line" && points.length >= 2 &&
    points.every((point, i) => !i || !samePoint(point, points[i - 1])), tag + " 需要至少两个不同的道路点");
  else requireThat(type === "polygon" && points.length >= 3 && Math.abs(signedArea(points)) > 1, tag + " 需要有效的面");
  if (feature.landing != null) {
    only(feature.landing, ["x", "y"], tag + " 脚点无效");
    requireThat(feature.kind === "place" && pointIn(feature.landing, world), tag + " 脚点越界");
  }
  if (feature.interactionRadius != null) requireThat(feature.kind === "place" &&
    numberIn(feature.interactionRadius, 8, 240), tag + " 互动范围无效");
  if (feature.real != null) {
    only(feature.real, ["poiId", "accuracy"], tag + " 真实点位字段无效");
    requireThat(feature.kind === "place" && sceneKey(feature.real.poiId) &&
      ["approximate", "verified"].includes(feature.real.accuracy), tag + " 真实地点关联无效");
  }
}

export function isWalkable(scene, point, authoredCollision) {
  const radius = scene.world.footRadius ?? 6;
  const samples = [point, { x: point.x + radius, y: point.y }, { x: point.x - radius, y: point.y },
    { x: point.x, y: point.y + radius }, { x: point.x, y: point.y - radius }];
  if (!samples.every((sample) => pointIn(sample, scene.world))) return false;
  if (authoredCollision && !authoredCollision(point.x, point.y)) return false;
  return !scene.features.some(({ kind, status, geometry }) => kind === "obstacle" && status === "active" &&
    samples.some((sample) => contains(geometry.points, sample)));
}

export function canWalkSegment(from, to, stand) {
  if (!stand(from) || !stand(to)) return false;
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 4);
  for (let i = 1; i < steps; i++) {
    if (!stand({ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps })) return false;
  }
  return true;
}

export function nearbyPlace(scene, point, current, canStand) {
  if (!point || !canStand) return null;
  let nearest = null;
  let nearestDistance = Infinity;
  for (const item of scene.features) {
    if (item.kind !== "place" || item.status !== "active" || !item.landing) continue;
    const distance = Math.hypot(point.x - item.landing.x, point.y - item.landing.y);
    const wasActive = item.id === current;
    if (distance > (item.interactionRadius || 40) + (wasActive ? 8 : 0)) continue;
    if (!wasActive && distance >= nearestDistance) continue;
    if (!canWalkSegment(point, item.landing, canStand)) continue;
    if (wasActive) return item;
    nearest = item;
    nearestDistance = distance;
  }
  return nearest;
}

export function validateScene(scene) {
  only(scene, ["schema", "id", "schoolId", "slug", "name", "schoolName", "tier", "theme", "engine",
    "assetSet", "world", "spawn", "features", "routes", "capabilities", "credit"], "清单含未知字段");
  requireThat(scene.schema === 1 && [scene.id, scene.schoolId, scene.slug].every(sceneKey), "校区或清单版本无效");
  label(scene.name, 80, "校区名称无效");
  label(scene.schoolName, 100, "学校名称无效");
  requireThat(["information", "atlas", "playable"].includes(scene.tier) &&
    ["grid", "b401"].includes(scene.engine) && color.test(scene.theme), "校区能力或主题无效");
  only(scene.world, ["width", "height", "tileSize", "footRadius"], "画布参数无效");
  const { width, height, tileSize, footRadius } = scene.world;
  requireThat([width, height, tileSize].every(Number.isInteger) &&
    numberIn(width, 96, 16384) && numberIn(height, 96, 16384) &&
    numberIn(tileSize, 8, 128) && numberIn(footRadius, 1, 24), "画布尺寸无效");
  only(scene.spawn, ["x", "y"], "出生点无效");
  requireThat(pointIn(scene.spawn, scene.world), "出生点越界");
  if (scene.engine === "b401") requireThat(digest.test(scene.assetSet) && width === 1984 &&
    height === 2176 && tileSize === 32, "深中原画素材或尺寸不符");
  else requireThat(scene.assetSet == null || (typeof scene.assetSet === "string" && digest.test(scene.assetSet)),
    "底图必须使用已登记的素材指纹");
  if (scene.credit != null) label(scene.credit, 160, "署名无效");
  requireThat(Array.isArray(scene.features) && scene.features.length <= 1200, "要素表过大或缺失");
  const places = new Map(), ids = new Set();
  for (const feature of scene.features) {
    validateFeature(feature, scene.world);
    requireThat(!ids.has(feature.id), "重复要素：" + feature.id);
    ids.add(feature.id);
    if (feature.kind === "place" && feature.status === "active") places.set(feature.id, feature);
  }
  only(scene.capabilities, capabilityKinds, "包含未知产品能力");
  for (const mode of Object.values(scene.capabilities)) requireThat(capabilityModes.includes(mode), "产品开放状态无效");
  for (const feature of places.values()) {
    requireThat(!feature.landing || isWalkable(scene, feature.landing), "不可站立：" + feature.name);
  }
  requireThat(scene.tier !== "playable" || isWalkable(scene, scene.spawn), "出生点不可站立");
  requireThat(Array.isArray(scene.routes) && scene.routes.length <= 24, "路线表无效");
  const routes = new Set();
  for (const route of scene.routes) {
    only(route, ["id", "name", "status", "stops"], "路线字段无效");
    requireThat(sceneKey(route.id) && !routes.has(route.id) &&
      ["active", "paused"].includes(route.status), "重复或无效路线 ID");
    routes.add(route.id);
    label(route.name, 80, "路线名称无效");
    requireThat(Array.isArray(route.stops) && route.stops.length >= 2 && route.stops.length <= 12 &&
      new Set(route.stops).size === route.stops.length && route.stops.every(sceneKey), route.name + " 站点无效");
    if (route.status === "active") requireThat(scene.tier === "playable" &&
      route.stops.every((id) => places.get(id)?.landing), route.name + " 有停用或缺少脚点的站，请先暂停路线");
  }
  return scene;
}

export function publicScene(scene, withdrawn = []) {
  const blocked = new Set(withdrawn);
  const features = scene.features.filter((feature) => feature.status === "active" && !blocked.has(feature.id))
    .map(({ source, status, ...publicFeature }) => ({ ...publicFeature, status }));
  const active = new Set(features.map(({ id }) => id));
  const routes = scene.routes.filter((route) => route.status === "active" && route.stops.every((id) => active.has(id)));
  const capabilities = Object.fromEntries(Object.entries(scene.capabilities).filter(([, mode]) => mode === "public"));
  return { ...scene, features, routes, capabilities };
}

export function placesMatching(scene, query = "", category = "") {
  const text = query.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  return scene.features.filter((place) => place.kind === "place" && place.status === "active" &&
    (!category || place.category === category) &&
    (!text || [place.name, ...(place.aliases || [])].some((name) =>
      name.normalize("NFKC").toLocaleLowerCase("zh-CN").includes(text))));
}
// The workbench uses the same foot collision model as the player. A route is published
// only if each target is connected to the spawn on a sampled, traversable grid.
export function verifyWalkRoutes(scene, authoredCollision) {
  const active = scene.routes.filter((route) => route.status === "active");
  if (!active.length) return;
  const breaks = scene.features.filter((item) => item.kind === "obstacle" && item.status === "active");
  const checkScene = { ...scene, features: breaks };
  const stand = (x, y) => isWalkable(checkScene, { x, y }, authoredCollision);
  const step = Math.min(8, Math.max(3, Math.floor(scene.world.tileSize / 4)));
  const columns = Math.floor(scene.world.width / step) + 1;
  const rows = Math.floor(scene.world.height / step) + 1;
  const count = columns * rows;
  requireThat(count <= 520000, "场景过大，请拆分后再校验路线");
  const states = new Uint8Array(count);
  const queue = new Int32Array(count);
  let head = 0, tail = 0;
  const pointsNear = ({ x, y }) => {
    const xx = Math.round(x / step), yy = Math.round(y / step), items = [];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const col = xx + dx, row = yy + dy;
      if (col < 0 || row < 0 || col >= columns || row >= rows) continue;
      const tx = col * step, ty = row * step;
      if (stand(tx, ty) && stand((x + tx) / 2, (y + ty) / 2)) items.push(row * columns + col);
    }
    return items;
  };
  function add(index) {
    if (states[index]) return;
    states[index] = 1;
    queue[tail++] = index;
  }
  pointsNear(scene.spawn).forEach(add);
  while (head < tail) {
    const index = queue[head++];
    const col = index % columns, row = Math.floor(index / columns);
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const nc = col + dx, nr = row + dy;
      if (nc < 0 || nr < 0 || nc >= columns || nr >= rows) continue;
      const target = nr * columns + nc;
      if (!states[target] && stand(nc * step, nr * step) && stand((col + nc) * step / 2, (row + nr) * step / 2)) add(target);
    }
  }
  const lookup = new Map(scene.features.map((item) => [item.id, item]));
  for (const route of active) for (const id of route.stops) {
    const item = lookup.get(id);
    requireThat(item?.landing && pointsNear(item.landing).some((index) => states[index]),
      route.name + " 无法走到「" + (item?.name || id) + "」，请修改路网或暂停路线");
  }
}
