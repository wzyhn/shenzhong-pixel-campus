import { consumeNativePixelLaunch } from "./pixel-native-launch.mjs";
import { hasNativeCampusRecovery, openNativeCampusRecovery } from "./pixel-mini-bridge.mjs";

const workbench = location.pathname === "/pixel-workbench";
const launch = consumeNativePixelLaunch(location, history);
const name = workbench ? "workbench" : "player";
const app = document.querySelector("#app");

function displayFailure(description) {
  const panel = document.createElement("main");
  panel.className = "initial";
  const card = document.createElement("section");
  card.className = "entry-failure";
  const title = document.createElement("h1");
  title.textContent = "暂时打不开校园";
  const message = document.createElement("p");
  message.textContent = description;
  card.append(title, message);
  panel.append(card);
  app.replaceChildren(panel);
  return card;
}

if (launch && (!launch.scrubbed || workbench)) {
  displayFailure("请返回小程序后重新进入。");
} else {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/pixel/" + name + ".css";
  document.head.append(link);
  const load = workbench ? import("/pixel/workbench.js") : import("/pixel/player.js").then(({ mountPixelPlayer }) => mountPixelPlayer(launch));
  load.catch(() => {
    const canRecover = hasNativeCampusRecovery(launch);
    const card = displayFailure(canRecover ? "可以切换到原生漫游，继续查看刚才的地点。"
      : launch ? "请返回小程序后重新进入。" : "请刷新重试。");
    if (!canRecover) return;
    const lifetime = new AbortController();
    window.addEventListener("pagehide", () => lifetime.abort(), { once: true });
    const action = document.createElement("button");
    action.type = "button";
    action.textContent = "使用原生漫游";
    const feedback = document.createElement("p");
    feedback.setAttribute("role", "status");
    action.addEventListener("click", async () => {
      action.disabled = true;
      feedback.textContent = "正在打开小程序";
      const result = await openNativeCampusRecovery(launch, lifetime.signal);
      if (lifetime.signal.aborted) return;
      action.disabled = false;
      feedback.textContent = result === "opened" ? "" : "请使用小程序左上角返回。";
    });
    card.append(action, feedback);
  });
}
