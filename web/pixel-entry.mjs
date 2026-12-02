import { consumeNativePixelLaunch } from "./pixel-native-launch.mjs";

const workbench = location.pathname === "/pixel-workbench";
const launch = consumeNativePixelLaunch(location, history);
const name = workbench ? "workbench" : "player";
const showError = (message) => { document.querySelector("#app").textContent = message; };

if (launch && (!launch.scrubbed || workbench)) {
  showError("暂时无法打开像素校园。请返回小程序后重新进入。");
} else {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/pixel/" + name + ".css";
  document.head.append(link);
  const load = workbench ? import("/pixel/workbench.js") : import("/pixel/player.js").then(({ mountPixelPlayer }) => mountPixelPlayer(launch));
  load.catch(() => showError(launch ? "暂时打不开校园。请返回小程序后重新进入。" : "暂时打不开校园。请刷新重试。"));
}
