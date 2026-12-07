import { beginCampusCapture } from "./campus-camera.mjs";

function photoCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function capturePixelViewport({ child, stage, captureGrid, readLabels, readPoint, signal }) {
  const { frame, underlay } = child
    ? await beginCampusCapture(child, signal, { unlabelled: true, includeOverlays: false })
    : await captureGrid(signal);
  if (signal.aborted) throw new Error("取景已结束");
  const point = readPoint?.();
  const visual = window.visualViewport;
  const width = visual?.width || innerWidth, height = visual?.height || innerHeight;
  const bounds = stage?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height || !width || !height) throw new Error("快照尺寸无效");

  const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (width * height)));
  const output = photoCanvas(Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)));
  const sx = output.width / width, sy = output.height / height;
  const x = (bounds.left - (visual?.offsetLeft || 0)) * sx;
  const y = (bounds.top - (visual?.offsetTop || 0)) * sy;
  const worldW = bounds.width * sx, worldH = bounds.height * sy;

  function paintWorld(ctx, source) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, x, y, worldW, worldH);
  }

  paintWorld(output.getContext("2d"), frame);
  const labels = readLabels?.() || [];
  if (!labels.length) return { frame: output, anonymous: null, point };

  const anonymous = photoCanvas(output.width, output.height);
  const ctx = anonymous.getContext("2d");
  paintWorld(ctx, frame);
  ctx.beginPath();
  for (const [left, top, right, bottom] of labels) {
    const labelX = Math.floor(x + left * worldW) - 2;
    const labelY = Math.floor(y + top * worldH) - 2;
    ctx.rect(labelX, labelY, Math.ceil(x + right * worldW) + 2 - labelX, Math.ceil(y + bottom * worldH) + 2 - labelY);
  }
  ctx.clip();
  if (underlay) paintWorld(ctx, underlay);
  else {
    ctx.fillStyle = "#24443d";
    ctx.fillRect(0, 0, anonymous.width, anonymous.height);
  }
  return { frame: output, anonymous, point };
}
