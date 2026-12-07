export const sampleCampus = "campus-workbench-fixture";

function point(id, name, x, y, category = "校园") {
  return { id, name, kind: "place", category, status: "active", source: "编辑验收合成数据",
    geometry: { type: "point", points: [{ x, y }] }, landing: { x, y } };
}

function polygon(id, name, kind, fill, coordinates) {
  return { id, name, kind, fill, status: "active",
    geometry: { type: "polygon", points: coordinates.map(([x, y]) => ({ x, y })) } };
}

export const fixtureScene = {
  schema: 1, id: sampleCampus, schoolId: "workbench-fixture", slug: "workbench-fixture",
  name: "编辑验收校区", schoolName: "校园样例（合成）", tier: "playable", engine: "grid",
  theme: "#2c5a72", world: { width: 864, height: 624, tileSize: 24, footRadius: 6 },
  spawn: { x: 432, y: 554 },
  features: [
    point("southwest-gate", "校门", 432, 554, "校门"), point("library", "图书馆", 665, 343, "教学"),
    point("field", "操场", 220, 240, "运动"),
    { id: "main-road", name: "校园主路", kind: "road", status: "active", fill: "#d7d3bf",
      geometry: { type: "line", points: [{ x: 432, y: 580 }, { x: 432, y: 140 }, { x: 665, y: 140 }, { x: 665, y: 343 }] } },
    polygon("sports", "运动区域", "terrain", "#88a56d", [[87, 151], [343, 151], [343, 349], [87, 349]]),
    polygon("library-building", "图书馆楼体", "building", "#927d69", [[555, 215], [767, 215], [767, 308], [555, 308]]),
    polygon("wall", "图书馆不可通行区", "obstacle", "#6f5b48", [[555, 215], [767, 215], [767, 308], [555, 308]]),
  ],
  routes: [{ id: "walk", name: "校园漫步", status: "active", stops: ["southwest-gate", "library", "field"] }],
  capabilities: { walk: "public", camera: "public", stroll: "public", chat: "closed" }, credit: "合成场景 · 仅供验收",
};