import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { publicScene, sceneError, sceneKey, validateScene } from "./pixel-model.mjs";
import { publicCompassPlaceBindings, verifyCompassPlaceBindings } from "./pixel-compass-places.mjs";
import { createSceneSourceReview } from "./pixel-source-review.mjs";

function conflict(message) {
  return Object.assign(new Error(message), { status: 409 });
}

function missing() {
  return Object.assign(new Error("找不到该校区或版本"), { status: 404 });
}

async function read(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

async function commit(file, value) {
  const pending = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(pending, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
    await rename(pending, file);
  } finally {
    await unlink(pending).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }
}

export function createSceneStore(directory, { verify = () => {}, sourceReviews } = {}) {
  let writes = Promise.resolve();
  const root = path.resolve(directory);
  const sourceReview = createSceneSourceReview(sourceReviews);
  function file(id) {
    if (!sceneKey(id)) throw missing();
    return path.join(root, id + ".json");
  }

  function write(id, fn) {
    const task = writes.catch(() => {}).then(async () => {
      await mkdir(root, { recursive: true });
      const location = file(id);
      const previous = await read(location);
      const next = await fn(previous);
      await commit(location, next);
      return next;
    });
    writes = task;
    return task;
  }

  async function get(id) {
    return await read(file(id)) || Promise.reject(missing());
  }

  function withRevision(current, revision) {
    if (!current) throw missing();
    if (current.revision !== revision) throw conflict("已有人保存了新版本。请刷新后核对改动。");
    return { ...current, revision: current.revision + 1 };
  }

  function changed(next, type, target) {
    return { ...next, audit: [...next.audit, { revision: next.revision, type, target, at: new Date().toISOString() }] };
  }

  function withWithdrawals(scene, withdrawn) {
    return {
      ...scene, features: scene.features.map((feature) => withdrawn.includes(feature.id)
        ? { ...feature, status: "withdrawn" } : feature),
      routes: scene.routes.map((route) => route.stops.some((id) => withdrawn.includes(id))
        ? { ...route, status: "paused" } : route),
    };
  }

  function selectedPublication(record) {
    return record.history.find(({ version }) => version === record.published);
  }

  async function requireSourceReview(scene, allowPreview) {
    const { status } = await sourceReview(scene);
    if (status === "approved" || (allowPreview && status === "local")) return;
    throw sceneError(status === "withdrawn" ? "该版本的来源许可已撤回" : "此校区版本的公开来源许可待核验");
  }

  async function attachPublished(next, scene, type) {
    const ids = scene.features.filter(({ status }) => status === "withdrawn").map(({ id }) => id);
    const withdrawn = [...new Set([...next.withdrawn, ...ids])];
    if (type === "publish" && scene.features.some(({ id, status }) => status === "active" && withdrawn.includes(id))) {
      throw conflict("已撤回的要素不能直接恢复公开");
    }
    const clean = type === "publish" ? scene : withWithdrawals(scene, withdrawn);
    validateScene(clean);
    await requireSourceReview(scene, true);
    verifyCompassPlaceBindings(clean);
    await verify(clean);
    const version = "v" + next.revision;
    return { ...next, published: version, withdrawn, history: [...next.history, {
      // Retain the approved input. The public projection applies permanent withdrawals.
      version, at: new Date().toISOString(), scene,
    }] };
  }

  return {
    get,
    sourceReview,
    async list() {
      let names;
      try { names = await readdir(root); }
      catch (error) { if (error.code === "ENOENT") return []; throw error; }
      return Promise.all(names.filter((name) => name.endsWith(".json") && sceneKey(name.slice(0, -5)))
        .map((name) => get(name.slice(0, -5))));
    },
    create(scene) {
      validateScene(scene);
      return write(scene.id, async (current) => {
        if (current) throw conflict("校区已存在");
        if ((await this.list()).some((entry) => entry.draft.slug === scene.slug)) throw conflict("短路径已被其他校区使用");
        return changed({ revision: 1, draft: scene, published: null, history: [], withdrawn: [], audit: [] }, "create", scene.id);
      });
    },
    save(id, revision, scene) {
      validateScene(scene);
      return write(id, (current) => {
        const next = withRevision(current, revision);
        if (id !== scene.id || scene.schoolId !== current.draft.schoolId ||
          scene.slug !== current.draft.slug) throw sceneError("校区、学校及公开短路径是稳定标识");
        if (scene.features.some((item) => next.withdrawn.includes(item.id) && item.status !== "withdrawn")) {
          throw conflict("已撤回的要素不能直接改回公开或归档");
        }
        const publishedIds = new Set(next.history.flatMap((entry) => entry.scene.features.map((item) => item.id)));
        const nextIds = new Set(scene.features.map((item) => item.id));
        if ([...publishedIds].some((item) => !nextIds.has(item))) throw conflict("已发布过的要素请归档或撤回");
        return changed({ ...next, draft: scene }, "save", id);
      });
    },
    publish(id, revision) {
      return write(id, async (current) => {
        const next = withRevision(current, revision);
        return changed(await attachPublished(next, next.draft, "publish"), "publish", "v" + next.revision);
      });
    },
    rollback(id, revision, version) {
      return write(id, async (current) => {
        const next = withRevision(current, revision);
        const old = current.history.find((entry) => entry.version === version);
        if (!old) throw missing();
        return changed(await attachPublished(next, old.scene, "rollback"), "rollback", version);
      });
    },
    async publicBySlug(slug) {
      if (!sceneKey(slug)) throw missing();
      const record = (await this.list()).find((item) => item.draft.slug === slug);
      if (!record?.published) throw missing();
      return this.public(record.draft.id);
    },
    async public(id, { forExport = false, version } = {}) {
      const entry = await get(id);
      const current = version ? entry.history.find((item) => item.version === version) : selectedPublication(entry);
      if (!current) throw missing();
      if (forExport) await requireSourceReview(current.scene, false);
      else {
        const { status } = await sourceReview(current.scene);
        if (status !== "approved" && status !== "local") throw missing();
      }
      const scene = publicScene(current.scene, entry.withdrawn);
      // Older versions may predate binding checks. Keep the walkable place visible,
      // while requiring the operator to correct stale links before a new export.
      if (forExport) {
        verifyCompassPlaceBindings(scene);
        await verify(withWithdrawals(current.scene, entry.withdrawn));
      }
      return { version: current.version, scene: publicCompassPlaceBindings(scene) };
    },
    async publishedAsset(assetSet) {
      for (const entry of await this.list()) {
        const current = selectedPublication(entry);
        if (current?.scene.assetSet !== assetSet) continue;
        if ((await sourceReview(current.scene)).status === "approved") return current.scene;
      }
      throw missing();
    },
  };
}
