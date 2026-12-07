import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fixtureScene } from "./pixel-fixture.mjs";
import { placesMatching, validateScene, verifyWalkRoutes } from "./pixel-model.mjs";
import { projectCompassPlaceFacts, readCompassPlaceFacts } from "./pixel-compass-places.mjs";
import { createSceneStore } from "./pixel-store.mjs";
import { describeSceneSource } from "./pixel-source-review.mjs";

function sourceReviewFixture(root) {
  const sourceReviews = path.join(root, ".source-reviews.json");
  const reviews = new Map();
  return { sourceReviews, async approve(scene, decision = "approved") {
    const reviewed = describeSceneSource(scene);
    reviews.set(reviewed.fingerprint, { ...reviewed, decision, reference: "Controlled test source" });
    await writeFile(sourceReviews, JSON.stringify({ schema: 1, reviews: [...reviews.values()] }));
  } };
}

test("operator add, update, search, archive, publish, reopen and rollback isolation", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "pixel-scene-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = sourceReviewFixture(root);
  const store = createSceneStore(root, { verify: verifyWalkRoutes, sourceReviews: source.sourceReviews });
  const left = structuredClone(fixtureScene);
  const right = { ...structuredClone(fixtureScene), id: "second-campus", slug: "second", schoolId: "school-b" };
  await source.approve(right);
  const a = await store.create(left);
  const b = await store.create(right);
  const old = await store.publish(left.id, a.revision);
  const unchanged = await store.publish(right.id, b.revision);

  const draft = structuredClone(left);
  draft.features[1].aliases = ["藏书楼"];
  draft.features[1].source = "只在工作台显示";
  draft.features.push({ ...draft.features[0], id: "new-place", name: "新地点" });
  const saved = await store.save(left.id, old.revision, draft);
  const liveBefore = await store.publicBySlug(left.slug);
  assert.equal(placesMatching(liveBefore.scene, "藏书楼").length, 0);
  assert.equal(liveBefore.scene.features.find(({ id }) => id === "new-place"), undefined);
  await assert.rejects(store.publish(left.id, old.revision), { status: 409 });
  await assert.rejects(store.publish(left.id, saved.revision), /公开来源许可待核验/);
  await source.approve(draft);
  const published = await store.publish(left.id, saved.revision);
  const live = await createSceneStore(root, { sourceReviews: source.sourceReviews }).publicBySlug(left.slug);
  assert.equal(placesMatching(live.scene, "藏书楼")[0].id, "library");
  assert.equal(placesMatching(live.scene, "藏书楼")[0].source, undefined);
  assert.equal(live.scene.features.find(({ id }) => id === "new-place").name, "新地点");

  draft.features[1].status = "withdrawn";
  draft.features.find(({ id }) => id === "new-place").status = "archived";
  await assert.rejects(async () => store.save(left.id, published.revision, draft), /停用或缺少脚点/);
  draft.routes[0].status = "paused";
  const removed = await store.save(left.id, published.revision, draft);
  await source.approve(draft);
  const withdrew = await store.publish(left.id, removed.revision);
  assert.equal((await store.public(left.id)).scene.routes.length, 0);
  const rollback = await store.rollback(left.id, withdrew.revision, old.published);
  const restored = await store.public(left.id);
  assert.equal(rollback.published, restored.version);
  assert.equal(restored.scene.features.some(({ id }) => id === "library"), false);
  assert.equal(restored.scene.routes.length, 0);
  assert.equal((await store.public(right.id)).version, unchanged.published);
  assert.ok((await store.public(right.id)).scene.features.some(({ id }) => id === "library"));

  draft.features[1].status = "active";
  await assert.rejects(store.save(left.id, rollback.revision, draft), { status: 409 });
});

test("geometry and route publish validation reject unsafe feature edits", async () => {
  const scene = structuredClone(fixtureScene);
  scene.features[0].geometry.points[0].x = -1;
  assert.throws(() => validateScene(scene), /越界/);
  scene.features[0].geometry.points[0].x = 432;
  scene.features[1].landing = { x: 580, y: 280 };
  assert.throws(() => validateScene(scene), /不可站立/);
  scene.features[1].landing = { x: 665, y: 343 };
  scene.features.push({ id: "divider", kind: "obstacle", status: "active", name: "临时封路",
    geometry: { type: "polygon", points: [{ x: 489, y: 0 }, { x: 511, y: 0 }, { x: 511, y: 624 }, { x: 489, y: 624 }] } });
  assert.doesNotThrow(() => validateScene(scene));
  assert.throws(() => verifyWalkRoutes(scene), /无法走到/);
});

test("simultaneous edits are revision-protected and public slugs are unique", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "pixel-compare-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createSceneStore(root);
  const scene = structuredClone(fixtureScene);
  await store.create(scene);
  await assert.rejects(store.create({ ...scene, id: "duplicate" }), { status: 409 });
  const edit = (name) => store.save(scene.id, 1, { ...scene, name });
  const results = await Promise.allSettled([edit("左"), edit("右")]);
  assert.deepEqual(results.map(({ status }) => status), ["fulfilled", "rejected"]);
  assert.equal((await store.get(scene.id)).revision, 2);
  assert.equal((await store.get(scene.id)).draft.name, "左");
});

test("publishing and rollback preserve reviewed school, campus, pixel place and reference accuracy", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "pixel-binding-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = sourceReviewFixture(root);
  const store = createSceneStore(root, { sourceReviews: source.sourceReviews });
  const school = { ...structuredClone(fixtureScene), id: "shenzhou-changjiang-east-road",
    schoolId: "hs-f26dd337e0", slug: "shenzhong" };
  const gate = { poiId: "shenzhou-southwest-gate", accuracy: "approximate" };
  school.features[0].real = gate;
  await source.approve(school);
  await store.create(school);
  const published = await store.publish(school.id, 1);
  const corrected = await store.public(school.id, { forExport: true });
  assert.deepEqual(corrected.scene.features[0].real, gate);

  let current = published;
  for (const [edit, message] of [
    [(scene) => { scene.features[0].real.poiId = "unknown-gate"; }, /unknown-gate/],
    [(scene) => { scene.features[0].real.accuracy = "verified"; }, /关联精度尚未核验/],
    [(scene) => { scene.features[1].real = scene.features[0].real; delete scene.features[0].real; }, /图书馆/],
    [(scene) => { scene.features[1].real = scene.features[0].real; }, /图书馆/],
  ]) {
    const candidate = structuredClone(school);
    edit(candidate);
    await source.approve(candidate);
    current = await store.save(school.id, current.revision, candidate);
    await assert.rejects(store.publish(school.id, current.revision), message);
    assert.equal((await store.get(school.id)).revision, current.revision);
    assert.deepEqual((await store.public(school.id)).scene.features[0].real, gate);
  }
  const unverifiedSchools = [
    { ...school, id: "another-campus", slug: "another-campus" },
    { ...school, schoolId: "another-school" },
  ];
  for (const [index, rejected] of unverifiedSchools.entries()) {
    const isolated = path.join(root, "scope-" + index);
    await source.approve(rejected);
    const otherStore = createSceneStore(isolated, { sourceReviews: source.sourceReviews });
    await otherStore.create(rejected);
    await assert.rejects(otherStore.publish(rejected.id, 1), /归属或关联精度尚未核验/);
  }

  const v1 = { version: "v1", at: "2026-12-01", scene: structuredClone(school) };
  v1.scene.features[0].real.accuracy = "verified";
  await source.approve(v1.scene);
  const legacy = { ...current, published: v1.version, history: [v1, ...current.history] };
  await writeFile(path.join(root, school.id + ".json"), JSON.stringify(legacy));
  const existing = await store.publicBySlug(school.slug);
  assert.equal(existing.scene.features[0].id, "southwest-gate");
  assert.equal(existing.scene.features[0].real, undefined);
  await assert.rejects(store.public(school.id, { forExport: true }), /关联精度尚未核验/);
  await assert.rejects(store.rollback(school.id, current.revision, v1.version), /关联精度尚未核验/);
  assert.equal((await store.get(school.id)).published, v1.version);
  const rollback = await store.rollback(school.id, current.revision, published.published);
  assert.equal((await store.public(school.id, { forExport: true })).version, rollback.published);
});

test("public map facts follow the reviewed place and expose only the published projection", () => {
  const scene = { ...structuredClone(fixtureScene), id: "shenzhou-changjiang-east-road", schoolId: "hs-f26dd337e0" };
  const real = { poiId: "shenzhou-southwest-gate", accuracy: "approximate" };
  scene.features[0].real = real;
  scene.features[1].real = real;
  const sourceSha256 = "a".repeat(64);
  const place = { campusId: scene.id, poiId: real.poiId, placeId: "southwest-gate", mapName: "南门",
    positionStatus: "estimated", uncertaintyM: 12, privateNotes: "不得公开",
    sources: [{ title: "校方资料", url: "https://example.com/campus", privateNotes: "仅用于联调" }] };
  const facts = (item) => readCompassPlaceFacts({ schema: 1, sourceSha256, places: [item] });
  const record = { scene, version: "v2" };
  assert.deepEqual(projectCompassPlaceFacts(record, facts(place)).placeFacts, {
    sourceSha256, places: { "southwest-gate": { mapName: "南门", positionStatus: "estimated", uncertaintyM: 12,
      sources: [{ title: "校方资料", url: "https://example.com/campus" }] } },
  });
  for (const incompatible of [{ campusId: "other" }, { positionStatus: "verified" }, { placeId: "library" }]) {
    assert.equal(projectCompassPlaceFacts(record, facts({ ...place, ...incompatible })), record);
  }
  assert.throws(() => facts({ ...place, sources: [{ title: "错误来源", url: "http://example.com" }] }), /资料格式无效/);
});

test("published site facts bind an existing Deepzhong location without rewriting the approved scene", () => {
  const campusId = "shenzhou-changjiang-east-road";
  const place = { id: "library", kind: "place", status: "active" };
  const record = { scene: { id: campusId, schoolId: "hs-f26dd337e0", features: [place, { ...place, id: "lab" }] } };
  const row = { campusId, placeId: "library", poiId: "shenzhou-library", mapName: "图书楼",
    positionStatus: "estimated", uncertaintyM: 25, tabs: ["guide", "talk"],
    sources: [{ title: "校方开放日", url: "https://www.hbszzx.com/newsinfo/6080028.html" }] };
  const feed = (rows) => readCompassPlaceFacts({ schema: 1, sourceSha256: "2".repeat(64), places: rows });
  const linked = projectCompassPlaceFacts(record, feed([row]));
  assert.deepEqual(linked.scene.features[0].real, { poiId: row.poiId, accuracy: "approximate" });
  assert.deepEqual(linked.placeFacts.places.library.tabs, ["guide", "talk"]);
  assert.equal(record.scene.features[0].real, undefined);
  assert.equal(linked.scene.features[1].real, undefined);
  assert.equal(projectCompassPlaceFacts(record, feed([{ ...row, campusId: "other-campus" }])), record);
  assert.throws(() => feed([{ ...row, tabs: ["reviews"] }]), /资料格式无效/);
});
