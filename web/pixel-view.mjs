import { h } from "vue";
import Button from "tdesign-vue-next/es/button/button.mjs";
import Arrow from "tdesign-icons-vue-next/esm/components/chevron-left.js";
import Camera from "tdesign-icons-vue-next/esm/components/camera.js";
import Close from "tdesign-icons-vue-next/esm/components/close.js";
import Edit from "tdesign-icons-vue-next/esm/components/edit.js";
import Location from "tdesign-icons-vue-next/esm/components/location.js";
import MapIcon from "tdesign-icons-vue-next/esm/components/map.js";
import More from "tdesign-icons-vue-next/esm/components/more.js";
import Share from "tdesign-icons-vue-next/esm/components/share.js";
import Chat from "tdesign-icons-vue-next/esm/components/chat.js";
import Smile from "tdesign-icons-vue-next/esm/components/smile.js";
import Peers from "tdesign-icons-vue-next/esm/components/usergroup.js";
import Check from "tdesign-icons-vue-next/esm/components/check.js";
import Info from "tdesign-icons-vue-next/esm/components/info-circle.js";
import ImageIcon from "tdesign-icons-vue-next/esm/components/image.js";

const icons = { back: Arrow, camera: Camera, close: Close, edit: Edit, location: Location, map: MapIcon, more: More, share: Share,
  chat: Chat, smile: Smile, peers: Peers, check: Check, info: Info, image: ImageIcon };

export function button(label, onClick, options = {}) {
  const { icon, iconOnly = false, ariaLabel = label, ...props } = options;
  return h(Button, { ...props, onClick, "aria-label": ariaLabel }, {
    ...(icon && icons[icon] ? { icon: () => h(icons[icon], { "aria-hidden": true }) } : {}),
    default: () => iconOnly ? null : label,
  });
}

export function assetURL(scene, name) {
  const base = scene.draftAssets ? "/pixel/draft-assets/" + encodeURIComponent(scene.id) + "/" : "/pixel/assets/";
  return base + scene.assetSet + "/" + name;
}

export const mapColors = {
  road: "#dfdbc3", terrain: "#99ad77", building: "#a88f70",
  obstacle: "#f29b67", occluder: "#789160", place: "#17675a",
};

function svgGeometry(feature, selected, pick, layerStyle = {}) {
  const color = feature.fill || mapColors[feature.kind];
  const { type, points } = feature.geometry;
  const events = pick ? { onClick: (event) => { event.stopPropagation(); pick(feature.id); } } : {};
  if (type === "point") {
    const { x, y } = points[0];
    return h("g", { ...events, key: feature.id }, [
      h("circle", { cx: x, cy: y, r: selected ? 15 : 10, fill: color, stroke: "white", "stroke-width": selected ? 4 : 2 }),
      selected && h("text", { x, y: y - 26, "text-anchor": "middle", class: "map-label" }, feature.name),
    ]);
  }
  const vertices = points.map(({ x, y }) => x + "," + y).join(" ");
  return h(type === "polygon" ? "polygon" : "polyline", {
    ...events, key: feature.id, points: vertices,
    fill: type === "line" ? "none" : color, "fill-opacity": selected ? 0.72 : layerStyle.opacity ?? 0.5,
    stroke: selected ? "#114c43" : color, "stroke-width": type === "line" ? (selected ? 12 : 8) : (selected ? 3 : 1),
    "stroke-linecap": "round", "stroke-linejoin": "round",
  });
}

function mapBackdrop(scene, artwork) {
  const { width, height } = scene.world;
  return [h("rect", { width, height, fill: "#bbcaab" }),
    artwork && h("image", { href: artwork, width, height, preserveAspectRatio: "none" })];
}

// Main roads measured in source atlas coordinates.
const deepMainRoads = [
  [1088, 144, 832, 32], [112, 1088, 1472, 32], [1584, 1136, 336, 32],
  [560, 1216, 1024, 32], [112, 1536, 1808, 32], [112, 1968, 1808, 32],
  [544, 960, 32, 1024], [1072, 160, 32, 1824], [1568, 48, 32, 1936], [1904, 160, 32, 1824],
];

export function miniCampusMap(scene, { player, target, trail, peers = [], onClick, showArtwork = false }) {
  const { width, height } = scene.world;
  const markerSize = Math.max(width, height) / 43;
  const deepzhong = scene.engine === "b401" && width === 1984 && height === 2176;
  const boundary = deepzhong ? { x: 112, y: 112, width: 1856, height: 1968 } :
    { x: width * 0.05, y: height * 0.05, width: width * 0.90, height: height * 0.90 };
  const roads = deepzhong ? deepMainRoads.map(([x, y, width, height]) => h("rect", { x, y, width, height, fill: "#5c7371", key: `${x},${y}` })) :
    scene.features.filter(({ kind, status }) => kind === "road" && status === "active").map(({ id, geometry }) => h("polyline", {
      key: id, points: geometry.points.map(({ x, y }) => `${x},${y}`).join(" "), fill: "none", stroke: "#5c7371",
      "stroke-width": Math.max(width, height) / 68, "stroke-linejoin": "round", "stroke-linecap": "round",
    }));
  const places = scene.features.filter(({ kind, status }) => kind === "place" && status === "active");
  const artwork = showArtwork && scene.assetSet ? assetURL(scene, "atlas.png") : "";
  return h(Button, { class: "pixel-minimap", "aria-label": "全图", onClick }, { default: () => [
    h("svg", { viewBox: `0 0 ${width} ${height}`, class: "pixel-minimap-art", "aria-hidden": "true" }, [
      h("rect", { ...boundary, fill: "#243b3d", stroke: "#789692", "stroke-width": markerSize * 0.38, class: "pixel-minimap-boundary" }),
      artwork && h("image", { href: artwork, width, height, class: "pixel-minimap-artwork" }),
      ...(!artwork ? roads : []),
      ...(!artwork ? places : []).map(({ id, geometry }) => h("circle", { key: id, cx: geometry.points[0].x, cy: geometry.points[0].y,
        r: markerSize * 0.41, fill: "#a3b6ab", class: "pixel-minimap-place" })),
      trail?.length > 1 && h("polyline", { points: trail.map(({ x, y }) => x + "," + y).join(" "),
        class: "pixel-minimap-route", fill: "none", stroke: "#99ebc9", "stroke-width": markerSize * 0.52,
        "stroke-linejoin": "round", "stroke-linecap": "round" }),
      ...peers.filter(({ point }) => point).map(({ id, point }) => h("circle", { key: id,
        cx: point.x, cy: point.y, r: markerSize * 0.75, fill: "#87c9f3", stroke: "#123053",
        "stroke-width": markerSize * 0.3, class: "pixel-minimap-peer" })),
      target && h("rect", { x: target.x - markerSize, y: target.y - markerSize, width: markerSize * 2, height: markerSize * 2,
        fill: "#a6dfc7", stroke: "#102527", "stroke-width": markerSize * 0.4,
        transform: `rotate(45 ${target.x} ${target.y})`, class: "pixel-minimap-target" }),
      player && h("circle", { cx: player.x, cy: player.y, r: markerSize, fill: "#ffd45c", stroke: "#442d08",
        "stroke-width": markerSize / 2, class: "pixel-minimap-player" }),
    ]),
    h("span", { class: "pixel-minimap-caption", "aria-hidden": "true" }, "全图"),
  ] });
}

export function atlas(scene, { features, selected, player, onPick, onPoint, scale = 1, fitWidth = 0, edit = false, points = [], vertices, onVertexMove, peers = [], trail = [], viewRef, artwork } = {}) {
  const { width, height } = scene.world;
  function coordinate(event, svg) {
    const rect = svg.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(width, Math.round((event.clientX - rect.left) / rect.width * width))),
      y: Math.max(0, Math.min(height, Math.round((event.clientY - rect.top) / rect.height * height))),
    };
  }
  function position(event) { onPoint?.(coordinate(event, event.currentTarget)); }
  return h("div", { class: "atlas-scroll", ref: viewRef }, h("svg", {
    viewBox: `0 0 ${width} ${height}`, style: { width: fitWidth ? `${fitWidth * scale}px` : `${scale * 100}%`, aspectRatio: width + "/" + height },
    class: ["atlas", edit && "atlas-edit"], onClick: onPoint ? position : null,
    "aria-label": scene.name + "校园全图", role: "img",
  }, [
    ...mapBackdrop(scene, artwork ?? (scene.assetSet && assetURL(scene, "atlas.png"))),
    ...(features || scene.features).filter((feature) => feature.status === "active").map((feature) =>
      svgGeometry(feature, feature.id === selected, onPick)),
    ...(points || []).map(({ x, y }, i) => h("circle", { cx: x, cy: y, r: 10, fill: "#053f36", stroke: "#fff", "stroke-width": 3, key: i })),
    trail.length > 1 && h("polyline", { points: trail.map((point) => point.x + "," + point.y).join(" "),
      fill: "none", stroke: "#ffffff", "stroke-width": 14, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    trail.length > 1 && h("polyline", { points: trail.map((point) => point.x + "," + point.y).join(" "),
      fill: "none", stroke: "#046d55", "stroke-width": 8, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    ...peers.filter((person) => person.point).map(({ point, id, nickname }) => h("circle", {
      cx: point.x, cy: point.y, r: 10, fill: "#61b3eb", stroke: "#123053", "stroke-width": 3, key: id,
    }, [h("title", nickname)])),
    player && h("circle", { cx: player.x, cy: player.y, r: 9, fill: "#eab65e", stroke: "#18342d", "stroke-width": 3 }),
    ...(vertices || []).map(({ x, y }, index) => h("circle", {
      key: "vertex-" + index, cx: x, cy: y, r: 12, fill: "#fafcf7", stroke: "#15594f", "stroke-width": 3,
      class: "atlas-vertex",
      onClick: (event) => event.stopPropagation(),
      onPointerdown: (event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); },
      onPointermove: (event) => {
        const node = event.currentTarget;
        if (node.hasPointerCapture(event.pointerId)) onVertexMove?.(index, coordinate(event, node.ownerSVGElement));
      },
    })),
  ]));
}
