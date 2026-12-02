import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isWalkable, sceneError, validateScene, verifyWalkRoutes } from "./pixel-model.mjs";
import { stickStyle } from "./pixel-input.mjs";
import { buildCampusAvatarModule } from "./campus-appearance.mjs";

const require = createRequire(import.meta.url);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const assetSet = "4d1e571e07a0262ea8954fbac1f29c42c4a53f2547d9a0aaef42c3f95f334bb7";
const approvedHtml = "67ba13e4606461b1ad8eb6f1b9ab30feba65b957993a586802fa3584a7350590";
const sourceSha = "b401c80cb0a9c39d7f92584075db4a865e89811738a57fa59aa60b5fbad87e04";
const atlasSha = "bf810cfa5c265edda87cfc0eeee05e287f0f9a619023149192d10a99fbe75db1";
const reviewedAssets = new Map([
  ["atlas.png", [atlasSha]],
  ["avatar.mjs", ["71dabf8a1cda122ae976abf8de3c0fae0bb10d24900f089fe8ceb52fa1a0eac3"]],
  ["engine.html", ["883465e26e9ac3ee4c5b4c0d7d25cc1a0b734fda7f96431e835434ff42a1eb48",
    "f4022d40950c98ad6ca0df2648f44cb5b7ded2541e4cf0a6af07fb8a8a458264"]],
  ["b401-collision.cjs", ["82aa287a8e6097c33e6b697b0a0c3362d8b94340089b88f85e993a3ccb0c2af0"]],
]);
export const deepCampus = "shenzhou-changjiang-east-road";

export function verifyShenzhongAsset(name, bytes) {
  if (!reviewedAssets.get(name)?.includes(sha(bytes))) throw sceneError("深中素材已偏离核验字节：" + name);
}

function replaceOnce(text, from, to) {
  if (!text.includes(from) || text.indexOf(from) !== text.lastIndexOf(from)) throw new Error("B401 适配点与已审批版本不一致");
  return text.replace(from, to);
}

export function isolateB401Pose(html) {
  const marker = "window.__compassManagedPose = true;";
  if (html.includes(marker)) return html;
  html = replaceOnce(html, "function Bn(){if(Yt&&Lt&&!window.ppInvite)", "function Bn(){if(!window.__compassManagedPose&&Yt&&Lt&&!window.ppInvite)");
  html = replaceOnce(html, "try{return window.ppInvite?null:JSON.parse(localStorage.getItem(window.PPPrivate.key(Ln))",
    "try{return window.__compassManagedPose||window.ppInvite?null:JSON.parse(localStorage.getItem(window.PPPrivate.key(Ln))");
  html = replaceOnce(html, "goHome(){let last;try{last=JSON.parse(localStorage.getItem(window.PPPrivate.key(Ln))",
    "goHome(){let last;try{last=window.__compassManagedPose?null:JSON.parse(localStorage.getItem(window.PPPrivate.key(Ln))");
  html = replaceOnce(html, "onOwnerChanged(previous, next) {\n if (window.ppInvite) return;",
    "onOwnerChanged(previous, next) {\n if (window.__compassManagedPose || window.ppInvite) return;");
  return replaceOnce(html, "window.__compassManagedInput = true;", "window.__compassManagedInput = true;\n    " + marker);
}

const frameStyle = `<style>
html,body{margin:0!important;background:#677a65!important;width:100%!important;height:100%!important;overflow:hidden!important}
#ppStage{position:fixed!important;inset:0!important;max-width:none!important;max-height:none!important;width:100%!important;height:100%!important;margin:0!important;transform:none!important}
#ppStage>*:not(#game):not(#boot):not(#err):not(.pixel-stick):not(script):not(style){display:none!important}
body>*:not(#ppStage):not(script):not(style){display:none!important}
${stickStyle}
#game{touch-action:none}
</style>`;

const managedPresence = `<script>
window.PPPresence={
  drawWorld(ctx,paintActor,paintSelf){paintSelf();},
  drawLabels(){}, drawMap(){}, members(){return [];},
  say(){}, emote(){}, toggle(){}, startDemo(){}
};
</script>`;

export function adaptB401(bytes) {
  if (sha(bytes) !== approvedHtml) throw new Error("深中原运行时未匹配获准发布指纹");
  let html = bytes.toString("utf8");
  let index = 0;
  html = html.replace(/<script>([\s\S]*?)<\/script>/gi, (script) => {
    index++;
    if ([15, 17, 20].includes(index)) return "";
    // Keep the author renderer's hook points. The managed room owns all peer and message data.
    return index === 18 ? managedPresence : script;
  });
  if (index !== 21) throw new Error("深中原运行时脚本清单变更");
  html = replaceOnce(html, "const useWeb = typeof location!=='undefined' && ['http:','https:'].includes(location.protocol);", "const useWeb = false;");
  html = replaceOnce(html,
    /function ensureEntry\(done\)\{[\s\S]*?\n  \}(?=\n  function selectVisitSchool)/.exec(html)?.[0] || "B401_MISSING",
    "function ensureEntry(done){if(typeof done==='function')done(current());return true;}");
  html = replaceOnce(html, "function Vt(t,l){const n=.26;", "function Vt(t,l){if(window.__compassStand?.(t*32,l*32)===false)return false;const n=.26;");
  html = replaceOnce(html, "let f=(Wt.shift||Gt?185:120)/e;", "const compassPower=Math.min(1,Math.hypot(Xl.x,Xl.y));let f=(Wt.shift?185:120+65*Math.max(0,(compassPower-.62)/.38))/e;");
  html = replaceOnce(html, "Lt.anim+=t/1e3*(f>150?2.2:1.6)", "Lt.anim+=t/1e3*(f*e>150?2.2:1.6)");
  html = replaceOnce(html, '2===t.touches.length&&Yt&&!Qe&&!window.ppBlocksMove&&(e=n(t)', '2===t.touches.length&&!window.__compassManagedInput&&Yt&&!Qe&&!window.ppBlocksMove&&(e=n(t)');
  html = replaceOnce(html, " clearInput(){for(const key in Wt)Wt[key]=false;$l();Lt.moving=false;},", ` setCompassMotion(x,y){
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Yt||Qe||window.ppBlocksMove){Xl={x:0,y:0};return;}
    const m=Math.max(1,Math.hypot(x,y));Xl={x:x/m,y:y/m};
  },
  compassZoom(){return Ft;},
  setCompassZoom(z){if(Number.isFinite(z))Ft=Math.max(1,Math.min(2.6,z));},
  clearInput(){for(const key in Wt)Wt[key]=false;$l();Lt.moving=false;},`);
  html = replaceOnce(html, "PPAudio={mount,state,effect,tone,weather};", `PPAudio={mount,state,effect,tone,weather,
    set(name,value){
      if(name==="volume"&&Number.isFinite(value)){
        prefs.volume=Math.max(0,Math.min(100,Math.round(value)));activated=true;persist();reconcile();
      }else if(["music","rain","effects","muted"].includes(name)&&typeof value==="boolean"&&prefs[name]!==value){
        pick(name);
      }
      return state();
    },
    resume(){activated=true;pausedBySystem=false;musicIssue=false;contextIssue=false;reconcile();return state();}
  };`);
  html = replaceOnce(html, "</head>", frameStyle + `<script>
    window.__compassManagedInput = true;
    const campusKeys = new Set(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","w","a","s","d","h","p","Shift","Tab","Escape"]);
    addEventListener("keydown", event => {
      if (!campusKeys.has(event.key) && !campusKeys.has(event.key.toLowerCase())) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, true);
    addEventListener("blur", () => window.__ppEngine?.clearInput());
  </script></head>`);
  return isolateB401Pose(html);
}

export function contentPolicy(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((match) => match[1]);
  const scriptPolicy = scripts.map((body) => "'sha256-" + createHash("sha256").update(body).digest("base64") + "'");
  return "default-src 'none'; script-src " + scriptPolicy.join(" ") +
    "; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src data: blob:; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
}

function category(id) {
  if (id.endsWith("-gate")) return "校门";
  if (/^(field|stands|basketball|badminton|table-tennis|gym)$/.test(id)) return "运动";
  if (/garden$|square$/.test(id)) return "景点";
  if (/^dorm|residence|canteen|shop|restroom/.test(id)) return "生活";
  return "教学";
}

function closestSafe(canStand, { x, y }) {
  for (let distance = 0; distance <= 2; distance += 0.125) {
    for (let index = 0; index < (distance ? 24 : 1); index++) {
      const angle = index * Math.PI / 12;
      const step = { x: x + distance * Math.cos(angle), y: y + distance * Math.sin(angle) };
      if (canStand(step.x, step.y)) return { x: Math.round(step.x * 320) / 10, y: Math.round(step.y * 320) / 10 };
    }
  }
  return undefined;
}

export async function importDeepCampus(assetDir, htmlPath, outDir) {
  const receipt = await readFile(path.join(assetDir, "integrity.json"));
  if (sha(receipt) !== assetSet) throw new Error("深中发布回执未核准");
  const { files, sourceSha256 } = JSON.parse(receipt);
  if (sourceSha256 !== sourceSha) throw new Error("深中素材源未核准");
  async function asset(name, digest = files[name]?.sha256) {
    const bytes = await readFile(path.join(assetDir, name));
    if (!digest || sha(bytes) !== digest) throw new Error("深中素材校验失败：" + name);
    return bytes;
  }
  const verified = new Map(await Promise.all(Object.keys(files).map(async (name) => [name, await asset(name)])));
  const [atlas, html] = await Promise.all([asset("atlas.png", atlasSha), readFile(htmlPath)]);
  const source = verified.get("manifest.js").toString("utf8").trim();
  const manifest = JSON.parse(/^module\.exports = (\{.*\});$/.exec(source)?.[1] || "null");
  if (!manifest || manifest.sourceSha256 !== sourceSha) throw new Error("深中原始清单不兼容");
  await mkdir(outDir, { recursive: true });
  const collision = path.join(outDir, "b401-collision.cjs");
  await writeFile(collision, verified.get("collision.js"));
  const { canStand } = require(collision);
  const frame = adaptB401(html);
  const out = path.join(outDir, assetSet);
  await mkdir(out, { recursive: true });
  await Promise.all([
    writeFile(path.join(out, "atlas.png"), atlas),
    writeFile(path.join(out, "engine.html"), frame),
    writeFile(path.join(out, "avatar.mjs"), buildCampusAvatarModule(html.toString("utf8"))),
    writeFile(path.join(out, "policy.txt"), contentPolicy(frame)),
  ]);
  const aliases = { "southwest-gate": ["南门", "西南校门"], library: ["藏书楼"], "wenrui-garden": ["文瑞园"] };
  const features = manifest.anchors.map(({ id, label, x, y }) => ({
    id, name: label, kind: "place", status: "active", category: category(id), aliases: aliases[id] || [],
    geometry: { type: "point", points: [{ x: x * 32, y: y * 32 }] },
    landing: closestSafe(canStand, { x, y }),
    source: "Re · 深中随身校园 B401",
    ...(id === "southwest-gate" ? {
      landing: { x: manifest.spawn.x * 32, y: manifest.spawn.y * 32 },
      description: "像素校园的出生入口。真实地图显示约略对应位置。",
      real: { poiId: "shenzhou-southwest-gate", accuracy: "approximate" },
    } : {}),
  }));
  const scene = {
    schema: 1, id: deepCampus, schoolId: "hs-f26dd337e0", slug: "shenzhong",
    name: "长江东路校区", schoolName: "河北深州市中学", tier: "playable",
    engine: "b401", assetSet, theme: "#15594f",
    world: { width: 1984, height: 2176, tileSize: 32, footRadius: 8.32 },
    spawn: { x: manifest.spawn.x * 32, y: manifest.spawn.y * 32 },
    features, routes: [{
      id: "shenzhong-stroll", name: "深中漫步", status: "active",
      stops: ["southwest-gate", "wenrui-garden", "library"],
    }],
    capabilities: { walk: "public", camera: "public", stroll: "public", chat: "closed", presence: "closed" },
    credit: "原作 Re",
  };
  return validateScene(scene);
}

export function verifyAuthoredScene(scene, outDir) {
  if (scene.engine !== "b401") return verifyWalkRoutes(scene);
  if (scene.assetSet !== assetSet || scene.id !== deepCampus) throw new Error("深中素材不能被其他校区引用");
  const collisionPath = path.join(outDir, "b401-collision.cjs");
  verifyShenzhongAsset("b401-collision.cjs", readFileSync(collisionPath));
  const { canStand } = require(collisionPath);
  const collision = (x, y) => canStand(x / 32, y / 32);
  if (!isWalkable(scene, scene.spawn, collision)) throw new Error("出生点与深中原作碰撞冲突");
  for (const item of scene.features) {
    if (item.status === "active" && item.landing && !isWalkable(scene, item.landing, collision)) {
      throw Object.assign(new Error("脚点与深中原作碰撞冲突：" + item.name), { status: 422 });
    }
  }
  verifyWalkRoutes(scene, collision);
}
