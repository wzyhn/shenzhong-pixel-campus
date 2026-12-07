const WALK_AREA = 0.58;
const DEAD_ZONE = 8;
const WALK_REACH = 108;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const wheelPixels = (event, height) => event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);

export function walkVector(dx, dy) {
  const distance = Math.hypot(dx, dy);
  if (distance <= DEAD_ZONE || !Number.isFinite(distance)) return { x: 0, y: 0 };
  const strength = Math.pow(clamp((distance - DEAD_ZONE) / (WALK_REACH - DEAD_ZONE), 0, 1), 1.15);
  return { x: (dx / distance) * strength, y: (dy / distance) * strength };
}

export function touchState({ move, show, getZoom, setZoom, min, max }) {
  const contacts = new Map();
  let stick = null;
  let pinch = null;

  function stopStick() {
    if (!stick) return;
    stick = null;
    move(0, 0);
    show(null);
  }

  function beginPinch() {
    const [[firstId, first], [secondId, second]] = [...contacts].slice(0, 2);
    const distance = Math.hypot(first.x - second.x, first.y - second.y);
    return { ids: [firstId, secondId], distance, zoom: getZoom() };
  }

  return {
    down(point, inMoveZone) {
      if (contacts.has(point.id)) return;
      contacts.set(point.id, point);
      if (contacts.size === 1 && inMoveZone) {
        stick = point;
        show(stick, { x: 0, y: 0 });
      } else if (contacts.size === 2) {
        stopStick();
        pinch = beginPinch();
      }
    },
    update(point) {
      if (!contacts.has(point.id)) return;
      contacts.set(point.id, point);
      if (pinch && pinch.ids.includes(point.id)) {
        const [first, second] = pinch.ids.map((id) => contacts.get(id));
        if (!first || !second) return;
        const distance = Math.hypot(first.x - second.x, first.y - second.y);
        if (!pinch.distance) pinch.distance = distance;
        else setZoom(clamp(pinch.zoom * distance / pinch.distance, min, max));
      } else if (stick?.id === point.id) {
        const vector = walkVector(point.x - stick.x, point.y - stick.y);
        move(vector.x, vector.y);
        show(stick, vector);
      }
    },
    end(id) {
      contacts.delete(id);
      if (stick?.id === id) stopStick();
      if (pinch?.ids.includes(id)) pinch = contacts.size >= 2 ? beginPinch() : null;
    },
    clear() {
      const ids = [...contacts.keys()];
      contacts.clear();
      pinch = null;
      stopStick();
      return ids;
    },
  };
}

export function connectPixelTouch(canvas, controls) {
  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  const stage = canvas.parentElement;
  const ring = doc.createElement("div");
  const thumb = doc.createElement("span");
  ring.className = "pixel-stick";
  ring.hidden = true;
  ring.setAttribute("aria-hidden", "true");
  ring.append(thumb);
  stage.append(ring);

  const state = touchState({
    ...controls,
    show(origin, vector) {
      ring.hidden = !origin;
      if (!origin) return;
      const rect = canvas.getBoundingClientRect();
      ring.style.left = clamp(origin.x, 37, Math.max(37, rect.width - 37)) + "px";
      ring.style.top = clamp(origin.y, 37, Math.max(37, rect.height - 37)) + "px";
      thumb.style.transform = "translate(" + vector.x * 20 + "px," + vector.y * 20 + "px)";
    },
  });
  const events = new win.AbortController();
  const options = { signal: events.signal };

  function clear() {
    for (const id of state.clear()) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    }
  }

  function touchPoint(event) {
    const box = canvas.getBoundingClientRect();
    return { id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top, box };
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || !controls.canMove()) return;
    const { x, y, box, id } = touchPoint(event);
    const wide = box.width > box.height;
    const controlsStart = wide ? 0.42 : WALK_AREA;
    const controlsTop = wide ? 0.43 : 0.52;
    state.down({ id, x, y }, x >= 0 && x <= box.width * controlsStart && y >= box.height * controlsTop);
    canvas.setPointerCapture(id);
  }, options);
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") return;
    if (!controls.canMove()) return clear();
    state.update(touchPoint(event));
  }, options);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(type, (event) => state.end(event.pointerId), options);
  }
  if (controls.wheel) canvas.addEventListener("wheel", (event) => {
    if (!controls.canMove() || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    controls.setZoom(clamp(controls.getZoom() * Math.exp(-wheelPixels(event, canvas.clientHeight) / 550), controls.min, controls.max));
  }, { ...options, passive: false });
  for (const name of ["blur", "resize", "pagehide"]) win.addEventListener(name, clear, options);
  doc.addEventListener("visibilitychange", clear, options);
  return {
    clear,
    stop() { clear(); events.abort(); ring.remove(); },
  };
}

export const stickStyle = `.pixel-stick{position:absolute;z-index:4;width:66px;height:66px;margin:-33px 0 0 -33px;border-radius:50%;border:1px solid #ffffffa8;background:#17312d94;display:grid;place-items:center;pointer-events:none;box-shadow:0 1px 8px #142b2d32}.pixel-stick[hidden]{display:none!important}.pixel-stick span{width:25px;height:25px;border-radius:50%;background:#fbfcf8;border:1px solid #ffffff80;box-shadow:0 2px 6px #12272360}`;
export function connectAtlasControls(element, { getScale, setScale, onScroll }) {
  const controller = new AbortController();
  const events = { signal: controller.signal };
  let pinch, drag;
  let blockClick = false;
  let adjustment = 0;
  if (onScroll) element.addEventListener("scroll", () => onScroll(element.scrollLeft, element.scrollTop), { ...events, passive: true });
  function updateScale(value, x, y) {
    const bounds = element.getBoundingClientRect();
    const before = getScale();
    const after = clamp(value, 1, 2.75);
    if (Math.abs(after - before) < 0.003) return;
    const position = { x: x - bounds.left, y: y - bounds.top };
    const map = element.querySelector?.("svg");
    const mapBounds = map?.getBoundingClientRect();
    const origin = mapBounds?.width && mapBounds.height ? {
      x: (x - mapBounds.left) / mapBounds.width, y: (y - mapBounds.top) / mapBounds.height,
    } : null;
    const left = (element.scrollLeft + position.x) * after / before - position.x;
    const top = (element.scrollTop + position.y) * after / before - position.y;
    const ticket = ++adjustment;
    setScale(after);
    requestAnimationFrame(() => {
      if (ticket !== adjustment || controller.signal.aborted) return;
      if (origin && map.isConnected) {
        const next = map.getBoundingClientRect();
        element.scrollTo(element.scrollLeft + next.left + origin.x * next.width - x,
          element.scrollTop + next.top + origin.y * next.height - y);
      } else element.scrollTo(left, top);
    });
  }
  function fingers(touches) {
    if (touches.length !== 2) return null;
    const [a, b] = touches;
    return { distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
  }
  element.addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    updateScale(getScale() * Math.exp(-wheelPixels(event, element.clientHeight) / 470), event.clientX, event.clientY);
  }, { ...events, passive: false });
  element.addEventListener("touchstart", (event) => {
    const current = fingers(event.touches);
    if (!current) return;
    pinch = { ...current, scale: getScale() };
    event.preventDefault();
  }, { ...events, passive: false });
  element.addEventListener("touchmove", (event) => {
    const current = fingers(event.touches);
    if (!current || !pinch?.distance) return;
    event.preventDefault();
    updateScale(pinch.scale * current.distance / pinch.distance, current.x, current.y);
  }, { ...events, passive: false });
  for (const name of ["touchend", "touchcancel"]) element.addEventListener(name, (event) => {
    if (event.touches.length < 2) pinch = null;
  }, events);
  element.addEventListener("pointerdown", (event) => {
    blockClick = false;
    if (event.pointerType === "mouse" && event.button === 0) drag = {
      x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop,
    };
  }, events);
  element.ownerDocument.addEventListener("pointermove", (event) => {
    if (!drag || !(event.buttons & 1)) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!blockClick && Math.hypot(dx, dy) < 5) return;
    blockClick = true;
    element.classList?.add("atlas-dragging");
    element.scrollTo(drag.left - dx, drag.top - dy);
  }, events);
  function finishDrag() { drag = null; element.classList?.remove("atlas-dragging"); }
  element.ownerDocument.addEventListener("pointerup", finishDrag, events);
  element.ownerDocument.addEventListener("pointercancel", () => { blockClick = false; finishDrag(); }, events);
  element.ownerDocument.defaultView?.addEventListener("blur", () => { blockClick = false; finishDrag(); }, events);
  element.addEventListener("click", (event) => {
    if (!blockClick || event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    blockClick = false;
  }, { ...events, capture: true });
  return () => { finishDrag(); controller.abort(); };
}
