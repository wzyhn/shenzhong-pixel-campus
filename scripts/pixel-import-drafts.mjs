import { readFile } from "node:fs/promises";
import { validateScene } from "../web/pixel-model.mjs";

async function main([address, ...files]) {
  const usage = "用法：pixel-import-drafts.mjs http://127.0.0.1:<端口> <草稿.json> [其他草稿.json …]；更新单份草稿在文件后加 --revision <版本号>";
  if (!address || !/^http:\/\/127\.0\.0\.1:\d{4,5}\/?$/.test(address) || !files.length) throw new Error(usage);
  const url = new URL("/pixel-workbench/api", address);
  const token = process.env.PIXEL_WORKBENCH_TOKEN;
  if (!/^[a-f0-9]{64}$/.test(token || "")) throw new Error("请设置现有工作台的 PIXEL_WORKBENCH_TOKEN");

  let revision;
  const revisionIndex = files.indexOf("--revision");
  if (revisionIndex !== -1) {
    revision = Number(files[2]);
    if (revisionIndex !== 1 || files.length !== 3 || !/^[1-9]\d*$/.test(files[2]) || !Number.isSafeInteger(revision)) {
      throw new Error(usage);
    }
    files = files.slice(0, 1);
  }

  const drafts = [];
  const ids = new Set();
  const slugs = new Set();
  for (const file of files) {
    let scene;
    try {
      scene = JSON.parse(await readFile(file, "utf8"));
      validateScene(scene);
    } catch (error) {
      throw new Error(`${file} · ${error.message}`);
    }
    const id = scene.id.toLowerCase();
    const slug = scene.slug.toLowerCase();
    if (ids.has(id) || slugs.has(slug)) throw new Error(`${file} · 批次中已有相同校区 ID 或短路径`);
    ids.add(id);
    slugs.add(slug);
    drafts.push(scene);
  }

  let failed = false;
  for (const scene of drafts) {
    try {
      const updating = revision !== undefined;
      const target = updating ? new URL(url.pathname + "/" + scene.id, url) : url;
      const result = await fetch(target, {
        method: updating ? "PUT" : "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Origin: url.origin },
        body: JSON.stringify(updating ? { revision, scene } : scene),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      const record = await result.json();
      if (!result.ok) throw new Error(`${result.status} · ${record.message || "工作台未保存草稿"}`);
      console.log(JSON.stringify({ id: record.draft.id, revision: record.revision, published: record.published }));
    } catch (error) {
      failed = true;
      console.error(`${scene.id} · ${error.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
