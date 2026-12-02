import { snapdom } from "@zumer/snapdom";
import { beginCampusCapture } from "./campus-camera.mjs";

const placeLabels = ".location-list [data-atlas-place], .stroll-stops button";
const controls = [
  ".pixel-stick", ".pixel-social-shortcuts", ".pixel-setting", ".pixel-report", ".place-confirmation", "[data-pixel-draft-count]",
  "form", "input", "textarea", "select", "button", ".t-button", ".t-input__wrap",
  ".t-select", ".t-select__dropdown", ".t-slider", ".t-switch",
  "[contenteditable]:not([contenteditable='false'])",
  "[role='button']", "[role='switch']", "[role='slider']", "[role='combobox']", "[role='listbox']",
].join(", ");

function normalizeRect(rect, view) {
  return [(rect.left - view.left) / view.width, (rect.top - view.top) / view.height,
    (rect.right - view.left) / view.width, (rect.bottom - view.top) / view.height];
}

function photoCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function outputRect([left, top, right, bottom], output) {
  const x = Math.floor(left * output.width) - 2, y = Math.floor(top * output.height) - 2;
  return [x, y, Math.ceil(right * output.width) + 2 - x, Math.ceil(bottom * output.height) + 2 - y];
}

export async function capturePixelViewport({ child, stage, captureGrid, readLabels, readPoint, signal }) {
  const { frame, underlay } = child ? await beginCampusCapture(child, signal, { unlabelled: true }) : await captureGrid(signal);
  if (signal.aborted) throw new Error("取景已结束");
  const point = readPoint?.();
  const visual = window.visualViewport;
  const view = { left: visual?.offsetLeft || 0, top: visual?.offsetTop || 0,
    width: visual?.width || innerWidth, height: visual?.height || innerHeight };
  const stageBounds = stage?.getBoundingClientRect();
  const worldMasks = [];
  for (const [left, top, right, bottom] of readLabels?.() || []) {
    worldMasks.push(normalizeRect({ left: stageBounds.left + left * stageBounds.width,
      top: stageBounds.top + top * stageBounds.height, right: stageBounds.left + right * stageBounds.width,
      bottom: stageBounds.top + bottom * stageBounds.height }, view));
  }
  const scrollAreas = ".panel-body,.atlas-scroll,.pixel-chat-history";
  let hasPrivateOverlay = false;
  const shot = await snapdom(document.body, {
    clip: { x: view.left + scrollX, y: view.top + scrollY, width: view.width, height: view.height },
    dpr: Math.min(devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (view.width * view.height))),
    backgroundColor: "transparent", embedFonts: false,
    exclude: (element) => element === stage || element.matches("input[type=password], [data-pixel-secret]"),
    excludeMode: "remove",
    // Keep the positions of the visible campus content when controls are omitted.
    filter: (element) => !element.matches(controls) || element.matches(".pixel-minimap") || element.matches(placeLabels),
    filterMode: "hide",
    plugins: [{
      name: "compass-transparent-campus-ui",
      afterClone({ clone }) {
        const root = clone.querySelector(".pixel-root");
        if (!root) throw new Error("校园画面未进入快照");
        root.style.setProperty("background", "transparent", "important");
        hasPrivateOverlay = Boolean(root.querySelector("[data-pixel-private]"));
        for (const element of root.querySelectorAll(placeLabels)) {
          const label = element.querySelector(".t-button__text");
          if (label) element.replaceChildren(label);
          for (const property of ["background", "border-color", "box-shadow", "outline"]) {
            element.style.setProperty(property, property.endsWith("color") ? "transparent" : "none", "important");
          }
        }
        clone.querySelectorAll(scrollAreas).forEach((node) => {
          node.style.setProperty("scrollbar-width", "none", "important");
        });
      },
      defineExports({ exports }) {
        return { anonymous: () => exports.canvas({
          editSvg(svg) {
            const document = new DOMParser().parseFromString(svg, "image/svg+xml");
            if (document.querySelector("parsererror")) throw new Error("匿名界面无法生成");
            document.querySelectorAll("[data-pixel-private]").forEach((element) => {
              element.style.setProperty("opacity", "0", "important");
            });
            return new XMLSerializer().serializeToString(document);
          },
        }) };
      },
    }],
  });
  const overlay = await shot.toCanvas();
  if (!overlay.width || !overlay.height || signal.aborted) throw new Error("快照尺寸无效");

  function paintWorld(ctx, source) {
    ctx.save();
    ctx.scale(overlay.width / view.width, overlay.height / view.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, stageBounds.left - view.left, stageBounds.top - view.top, stageBounds.width, stageBounds.height);
    ctx.restore();
  }
  const output = photoCanvas(overlay.width, overlay.height);
  const ctx = output.getContext("2d");
  paintWorld(ctx, frame);
  ctx.drawImage(overlay, 0, 0);
  if (!hasPrivateOverlay && !worldMasks.length) return { frame: output, anonymous: null, point };

  const anonymous = photoCanvas(overlay.width, overlay.height);
  const privateCtx = anonymous.getContext("2d");
  paintWorld(privateCtx, frame);
  if (worldMasks.length) {
    privateCtx.save();
    privateCtx.beginPath();
    for (const rect of worldMasks) privateCtx.rect(...outputRect(rect, anonymous));
    privateCtx.clip();
    if (underlay) paintWorld(privateCtx, underlay);
    else { privateCtx.fillStyle = "#24443d"; privateCtx.fillRect(0, 0, anonymous.width, anonymous.height); }
    privateCtx.restore();
  }
  const privateOverlay = hasPrivateOverlay ? await shot.to("anonymous") : overlay;
  if (signal.aborted) throw new Error("取景已结束");
  privateCtx.drawImage(privateOverlay, 0, 0);
  return { frame: output, anonymous, point };
}
