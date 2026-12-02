import { isWalkable } from "./pixel-model.mjs";
import { assetURL, mapColors } from "./pixel-view.mjs";
import { paintActorLabels, paintGuidePath } from "./pixel-peer-layer.mjs";
import { connectPixelTouch } from "./pixel-input.mjs";

const keys = { w: [0, -1], a: [-1, 0], s: [0, 1], d: [1, 0],
  arrowup: [0, -1], arrowleft: [-1, 0], arrowdown: [0, 1], arrowright: [1, 0] };

export function paintMap(ctx, scene, player, artwork, guide) {
  const active = scene.features.filter((feature) => feature.status === "active");
  ctx.fillStyle = "#adc19d";
  ctx.fillRect(0, 0, scene.world.width, scene.world.height);
  if (artwork?.complete && artwork.naturalWidth === scene.world.width && artwork.naturalHeight === scene.world.height) {
    ctx.drawImage(artwork, 0, 0);
  }
  function layer(feature) {
    const { type, points } = feature.geometry;
    if (type === "point") return;
    ctx.beginPath();
    points.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    const color = feature.fill || mapColors[feature.kind];
    if (type === "line") {
      ctx.strokeStyle = color;
      ctx.lineWidth = 22;
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.stroke();
    } else {
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  for (const kind of ["terrain", "road", "building"]) active.filter((item) => item.kind === kind).forEach(layer);
  paintGuidePath(ctx, guide);
  if (player) {
    ctx.fillStyle = "#274445";
    ctx.fillRect(player.x - 5, player.y - 16, 10, 12);
    ctx.fillStyle = "#f1c390";
    ctx.fillRect(player.x - 4, player.y - 20, 8, 7);
    ctx.fillStyle = "#202e34";
    ctx.fillRect(player.x - 4, player.y - 4, 8, 4);
  }
  active.filter((item) => item.kind === "occluder").forEach(layer);
}

export function activateGrid(canvas, scene, onMove, onView) {
  const ctx = canvas.getContext("2d");
  const held = new Set();
  const actor = { ...scene.spawn, dir: "up" };
  const touch = { x: 0, y: 0 };
  const camera = { ...actor };
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let raf;
  let previous = 0;
  let lastEmit = 0;
  let suspended = false;
  let width = 0, height = 0;
  let lens = 1;
  let peers = null, guide = null;
  let regions = [];
  let cameraCapture;
  let walked = false;
  const artwork = scene.assetSet ? new Image() : null;
  if (artwork) artwork.src = assetURL(scene, "atlas.png");

  function copyFrame() {
    const copy = document.createElement("canvas");
    copy.width = width;
    copy.height = height;
    copy.getContext("2d").drawImage(canvas, 0, 0);
    return copy;
  }

  function move(dx, dy) {
    const steps = Math.ceil(Math.hypot(dx, dy) / 3);
    for (let step = 0; step < steps; step++) {
      const x = actor.x + dx / steps, y = actor.y + dy / steps;
      if (isWalkable(scene, { x, y: actor.y })) actor.x = x;
      if (isWalkable(scene, { x: actor.x, y })) actor.y = y;
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width * Math.min(2, devicePixelRatio || 1)));
    height = Math.max(1, Math.round(rect.height * Math.min(2, devicePixelRatio || 1)));
    if (width !== canvas.width) canvas.width = width;
    if (height !== canvas.height) canvas.height = height;
  }

  function frame(now) {
    const dt = Math.min(0.042, (now - (previous || now)) / 1000);
    previous = now;
    let x = touch.x, y = touch.y;
    const press = Math.min(1, Math.hypot(x, y));
    for (const name of held) {
      x += keys[name]?.[0] || 0;
      y += keys[name]?.[1] || 0;
    }
    const power = held.size ? (held.has("shift") ? 1 : 0.58) : press;
    const length = Math.hypot(x, y);
    if (length && !suspended && !document.hidden) {
      const distance = (power > 0.07 ? (20 + power * 145) * dt : 0);
      const previousX = actor.x, previousY = actor.y;
      move(x * distance / length, y * distance / length);
      if (actor.x !== previousX || actor.y !== previousY) {
        actor.dir = Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : (y > 0 ? "down" : "up");
      }
      walked ||= actor.x !== previousX || actor.y !== previousY;
    }
    const follow = reducedMotion.matches ? 1 : 1 - Math.exp(-dt * 13);
    camera.x += (actor.x - camera.x) * follow;
    camera.y += (actor.y - camera.y) * follow;
    const z = Math.max(1, Math.min(width / 420, height / 330)) * lens;
    ctx.resetTransform();
    ctx.fillStyle = "#9cb18f";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = false;
    const offsetX = Math.round(width / 2 - camera.x * z);
    const offsetY = Math.round(height / 2 - camera.y * z);
    const view = { x: -offsetX / z, y: -offsetY / z, zoom: z, w: width, h: height };
    ctx.setTransform(z, 0, 0, z, offsetX, offsetY);
    paintMap(ctx, scene, actor, artwork, guide);
    regions = [];
    let underlay = null;
    if (peers) {
      const visible = peers.peers.filter((peer) => peer.id !== peers.viewer?.id && peer.point);
      for (const { point } of visible) {
        ctx.fillStyle = "#286268";
        ctx.fillRect(point.x - 5, point.y - 18, 10, 16);
        ctx.fillStyle = "#e0bb91";
        ctx.fillRect(point.x - 4, point.y - 22, 8, 7);
      }
      ctx.resetTransform();
      if (cameraCapture) underlay = copyFrame();
      regions = paintActorLabels(ctx, view, peers, actor);
    }
    onView?.(view);
    cameraCapture?.({ frame: copyFrame(), underlay });

    if (now - lastEmit > 130) { lastEmit = now; onMove({ ...actor }, walked); walked = false; }
    raf = requestAnimationFrame(frame);
  }

  function clear() {
    held.clear();
    walked = false;
    touch.x = touch.y = 0;
    input.clear();
  }

  const lifecycle = new AbortController();
  const events = { signal: lifecycle.signal };
  addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (!suspended && !/input|textarea|select/i.test(event.target?.tagName) && (keys[key] || key === "shift")) {
      event.preventDefault();
      held.add(key);
    }
  }, events);
  addEventListener("keyup", (event) => held.delete(event.key.toLowerCase()), events);
  addEventListener("blur", clear, events);
  document.addEventListener("visibilitychange", clear, events);
  const input = connectPixelTouch(canvas, {
    canMove: () => !suspended && !document.hidden,
    move(x, y) { touch.x = x; touch.y = y; },
    getZoom: () => lens,
    setZoom: (value) => { lens = value; },
    min: 0.8, max: 2.3, wheel: true,
  });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  raf = requestAnimationFrame(frame);
  function restorePose(target) {
    if (!isWalkable(scene, target)) return false;
    actor.x = target.x;
    actor.y = target.y;
    if (target.dir) actor.dir = target.dir;
    if (Number.isFinite(target.zoom)) lens = Math.max(0.8, Math.min(2.3, target.zoom));
    Object.assign(camera, actor);
    clear();
    onMove({ ...actor });
    return true;
  }
  return {
    point: () => ({ ...actor }),
    modal(value) { suspended = value; clear(); },
    clear,
    canStand: (point) => isWalkable(scene, point),
    setPeers(value) { peers = value; },
    setGuide(value) { guide = value; },
    labels: () => regions,
    capture(signal) {
      return new Promise((resolve, reject) => {
        const cancel = () => finish(undefined);
        const timer = setTimeout(cancel, 2500);
        function finish(result) {
          cameraCapture = undefined;
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          if (result) resolve(result);
          else reject(new Error("校园画面暂未就绪"));
        }
        if (signal.aborted) return cancel();
        signal.addEventListener("abort", cancel, { once: true });
        cameraCapture = finish;
      });
    },
    travel: restorePose,
    restorePose,
    getZoom: () => lens,
    setZoom(value) { lens = Math.max(0.8, Math.min(2.3, value)); },
    stop() { input.stop(); lifecycle.abort(); observer.disconnect(); cancelAnimationFrame(raf); },
  };
}

