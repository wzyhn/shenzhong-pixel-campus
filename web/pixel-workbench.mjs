import { createApp, h, onMounted, ref, shallowRef, watch } from "vue";
import Alert from "tdesign-vue-next/es/alert/alert.mjs";
import Input from "tdesign-vue-next/es/input/input.mjs";
import InputNumber from "tdesign-vue-next/es/input-number/input-number.mjs";
import Textarea from "tdesign-vue-next/es/textarea/textarea.mjs";
import Select from "tdesign-vue-next/es/select/select.mjs";
import Tag from "tdesign-vue-next/es/tag/tag.mjs";
import "tdesign-vue-next/es/style/index.css";
import "tdesign-vue-next/es/input/style/css.mjs";
import "tdesign-vue-next/es/input-number/style/css.mjs";
import "tdesign-vue-next/es/textarea/style/css.mjs";
import "tdesign-vue-next/es/select/style/css.mjs";
import "tdesign-vue-next/es/tag/style/css.mjs";
import "tdesign-vue-next/es/alert/style/css.mjs";
import "./pixel-workbench.css";
import { capabilityKinds, capabilityModes, featureKinds, sceneKey, validateScene } from "./pixel-model.mjs";
import { reviewedCompassPlace } from "./pixel-compass-places.mjs";
import { atlas, button } from "./pixel-view.mjs";

const kinds = Object.entries(featureKinds).map(([value, label]) => ({ value, label }));
const modes = ["选中", "标记或顶点", "人物脚点", "出生点"];
const statusText = { active: "显示", archived: "已归档", withdrawn: "永久撤回",
  closed: "关闭", preview: "预览", public: "公开", paused: "暂停" };
const tiers = [{ value: "information", label: "资料" }, { value: "atlas", label: "像素导览" }, { value: "playable", label: "可玩" }];
const labels = { walk: "游览", camera: "相机", stroll: "漫步", guide: "指南", stories: "说说", ratings: "评分", chat: "公屏", presence: "同游" };

function option(values) {
  return values.map((value) => ({ value, label: statusText[value] || value }));
}
function input(value, update, more = {}) {
  return h(Input, { modelValue: value ?? "", "onUpdate:modelValue": update, ...more });
}
function select(value, options, update) {
  return h(Select, { modelValue: value, options, "onUpdate:modelValue": update });
}
function field(label, child) {
  return h("label", { class: "editor-field" }, [h("span", label), child]);
}
function diff(before, after) {
  const old = new Map((before?.features || []).map((item) => [item.id, item]));
  const inserted = [], changed = [], inactive = [];
  for (const feature of after.features) {
    const original = old.get(feature.id);
    old.delete(feature.id);
    if (!original) inserted.push(feature.name);
    else if (original.status !== feature.status && feature.status !== "active") inactive.push(feature.name);
    else if (JSON.stringify(original) !== JSON.stringify(feature)) changed.push(feature.name);
  }
  inactive.push(...[...old.values()].map(({ name }) => name));
  return { inserted, changed, inactive };
}

const Workbench = {
  setup() {
    const token = ref("");
    const login = ref("");
    const campuses = shallowRef([]);
    const entry = shallowRef(null);
    const draft = ref(null);
    const busy = ref(false);
    const message = ref("");
    const failure = ref(false);
    const query = ref("");
    const layers = ref(Object.keys(featureKinds));
    const selected = ref("");
    const mode = ref("选中");
    const tab = ref("地图要素");
    const zoom = ref(1);
    const draftKind = ref("place");
    const adding = ref(false);
    const points = ref([]);
    const history = ref("");
    const importText = ref("");
    const imported = shallowRef(null);
    const inspect = ref(false);
    const artwork = ref("");
    let requestNo = 0;

    watch([() => draft.value?.assetSet, token], async ([asset, credential], _previous, onCleanup) => {
      artwork.value = "";
      if (!credential || !/^[a-f0-9]{64}$/.test(asset || "")) return;
      const request = new AbortController();
      let objectURL;
      onCleanup(() => {
        request.abort();
        if (objectURL) URL.revokeObjectURL(objectURL);
      });
      try {
        const response = await fetch("/pixel-workbench/assets/" + asset + "/atlas.png", {
          headers: { Authorization: "Bearer " + credential }, signal: request.signal, cache: "no-store",
        });
        if (!response.ok) return;
        const blob = await response.blob();
        if (!request.signal.aborted) artwork.value = objectURL = URL.createObjectURL(blob);
      } catch {
        // Geometry remains editable if an unregistered or changed image cannot be previewed.
      }
    });

    function report(text, error = false) { message.value = text; failure.value = error; }
    function current() { return draft.value?.features.find((item) => item.id === selected.value); }
    function snapshot() { return JSON.parse(JSON.stringify(draft.value)); }
    function dirty() { return Boolean(entry.value && JSON.stringify(entry.value.draft) !== JSON.stringify(draft.value)); }
    function originPath(id = "") { return "/pixel-workbench/api" + (id ? "/" + id : ""); }

    async function api(path, method = "GET", data) {
      const response = await fetch(path, { method, headers: { Authorization: "Bearer " + token.value,
        ...(data ? { "Content-Type": "application/json" } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || "工作台请求失败");
      return payload;
    }
    async function connect() {
      const candidate = login.value.trim();
      if (!/^[a-f0-9]{64}$/.test(candidate)) { report("请输入有效的本机工作台凭据", true); return; }
      token.value = candidate;
      busy.value = true;
      try {
        campuses.value = await api(originPath());
        sessionStorage.setItem("compass-pixel-workbench", token.value);
        if (campuses.value.length) await open(campuses.value[0].id, true);
        else report("还没有校区，可以导入场景清单。");
      } catch (error) { token.value = ""; report(error.message, true); }
      finally { busy.value = false; }
    }
    async function open(id, forced = false) {
      if (!forced && busy.value) return;
      if (!forced && dirty() && !confirm("放弃当前未保存的编辑？")) return;
      const request = ++requestNo;
      busy.value = true;
      try {
        const result = await api(originPath(id));
        if (request !== requestNo) return;
        entry.value = result; draft.value = structuredClone(result.draft); selected.value = "";
        adding.value = false; points.value = []; query.value = ""; zoom.value = 1; inspect.value = false;
        tab.value = "地图要素"; history.value = "";
        report("");
      } catch (error) { if (request === requestNo) report(error.message, true); }
      finally { if (request === requestNo) busy.value = false; }
    }
    async function persist(action) {
      if (!draft.value || busy.value) return;
      if (action === "publish" && dirty()) { report("请先保存草稿，再发布。", true); return; }
      if (action === "rollback" && (!history.value || dirty())) { report("先保存或放弃改动，再选择要回退的版本。", true); return; }
      if (action !== "save" && !confirm(action === "publish" ? "发布当前校区草稿？" : "切换这个校区的发布版本？")) return;
      busy.value = true;
      const id = draft.value.id;
      try {
        const path = originPath(id);
        const revision = entry.value.revision;
        const result = action === "save" ? await api(path, "PUT", { revision, scene: snapshot() })
          : await api(path + "/" + action, "POST", { revision, version: history.value });
        entry.value = result; draft.value = structuredClone(result.draft);
        campuses.value = await api(originPath());
        report(action === "save" ? "已保存校区草稿" : "已更新公开版本 " + result.published);
      } catch (error) { report(error.message, true); }
      finally { busy.value = false; }
    }
    function findImport() {
      try {
        const next = validateScene(JSON.parse(importText.value));
        imported.value = next;
        const base = next.id === draft.value?.id ? draft.value : null;
        const changes = diff(base, next);
        report("导入预览 · 新增 " + changes.inserted.length + " · 更新 " + changes.changed.length + " · 移除 " + changes.inactive.length);
      } catch (error) { imported.value = null; report(error.message, true); }
    }
    async function applyImport() {
      const next = imported.value;
      if (!next) return;
      if (next.id === draft.value?.id) {
        if (dirty() && !confirm("用导入清单更新当前未保存的草稿？")) return;
        draft.value = structuredClone(next);
        imported.value = null; importText.value = "";
        report("已写入编辑区，请检查后保存草稿。");
        return;
      }
      if (dirty() && !confirm("放弃当前编辑，创建新校区草稿？")) return;
      busy.value = true;
      try {
        await api(originPath(), "POST", next);
        campuses.value = await api(originPath());
        await open(next.id, true);
        imported.value = null; importText.value = "";
        report("新校区草稿已创建");
      } catch (error) { report(error.message, true); }
      finally { busy.value = false; }
    }
    function draftTemplate() {
      return JSON.stringify({ schema: 1, id: "new-campus", schoolId: "new-school", slug: "new-campus",
        name: "新校区", schoolName: "学校名称", tier: "atlas", theme: "#15594f", engine: "grid",
        world: { width: 800, height: 600, tileSize: 24, footRadius: 6 }, spawn: { x: 400, y: 500 },
        features: [], routes: [], capabilities: { walk: "closed", camera: "closed" },
      }, null, 2);
    }
    function startDraw() {
      adding.value = true;
      points.value = [];
      mode.value = "标记或顶点";
      report(draftKind.value === "place" ? "在地图上点一个位置" : "依次点选顶点，再完成绘制");
    }
    function makeFeature(vertices) {
      const kind = draftKind.value;
      const type = kind === "place" ? "point" : kind === "road" ? "line" : "polygon";
      const id = kind + "-" + crypto.randomUUID().slice(0, 8);
      const item = { id, kind, status: "active", name: "新" + featureKinds[kind],
        geometry: { type, points: vertices } };
      draft.value.features.push(item);
      selected.value = item.id; adding.value = false; points.value = []; mode.value = "选中";
      report("已在草稿中添加" + featureKinds[kind]);
    }
    function onPoint(point) {
      if (adding.value) {
        if (draftKind.value === "place") makeFeature([point]);
        else points.value = [...points.value, point];
        return;
      }
      if (mode.value === "出生点") { draft.value.spawn = point; return; }
      const item = current();
      if (!item) return;
      if (mode.value === "人物脚点" && item.kind === "place") item.landing = point;
      if (mode.value === "标记或顶点") {
        if (item.geometry.type === "point") item.geometry.points = [point];
        else item.geometry.points.push(point);
      }
    }
    function archive(item, hard) {
      const live = entry.value.history.some((version) => version.scene.features.some(({ id }) => id === item.id));
      if (hard && !confirm("永久撤回「" + item.name + "」并禁止旧版本恢复？")) return;
      if (!live && !hard) {
        draft.value.features = draft.value.features.filter(({ id }) => id !== item.id);
        selected.value = "";
      } else {
        item.status = hard ? "withdrawn" : "archived";
      }
      draft.value.routes.forEach((route) => { if (route.stops.includes(item.id)) route.status = "paused"; });
      report(hard ? "已标记撤回。发布后更新公开内容。" : "草稿已移除该要素，关联路线已暂停。");
    }
    function editGeometry(item) {
      return h("div", { class: "vertices" }, item.geometry.points.map((point, i) => h("div", { class: "vertex", key: i }, [
        h("span", String(i + 1)),
        h("input", { type: "number", value: point.x, "aria-label": "顶点 " + (i + 1) + " 横坐标", onChange: (e) => point.x = Number(e.target.value) }),
        h("input", { type: "number", value: point.y, "aria-label": "顶点 " + (i + 1) + " 纵坐标", onChange: (e) => point.y = Number(e.target.value) }),
        item.geometry.type !== "point" && button("移除顶点", () => item.geometry.points.splice(i, 1), { size: "small", variant: "text" }),
      ])));
    }
    function editFeature(item) {
      if (!item) return h("p", { class: "quiet" }, "选择地图要素后编辑资料和坐标。");
      const locked = entry.value.withdrawn.includes(item.id);
      const binding = reviewedCompassPlace(draft.value, item);
      return h("fieldset", { class: "feature-form", disabled: locked }, [
        h("div", { class: "feature-title" }, [
          h("h2", item.name), h(Tag, { theme: item.status === "active" ? "success" : "default", variant: "light" }, () => statusText[item.status]),
        ]),
        h("p", { class: "quiet small" }, featureKinds[item.kind] + " · " + item.id),
        field("名称", input(item.name, (value) => { item.name = value; })),
        item.kind === "place" && field("分类", input(item.category, (value) => { item.category = value || undefined; })),
        item.kind === "place" && field("别名（用顿号分开）", input((item.aliases || []).join("、"), (value) => {
          item.aliases = value.split(/、|，|,/).map((word) => word.trim()).filter(Boolean);
        })),
        field("说明", h(Textarea, { modelValue: item.description || "", "onUpdate:modelValue": (value) => { item.description = value; }, autosize: true })),
        field("来源", input(item.source, (value) => { item.source = value; })),
        field("几何坐标（像素）", editGeometry(item)),
        item.kind === "place" && h("div", { class: "feature-fields" }, [
          field("脚点", h("div", { class: "tool-row" }, [
            h("span", item.landing ? item.landing.x.toFixed(1) + ", " + item.landing.y.toFixed(1) : "未设置"),
            button("在图上选脚点", () => { mode.value = "人物脚点"; }, { variant: "light", size: "small" }),
            item.landing && button("清除", () => { delete item.landing; }, { variant: "text", size: "small" }),
          ])),
          field("互动范围（像素）", h(InputNumber, { modelValue: item.interactionRadius ?? "",
            "onUpdate:modelValue": (value) => {
              if (typeof value === "number" && Number.isFinite(value)) item.interactionRadius = value;
              else delete item.interactionRadius;
            }, min: 8, max: 240, placeholder: "默认 40", disabled: !item.landing, theme: "normal",
          })),
          field("真实 POI ID", input(item.real?.poiId, (value) => {
            if (value) item.real = { poiId: value, accuracy: item.real?.accuracy || "approximate" };
            else delete item.real;
          })),
          item.real && field("关联精度", select(item.real.accuracy, [
            { value: "approximate", label: "约略参考" }, { value: "verified", label: "已核对" },
          ], (value) => { item.real.accuracy = value; })),
          binding ? h("p", { class: "quiet small" }, [
            "已与 Compass 地点核对 · " + binding.observedAt + " · 资料 v" + binding.evidenceVersion + " ",
            h("a", { href: binding.source, target: "_blank", rel: "noopener noreferrer" }, "来源"),
          ]) : item.real && h("p", { class: "quiet small" }, "可保存草稿。发布前请核对地点、校区和关联精度。"),
        ]),
        h("div", { class: "tool-row" }, [
          item.status === "active" ? button("归档要素", () => archive(item, false), { variant: "outline", theme: "danger" })
            : !locked && button("恢复草稿显示", () => { item.status = "active"; }, { variant: "light" }),
          item.status !== "withdrawn" && button("永久撤回", () => archive(item, true), { variant: "text", theme: "danger" }),
        ]),
      ]);
    }
    function routeEditor() {
      const places = draft.value.features.filter((item) => item.kind === "place" && item.status === "active")
        .map(({ id, name }) => ({ value: id, label: name }));
      return h("div", { class: "work-panel" }, [
        h("div", { class: "tool-row" }, [
          h("h2", "校区能力"),
          button("新建漫步", () => {
            draft.value.routes.push({ id: "route-" + crypto.randomUUID().slice(0, 8), name: "校园漫步", status: "paused", stops: places.slice(0, 2).map(({ value }) => value) });
          }, { icon: "edit", variant: "light", size: "small" }),
        ]),
        h("div", { class: "cap-grid" }, capabilityKinds.map((key) => field(labels[key], select(draft.value.capabilities[key] || "closed",
          option(capabilityModes), (value) => { draft.value.capabilities[key] = value; })))),
        ...draft.value.routes.map((route) => h("section", { class: "route-edit", key: route.id }, [
          field("路线名", input(route.name, (value) => { route.name = value; })),
          field("状态", select(route.status, option(["active", "paused"]), (value) => { route.status = value; })),
          field("站点", h(Select, { modelValue: route.stops, options: places, multiple: true,
            "onUpdate:modelValue": (value) => { route.stops = value; } })),
          button("删除路线", () => { draft.value.routes = draft.value.routes.filter((item) => item.id !== route.id); }, { theme: "danger", variant: "text" }),
        ])),
      ]);
    }
    function publishPanel() {
      const before = entry.value.history.find(({ version }) => version === entry.value.published)?.scene;
      const changes = diff(before, draft.value);
      const review = entry.value.sourceReview;
      const sourceStatus = { approved: "来源许可已核验", pending: "来源许可待核验", withdrawn: "来源许可已撤回",
        local: "合成场景仅限本机试玩", unavailable: "暂时无法读取来源许可" };
      return h("div", { class: "work-panel" }, [
        h("h2", "发布与版本"),
        review && h(Tag, { theme: review.status === "approved" ? "success" : "default", variant: "light" },
          () => sourceStatus[review.status]),
        review?.fingerprint && field("已保存场景指纹", input(review.fingerprint, () => {}, { readonly: true })),
        h("div", { class: "change-grid" }, [["新增", changes.inserted], ["更新", changes.changed], ["归档或撤回", changes.inactive]]
          .map(([label, items]) => h("section", [h("strong", label + " · " + items.length),
            h("p", { class: "quiet" }, items.slice(0, 18).join("、") || "无")] ))),
        field("上一可用版本", select(history.value, entry.value.history.slice().reverse().map(({ version, at }) => ({
          value: version, label: version + " · " + at.slice(0, 16).replace("T", " "),
        })), (value) => { history.value = value; })),
        button("回退选中版本", () => persist("rollback"), { variant: "outline", disabled: !history.value || busy.value }),
        h("h3", "最近操作"),
        h("ul", { class: "history" }, entry.value.audit.slice(-10).reverse().map((row) =>
          h("li", { key: row.revision }, row.at.slice(0, 16).replace("T", " ") + " · " + row.type + " · " + row.target))),
      ]);
    }
    function importPanel() {
      return h("div", { class: "work-panel" }, [
        h("h2", "导入场景清单"),
        h("div", { class: "tool-row" }, [
          button("使用空白模板", () => { importText.value = draftTemplate(); imported.value = null; }, { variant: "outline" }),
          draft.value && button("导出当前草稿", () => {
            const href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 2)], { type: "application/json" }));
            const link = document.createElement("a"); link.href = href; link.download = draft.value.slug + "-scene.json"; link.click();
            setTimeout(() => URL.revokeObjectURL(href), 1500);
          }, { variant: "text" }),
        ]),
        h(Textarea, { modelValue: importText.value, "onUpdate:modelValue": (value) => { importText.value = value; imported.value = null; },
          placeholder: "粘贴校区场景清单 JSON", autosize: { minRows: 8, maxRows: 20 } }),
        h("div", { class: "tool-row" }, [
          button("检查并预览", findImport, { theme: "primary" }),
          imported.value && button("应用到草稿", applyImport, { variant: "outline" }),
        ]),
      ]);
    }
    function choose(item) {
      selected.value = item.id;
      mode.value = "选中";
      inspect.value = false;
    }
    onMounted(() => {
      const saved = sessionStorage.getItem("compass-pixel-workbench");
      if (saved) { login.value = saved; void connect(); }
    });

    return () => {
      if (!token.value) return h("main", { class: "workbench-login" }, [
        h("h1", "像素校园工作台"),
        h("p", { class: "quiet" }, "输入本机工作台凭据，开始编辑校区。"),
        input(login.value, (value) => { login.value = value; }, { type: "password", placeholder: "本机工作台凭据",
          "aria-label": "本机工作台凭据", onEnter: connect }),
        button("进入工作台", connect, { theme: "primary", loading: busy.value }),
        message.value && h(Alert, { theme: "warning", message: message.value }),
      ]);
      const scene = draft.value;
      const item = current();
      const needle = query.value.trim().toLowerCase();
      const matched = scene?.features.filter((feature) => layers.value.includes(feature.kind) &&
        (!needle || [feature.name, feature.id, ...(feature.aliases || [])].some((name) => name.toLowerCase().includes(needle)))) || [];
      const tabs = ["地图要素", "能力与路线", "发布与版本", "导入"];
      return h("main", { class: "workbench" }, [
        h("header", { class: "workbar" }, [
          h("div", { class: "workbrand" }, [h("strong", "像素校园工作台"), h("span", scene?.schoolName || "校区管理")]),
          h("div", { class: "tool-row" }, [
            h(Tag, { theme: dirty() ? "warning" : "default", variant: "light" },
              () => dirty() ? "有未保存修改" : entry.value?.publishedAvailable ? "公开版 " + entry.value.published :
                entry.value?.published ? "公开版已停用" : "草稿"),
            scene && entry.value?.publishedAvailable && h("a", { class: "published-link", href: "/c/" + scene.slug, target: "_blank", rel: "noopener" }, "打开公开预览"),
            scene && button("保存草稿", () => persist("save"), { disabled: busy.value || !dirty(), variant: "outline" }),
            scene && button("发布校区", () => persist("publish"), { disabled: busy.value || dirty(), theme: "primary" }),
          ]),
        ]),
        h("nav", { class: "worknav", "aria-label": "工作台栏目" }, tabs.map((label) => button(label,
          () => { tab.value = label; }, { variant: tab.value === label ? "light" : "text", theme: tab.value === label ? "primary" : "default" }))),
        message.value && h("div", { class: "work-alert", role: "status" }, h(Alert, { theme: failure.value ? "warning" : "info", message: message.value })),
        tab.value === "导入" || !scene ? importPanel() : tab.value === "能力与路线" ? routeEditor() : tab.value === "发布与版本" ? publishPanel() :
          h("div", { class: "work-grid" }, [
            h("aside", { class: "work-list" }, [
              field("校区", select(scene.id, campuses.value.map(({ id, label }) => ({ value: id, label })), open)),
              field("要素图层", h(Select, { modelValue: layers.value, "onUpdate:modelValue": (value) => { layers.value = value; }, options: kinds, multiple: true })),
              input(query.value, (value) => { query.value = value; }, { placeholder: "搜要素名称或别名", clearable: true }),
              h("div", { class: "feature-list" }, matched.map((feature) => button(feature.name, () => choose(feature),
                { icon: feature.kind === "place" ? "location" : "map", block: true, align: "start",
                  variant: selected.value === feature.id ? "light" : "text", theme: selected.value === feature.id ? "primary" : "default", key: feature.id }))),
              !matched.length && h("p", { class: "quiet" }, "没有匹配的要素"),
            ]),
            h("section", { class: "work-map" }, [
              h("div", { class: "work-map-tools" }, [
                select(draftKind.value, kinds, (value) => { draftKind.value = value; }),
                button(adding.value ? "取消新增" : "在图上新增", adding.value ? () => { adding.value = false; points.value = []; } : startDraw,
                  { icon: "edit", theme: "primary", variant: "light" }),
                adding.value && draftKind.value !== "place" && button("完成绘制", () => makeFeature(points.value),
                  { disabled: points.value.length < (draftKind.value === "road" ? 2 : 3), variant: "outline" }),
                button(inspect.value ? "继续编辑" : "预览草稿", () => { inspect.value = !inspect.value; },
                  { variant: "outline" }),
                inspect.value && !dirty() && h("a", { class: "published-link",
                  href: "/c/" + scene.slug + "?draft=" + encodeURIComponent(scene.id) }, "进入草稿试玩"),
                inspect.value && dirty() && h("span", { class: "quiet" }, "保存后可以试玩"),
              ]),
              h("div", { class: "tool-row map-modes" }, [
                ...modes.map((label) => button(label, () => { mode.value = label; }, { size: "small",
                  variant: mode.value === label ? "light" : "text", disabled: inspect.value })),
                button("放大", () => { zoom.value = Math.min(2.5, zoom.value + 0.25); }, { size: "small", variant: "text" }),
                button("缩小", () => { zoom.value = Math.max(1, zoom.value - 0.25); }, { size: "small", variant: "text" }),
              ]),
              atlas(scene, { artwork: artwork.value, features: inspect.value ? scene.features.filter((feature) => feature.kind !== "obstacle") : matched,
                selected: inspect.value ? "" : selected.value, player: item?.landing || scene.spawn, scale: zoom.value,
                points: adding.value ? points.value : [], edit: !inspect.value && (adding.value || mode.value !== "选中"),
                vertices: !adding.value && !inspect.value && mode.value === "标记或顶点" && item?.status !== "withdrawn"
                  ? item?.geometry.points : null,
                onVertexMove: (index, point) => {
                  if (item?.geometry.points[index]) item.geometry.points[index] = point;
                },
                onPoint: inspect.value ? undefined : onPoint,
                onPick: adding.value || mode.value !== "选中" || inspect.value ? undefined :
                  (id) => { const target = scene.features.find((feature) => feature.id === id); if (target) choose(target); },
              }),
            ]),
            h("aside", { class: "work-detail" }, [
              editFeature(item),
              !item && field("校区开放档位", select(scene.tier, tiers, (value) => { scene.tier = value; })),
              !item && h("p", { class: "quiet" }, "出生点 " + scene.spawn.x.toFixed(0) + ", " + scene.spawn.y.toFixed(0)),
              !item && scene.engine === "grid" && field("已登记底图指纹", input(scene.assetSet, (value) => {
                if (value) scene.assetSet = value.trim();
                else delete scene.assetSet;
              })),
              !item && scene.engine === "grid" && field("底图署名", input(scene.credit, (value) => {
                if (value) scene.credit = value;
                else delete scene.credit;
              })),
            ]),
          ]),
      ]);
    };
  },
};
createApp(Workbench).mount("#app");
