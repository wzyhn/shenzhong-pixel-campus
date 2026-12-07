const surfaces = "#ppChrome, #pp-sheet, #pp-identity, #ppCam, #pp-guess, #ppPeople, #pp-share, #ppEggSheet, #mapBox, #start";
const controls = "button, textarea, input:not([type='hidden']):not([type='range']), select";
const componentControls = ".t-button, .t-input__inner, .t-textarea__inner, .t-radio__former";
const standalone = new Set(["pp-restore", "eggClose"]);

export function connectCampusGameControls(child, design) {
  const doc = child.document;
  const mounted = new WeakSet();
  const selects = new Map();

  function bindSelect(native) {
    const name = native.getAttribute("aria-label") ||
      native.labels[0]?.querySelector("span")?.textContent ||
      native.parentElement.querySelector("span")?.textContent;
    const options = () => Array.from(native.options, ({ text, value, disabled }) => ({ label: text, value, disabled }));
    const picker = design.select({
      doc,
      id: native.id ? native.id + "-picker" : undefined,
      label: name,
      options: options(),
      value: native.value,
      disabled: native.disabled,
      onChange(value) {
        native.value = value;
        native.dispatchEvent(new child.Event("change", { bubbles: true }));
      },
    });
    const input = picker.element.querySelector("input");
    const focusPicker = () => input.focus({ preventScroll: true });
    const sync = () => {
      picker.setValue(native.value);
      picker.setDisabled(native.disabled);
      if (!input.getClientRects().length) picker.close();
    };
    const observer = new child.MutationObserver(() => {
      picker.setOptions(options());
      sync();
    });
    observer.observe(native, { attributes: true, childList: true, subtree: true });
    const originalTabIndex = native.getAttribute("tabindex");
    const originalAriaHidden = native.getAttribute("aria-hidden");
    native.tabIndex = -1;
    native.setAttribute("aria-hidden", "true");
    native.classList.add("campus-native-select");
    native.after(picker.element);
    picker.element.classList.add("campus-game-select");
    native.addEventListener("focus", focusPicker);
    native.addEventListener("change", sync);
    if (doc.activeElement === native) focusPicker();
    selects.set(native, {
      sync,
      destroy() {
        observer.disconnect();
        native.removeEventListener("focus", focusPicker);
        native.removeEventListener("change", sync);
        if (originalTabIndex === null) native.removeAttribute("tabindex");
        else native.setAttribute("tabindex", originalTabIndex);
        if (originalAriaHidden === null) native.removeAttribute("aria-hidden");
        else native.setAttribute("aria-hidden", originalAriaHidden);
        native.classList.remove("campus-native-select");
        picker.destroy();
        picker.element.remove();
      },
    });
  }

  function bind(control) {
    if (mounted.has(control) || control.closest(".campus-game-field, .campus-game-select") ||
        control.matches(componentControls) || (!control.closest(surfaces) && !standalone.has(control.id))) return;
    mounted.add(control);
    if (control.localName === "select") bindSelect(control);
    else design.bindGameControl(control);
  }

  function inspect(node) {
    if (node.nodeType !== child.Node.ELEMENT_NODE || !node.isConnected) return;
    if (node.matches(controls)) bind(node);
    for (const control of node.querySelectorAll(controls)) bind(control);
  }

  const observer = new child.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) inspect(node);
    }
    for (const [native, picker] of selects) {
      if (native.isConnected) continue;
      picker.destroy();
      selects.delete(native);
    }
  });
  const refreshSelects = () => {
    for (const picker of selects.values()) picker.sync();
  };
  const theme = new child.MutationObserver(() => {
    doc.documentElement.setAttribute("theme-mode", doc.documentElement.dataset.ppTheme === "dark" ? "dark" : "light");
  });
  const body = new child.MutationObserver(refreshSelects);
  body.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  theme.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-pp-theme"] });
  doc.documentElement.setAttribute("theme-mode", doc.documentElement.dataset.ppTheme === "dark" ? "dark" : "light");
  child.addEventListener("pp:principal-change", refreshSelects);
  observer.observe(doc.body, { subtree: true, childList: true });
  inspect(doc.body);
  return () => {
    body.disconnect();
    theme.disconnect();
    observer.disconnect();
    child.removeEventListener("pp:principal-change", refreshSelects);
    for (const picker of selects.values()) picker.destroy();
    selects.clear();
  };
}
