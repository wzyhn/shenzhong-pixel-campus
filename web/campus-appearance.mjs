import { grades, hairstyles, hairColors, skinColors, campusOutfitFields as fields, defaultCampusOutfit } from "./campus-outfit.mjs";
export { defaultCampusOutfit, setupCampusOutfit } from "./campus-outfit.mjs";
function span(source, prefix, suffix) {
  const start = source.indexOf(prefix);
  if (start < 0 || source.indexOf(prefix, start + prefix.length) >= 0) throw new Error("Original campus avatar trace point changed");
  const end = source.indexOf(suffix, start + prefix.length);
  if (end < 0) throw new Error("Original campus avatar trace point changed");
  return source.slice(start + prefix.length, end);
}

export function buildCampusAvatarModule(originalHtml) {
  const html = String(originalHtml);
  const verify = (actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("Original campus appearance options changed");
  };
  const originalGrades = span(html, 'id="fGrade">', "</select>");
  verify([...originalGrades.matchAll(/<option>([^<]+)<\/option>/g)].map(match => match[1]), grades);
  const originalHair = span(html, 'id="fHair">', "</div>");
  verify([...originalHair.matchAll(/<button data-v="([^"]+)">([^<]+)<\/button>/g)]
    .map(([, value, label]) => ({ value, label })), hairstyles);
  const originalHairColors = JSON.parse(span(html, "const Zl=", ",tn="));
  const originalSkinColors = JSON.parse(span(html, ",tn=", ",en={name:"));
  verify(originalHairColors, hairColors.map(item => item.value));
  verify(originalSkinColors, skinColors.map(item => item.value));
  const startPainter = "function Qt(t,e,l,n,i,o,a){";
  const originalPainter = startPainter + span(html, startPainter, "const Zt=[];let le=");
  const originalUniform = span(html, "const $t=", ",Kt={me:");
  const drawStart = 'if("none"===ln("start").style.display)return;';
  const originalPortrait = span(html, drawStart, ",requestAnimationFrame(t)});const An=");
  return [
    "// Generated from the authorized B401 portrait and sprite painters.",
    "let _t = 0;",
    originalPainter,
    "const uniform = " + originalUniform + ";",
    "export function drawCampusAvatar(In, Pn, e, outfit) {",
    "  _t = e;",
    "  const Tn = { ...uniform, hs: outfit.hair, hair: outfit.hairC, skin: outfit.skin };",
    "  " + originalPortrait,
    "}",
    "",
  ].join("\n");
}

export function mountCampusAppearance({ doc, design, loadPainter = () => import("./campus-avatar-original.mjs") }) {
  const window = doc.defaultView;
  const selected = { ...defaultCampusOutfit };
  const preview = doc.createElement("figure");
  preview.className = "campus-avatar-preview";
  const scene = doc.createElement("div");
  scene.className = "campus-avatar-scene";
  const canvas = doc.createElement("canvas");
  canvas.width = 150;
  canvas.height = 190;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "深中校服人物预览");
  const caption = doc.createElement("figcaption");
  const displayName = doc.createElement("strong");
  displayName.setAttribute("dir", "auto");
  const description = doc.createElement("span");
  scene.append(canvas);
  caption.append(displayName, description);
  preview.append(scene, caption);
  const context = canvas.getContext("2d");
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const controls = [];
  let painter;
  let timer;
  let stopped = false;

  function describe(nickname) {
    displayName.textContent = nickname.trim() || "新同学";
    description.textContent = selected.grade + " · 深中校服";
  }

  function redraw(time) {
    if (painter) painter(context, canvas, reduced?.matches ? 0 : time, selected);
  }

  function animate(time) {
    if (stopped) return;
    redraw(time);
    timer = window.requestAnimationFrame(animate);
  }

  const inputs = fields.map(({ key, label, options }) => {
    const row = doc.createElement("div");
    row.className = "campus-setup-field";
    const text = doc.createElement("label");
    text.htmlFor = "campus-outfit-" + key;
    text.textContent = label;
    const control = design.select({
      id: text.htmlFor, label, options, value: selected[key],
      onChange(value) {
        if (stopped || !options.some(option => option.value === value)) return;
        selected[key] = value;
        control.setValue(value);
        description.textContent = selected.grade + " · 深中校服";
        redraw(window.performance.now());
      },
    });
    controls.push(control);
    row.append(text, control.element);
    return row;
  });

  describe("");
  const ready = loadPainter().then(({ drawCampusAvatar }) => {
    if (stopped) return;
    if (!context || typeof drawCampusAvatar !== "function") throw new Error("Original avatar preview unavailable");
    painter = drawCampusAvatar;
    redraw(window.performance.now());
    if (!reduced?.matches) timer = window.requestAnimationFrame(animate);
  });
  return {
    ready, preview, inputs, describe,
    value: () => ({ ...selected }),
    setDisabled(disabled) { for (const control of controls) control.setDisabled(disabled); },
    destroy() {
      stopped = true;
      if (timer !== undefined) window.cancelAnimationFrame(timer);
      for (const control of controls) control.destroy();
    },
  };
}



export function connectCampusDressPreview(child, loadPainter = () => import("./campus-avatar-original.mjs")) {
  const doc = child.document;
  const wardrobe = doc.getElementById("start");
  const canvas = doc.getElementById("pvc");
  const context = canvas?.getContext("2d");
  if (!wardrobe || !context) return () => {};
  const reduced = child.matchMedia?.("(prefers-reduced-motion: reduce)");
  let disposed = false;
  let loading;
  let painter;
  let frame;
  const showing = () => !disposed && doc.body.classList.contains("pp-dress");

  function repaint(time = child.performance.now()) {
    if (!showing() || !painter) return;
    const outfit = child.__ppEngine?.appearance();
    if (outfit) painter(context, canvas, reduced?.matches ? 0 : time, outfit);
  }

  function animate(time) {
    frame = undefined;
    repaint(time);
    schedule();
  }

  function schedule() {
    if (showing() && painter && !reduced?.matches && frame === undefined) {
      frame = child.requestAnimationFrame(animate);
    }
  }

  function cancelFrame() {
    if (frame === undefined) return;
    child.cancelAnimationFrame(frame);
    frame = undefined;
  }

  function refresh() {
    if (!showing()) {
      cancelFrame();
      return;
    }
    if (!painter) {
      loading ??= loadPainter().then(({ drawCampusAvatar }) => {
        if (disposed || typeof drawCampusAvatar !== "function") return;
        painter = drawCampusAvatar;
        refresh();
      }).catch(() => { loading = undefined; });
      return;
    }
    repaint();
    schedule();
  }

  function onSelection() {
    repaint();
  }

  const observer = new child.MutationObserver(refresh);
  observer.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  // Run after the packaged select/click handlers update their original model.
  for (const event of ["change", "click"]) wardrobe.addEventListener(event, onSelection);
  refresh();

  return () => {
    disposed = true;
    cancelFrame();
    observer.disconnect();
    for (const event of ["change", "click"]) wardrobe.removeEventListener(event, onSelection);
  };
}
