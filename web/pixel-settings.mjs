import { h } from "vue";
import Select from "tdesign-vue-next/es/select/select.mjs";
import Slider from "tdesign-vue-next/es/slider/slider.mjs";
import Switch from "tdesign-vue-next/es/switch/switch.mjs";
import "tdesign-vue-next/es/select/style/css.mjs";
import "tdesign-vue-next/es/slider/style/css.mjs";
import "tdesign-vue-next/es/switch/style/css.mjs";
import { campusOutfitFields } from "./campus-outfit.mjs";
import { button } from "./pixel-view.mjs";

const modes = [{ value: "system", label: "跟随系统" }, { value: "light", label: "浅色" }, { value: "dark", label: "深色" }];
const soundOptions = { music: "校园原声", rain: "雨天环境声", effects: "动作音效", muted: "总静音" };

function field(name, contents) {
  return h("label", { class: "pixel-setting" }, [h("span", name), contents]);
}

function soundField(title, checked, setChecked) {
  return h("div", { class: "pixel-setting pixel-setting-switch" }, [
    h("span", { "aria-hidden": true }, title),
    h("input", {
      class: "pixel-sound-input", type: "checkbox", role: "switch", "aria-label": title, checked,
      onChange: (event) => setChecked(event.currentTarget.checked),
    }),
    h(Switch, { size: "small", modelValue: checked, "aria-hidden": true }),
  ]);
}

export function controlsPanel({ theme, setTheme, visualZoom, setVisualZoom, audio, setAudio, resumeAudio, openWardrobe, renderWeather, openAlbum, restoreTrip, keepTrip, clean, credit }) {
  return [
    h("section", { class: "pixel-settings-section" }, [
      h("h2", "画面"),
      renderWeather?.(),
      field("界面主题", h(Select, { modelValue: theme, options: modes, "onUpdate:modelValue": setTheme })),
      visualZoom != null && field("漫游视野", h(Slider, { modelValue: Math.round(visualZoom * 100), min: 100, max: 230, step: 5,
        tooltipProps: { showArrow: false }, "onUpdate:modelValue": (value) => setVisualZoom(value / 100) })),
    ]),
    audio && h("section", { class: "pixel-settings-section" }, [
      h("h2", "声音"),
      ...Object.entries(soundOptions).map(([name, title]) =>
        soundField(title, audio[name] === true, (value) => setAudio(name, value))),
      field("音量", h(Slider, { modelValue: audio.volume, min: 0, max: 100, step: 5,
        "onUpdate:modelValue": (value) => setAudio("volume", value) })),
      (audio.pausedBySystem || audio.musicIssue || audio.contextIssue) &&
        button("恢复声音", resumeAudio, { variant: "outline" }),
    ]),
    h("section", { class: "panel-actions" }, [
      openWardrobe && button("换装", openWardrobe, { variant: "outline" }),
      button("本机相册", openAlbum, { variant: "outline" }),
      restoreTrip && button("恢复上次位置", restoreTrip, { variant: "outline" }),
      keepTrip && button("从这里继续", keepTrip, { variant: "outline" }),
      button("清屏", clean, { variant: "outline" }),
    ]),
    h("p", { class: "muted" }, credit),
  ];
}

export function wardrobePanel({ draft, update, attach, save, cancel }) {
  return [
    h("canvas", { class: "pixel-wardrobe-preview", width: 150, height: 190, ref: attach,
      role: "img", "aria-label": "校服和装扮预览" }),
    ...campusOutfitFields.map(({ key, label, options }) => field(key === "grade" ? "校服款式" : label,
      h(Select, { modelValue: draft[key], options, "onUpdate:modelValue": (value) => update(key, value) }))),
    h("div", { class: "panel-actions" }, [
      button("保存装扮", save, { theme: "primary" }),
      button("取消", cancel, { variant: "text" }),
    ]),
  ];
}
