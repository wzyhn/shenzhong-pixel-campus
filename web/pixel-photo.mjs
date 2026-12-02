import { h, nextTick, render } from "vue";
import QRCode from "tdesign-vue-next/es/qrcode/qrcode.mjs";

export function captureBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob
    ? resolve(blob) : reject(new Error("没有生成可保存的图片")), "image/png"));
}

function wrapText(ctx, text, x, y, width) {
  let line = "";
  for (const char of Array.from(text)) {
    if (ctx.measureText(line + char).width > width && line) {
      ctx.fillText(line, x, y); y += 35; line = "";
    }
    line += char;
  }
  if (line) ctx.fillText(line, x, y);
}

function codeMargin(size) {
  // A version 1 QR has 21 modules per side. Longer links produce smaller modules.
  return Math.ceil(size * 4 / 21);
}

async function drawCampusCode(ctx, link, { x, y, size }) {
  const root = document.createElement("div");
  root.style.cssText = "position:fixed;left:-1000px;top:-1000px;pointer-events:none";
  root.setAttribute("aria-hidden", "true");
  document.body.append(root);
  try {
    render(h(QRCode, { value: link, type: "canvas", level: "M", size, borderless: true,
      bgColor: "#fff", color: "#132822" }), root);
    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const qr = root.querySelector("canvas");
    if (!qr?.width) throw new Error("无法生成校园二维码");
    const margin = codeMargin(size);
    ctx.fillStyle = "#fff";
    ctx.fillRect(x, y, size + margin * 2, size + margin * 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qr, x + margin, y + margin, size, size);
  } finally {
    render(null, root);
    root.remove();
  }
}

export async function makeCampusPhoto(frame, scene, place, link) {
  if (!link) return frame;
  const canvas = document.createElement("canvas");
  const edge = Math.max(8, Math.round(frame.width * 0.026));
  const size = Math.min(148, Math.max(68, Math.round(frame.width * 0.24)));
  const codeSide = size + codeMargin(size) * 2;
  const footer = codeSide + edge * 2;
  canvas.width = frame.width;
  canvas.height = frame.height + footer;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(frame, 0, 0);
  ctx.fillStyle = "#f4f6f0";
  ctx.fillRect(0, frame.height, frame.width, footer);
  const codeLeft = frame.width - edge - codeSide;
  const textLeft = edge * 2;
  const width = codeLeft - textLeft - edge;
  if (width > 0) {
    const center = frame.height + footer / 2;
    const typeSize = Math.min(31, Math.max(14, Math.round(frame.width * 0.039)));
    ctx.fillStyle = "#163b31";
    ctx.font = `700 ${typeSize}px sans-serif`;
    ctx.fillText("校里校外", textLeft, center - 4, width);
    ctx.fillStyle = "#37544b";
    ctx.font = `${Math.round(typeSize * 0.8)}px sans-serif`;
    ctx.fillText(place ? `${scene.schoolName} · ${place.name}` : scene.schoolName, textLeft, center + typeSize, width);
  }
  await drawCampusCode(ctx, link, { x: codeLeft, y: frame.height + edge, size });
  return canvas;
}

export async function addCampusCodeToAlbumPhoto(blob, scene, link) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth < 120 || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 8_000_000) {
      throw new Error("这张照片无法生成带校园码的图片");
    }
    return captureBlob(await makeCampusPhoto(image, scene, null, link));
  } finally { URL.revokeObjectURL(url); }
}

export async function makePoster(frame, scene, place, link, caption, stroll) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f5f4eb";
  ctx.fillRect(0, 0, 1080, 1920);
  ctx.fillStyle = scene.theme;
  ctx.fillRect(0, 0, 1080, 20);
  ctx.font = "bold 54px sans-serif";
  ctx.fillText(scene.schoolName, 70, 151, 940);
  ctx.font = "28px sans-serif";
  ctx.fillText(place ? place.name + "附近" : scene.name, 70, 208, 940);
  ctx.imageSmoothingEnabled = false;
  const scale = Math.min(940 / frame.width, 1350 / frame.height);
  const width = Math.round(frame.width * scale), height = Math.round(frame.height * scale);
  ctx.drawImage(frame, 70 + (940 - width) / 2, 260 + (1350 - height) / 2, width, height);
  ctx.fillStyle = "#214939";
  ctx.font = "bold 36px sans-serif";
  ctx.fillText(stroll?.title || "校里校外 · 像素校园", 70, 1690, 694);
  ctx.font = "26px sans-serif";
  if (stroll) {
    const visible = stroll.stops.slice(0, 4);
    if (stroll.stops.length > visible.length) visible.push("另有 " + (stroll.stops.length - visible.length) + " 站");
    ctx.fillText(visible.join(" · "), 70, 1745, 655);
    if (caption) wrapText(ctx, caption, 70, 1791, 655);
  } else wrapText(ctx, caption || "逛一逛，留下一张照片。", 70, 1745, 655);
  ctx.fillText(scene.credit || scene.name, 70, 1860, 655);
  if (link) await drawCampusCode(ctx, link, { x: 804, y: 1668, size: 148 });
  return canvas;
}

const databaseName = "compass-pixel-visitor-album-v1";
const photoOwner = (entry) => entry.owner || "public:visitor";

async function withAlbum(mode, action) {
  const database = await new Promise((resolve, reject) => {
    const opening = indexedDB.open(databaseName, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("photos", { keyPath: "key" });
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("photos", mode);
      const table = transaction.objectStore("photos");
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("相册操作失败"));
      action(table, (value) => { result = value; }, reject);
    });
  } finally { database.close(); }
}

export function readAlbum(campus, owner) {
  return withAlbum("readonly", (table, done) => {
    const request = table.getAll();
    request.onsuccess = () => done(request.result.filter((entry) => entry.campus === campus && photoOwner(entry) === owner)
      .sort((a, b) => b.date.localeCompare(a.date)));
  });
}

export function storePhoto(entry) {
  return withAlbum("readwrite", (table, done, fail) => {
    const all = table.getAll();
    all.onsuccess = () => {
      const existing = all.result.find((photo) => photo.key === entry.key);
      if (existing && (existing.campus !== entry.campus || photoOwner(existing) !== entry.owner)) {
        fail(new Error("当前账号无法覆盖这张照片"));
        return;
      }
      const photos = all.result.filter((photo) => photo.campus === entry.campus && photoOwner(photo) === entry.owner && photo.key !== entry.key);
      if (photos.length >= 12 || photos.reduce((size, photo) => size + photo.blob.size, entry.blob.size) > 30 * 1024 * 1024) {
        fail(new Error("本机相册已满，仍可直接保存图片"));
        return;
      }
      const write = table.put(entry);
      write.onsuccess = () => done(entry);
    };
  });
}

export function removePhoto(campus, owner, key) {
  return withAlbum("readwrite", (table, done) => {
    const query = table.get(key);
    query.onsuccess = () => {
      const entry = query.result;
      if (!entry || entry.campus !== campus || photoOwner(entry) !== owner) { done(false); return; }
      table.delete(key).onsuccess = () => done(true);
    };
  });
}
