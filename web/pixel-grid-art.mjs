import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { sceneError } from "./pixel-model.mjs";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function imageSize(bytes) {
  if (bytes.length < 33 || bytes.length > 16 * 1024 * 1024 ||
    !bytes.subarray(0, 8).equals(signature) || bytes.toString("ascii", 12, 16) !== "IHDR" ||
    bytes.readUInt32BE(8) !== 13) throw sceneError("底图需为可读的 PNG，最大 16 MiB");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (Math.min(width, height) < 96 || Math.max(width, height) > 16384 || width * height > 30_000_000) {
    throw sceneError("底图尺寸超出草稿预览范围");
  }
  return { width, height };
}

export async function importGridArt(root, file, credit) {
  if (typeof credit !== "string" || !credit.trim() || credit.length > 160) throw sceneError("请填写底图的明确来源和署名");
  if ((await stat(file)).size > 16 * 1024 * 1024) throw sceneError("底图超过 16 MiB");
  const bytes = await readFile(file);
  const size = imageSize(bytes);
  const assetSet = digest(bytes);
  const directory = path.join(root, assetSet);
  await mkdir(directory, { recursive: true });
  const result = { ...size, assetSet, credit: credit.trim() };
  await writeFile(path.join(directory, "atlas.png"), bytes, { flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  await writeFile(path.join(directory, "grid.json"), JSON.stringify(result), { flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  return result;
}

export async function verifyGridArt(root, scene) {
  if (!scene.assetSet) return;
  const directory = path.join(root, scene.assetSet);
  const [manifest, bytes] = await Promise.all([
    readFile(path.join(directory, "grid.json"), "utf8"), readFile(path.join(directory, "atlas.png")),
  ]).catch(() => { throw sceneError("这个校区引用的已登记底图不存在"); });
  const info = JSON.parse(manifest);
  const size = imageSize(bytes);
  if (digest(bytes) !== scene.assetSet || info.assetSet !== scene.assetSet ||
    scene.world.width !== size.width || scene.world.height !== size.height || scene.credit !== info.credit) {
    throw sceneError("底图指纹、尺寸或署名与登记不一致");
  }
}
