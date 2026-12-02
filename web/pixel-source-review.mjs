import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { sceneError, sceneKey, validateScene } from "./pixel-model.mjs";
import { fixtureScene } from "./pixel-fixture.mjs";

const sha256 = /^[a-f0-9]{64}$/;
const approvedShenzhong = new Set([
  "61660930084daabdb1871e00c9c344dcc3a0631e1a20537ff08cdde8af37aa9e", // Original B401 import.
  "510bc37517326485c861b195a3263d24d62dfb8618b360264da6c5ab1a5ca231", // Reviewed v2 history.
  "aedf7198012b85facbecf9f391cc738bf092a2dae68ad3cae83aa31b96d6ca6d", // Reviewed v4.
]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

export function describeSceneSource(scene) {
  validateScene(scene);
  const fingerprint = createHash("sha256").update(JSON.stringify(canonical(scene))).digest("hex");
  return { schoolId: scene.schoolId, campusId: scene.id, fingerprint };
}

const localFixtureFingerprint = describeSceneSource(fixtureScene).fingerprint;

function reviewKey({ schoolId, campusId, fingerprint }) {
  return JSON.stringify([schoolId, campusId, fingerprint]);
}

async function loadReviews(file) {
  const reviews = new Map();
  if (!file) return reviews;
  const raw = await readFile(file, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (raw === null) return reviews;
  let receipt;
  try { receipt = JSON.parse(raw.replace(/^\uFEFF/, "")); }
  catch { throw sceneError("来源许可记录的 JSON 无效"); }
  if (receipt?.schema !== 1 || !Array.isArray(receipt.reviews)) throw sceneError("来源许可记录格式无效");
  for (const entry of receipt.reviews) {
    if (!sceneKey(entry?.schoolId) || !sceneKey(entry?.campusId) || !sha256.test(entry?.fingerprint || "") ||
        !["approved", "withdrawn"].includes(entry?.decision) || typeof entry.reference !== "string" || !entry.reference.trim()) {
      throw sceneError("来源许可缺少校区、版本指纹、结论或证据引用");
    }
    const key = reviewKey(entry);
    if (reviews.has(key)) throw sceneError("同一校区版本存在重复的来源许可记录");
    reviews.set(key, entry.decision);
  }
  return reviews;
}

export function createSceneSourceReview(file) {
  return async (scene) => {
    const descriptor = describeSceneSource(scene);
    const reviewed = (await loadReviews(file)).get(reviewKey(descriptor));
    if (reviewed === "withdrawn") return { ...descriptor, status: "withdrawn" };
    if (scene.schoolId === fixtureScene.schoolId) {
      const localFixture = scene.id === fixtureScene.id && scene.slug === fixtureScene.slug &&
        (descriptor.fingerprint === localFixtureFingerprint || reviewed === "approved");
      return { ...descriptor, status: localFixture ? "local" : "pending" };
    }
    const original = scene.id === "shenzhou-changjiang-east-road" && scene.schoolId === "hs-f26dd337e0" &&
      approvedShenzhong.has(descriptor.fingerprint);
    return { ...descriptor, status: reviewed === "approved" || original ? "approved" : "pending" };
  };
}
