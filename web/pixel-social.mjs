import { h } from "vue";
import Input from "tdesign-vue-next/es/input/input.mjs";
import Select from "tdesign-vue-next/es/select/select.mjs";
import { button } from "./pixel-view.mjs";
import { MAX_CAMPUS_CHAT_TEXT, campusChannelAccess, campusEmotes, campusPhrases, messageText, reportReasons, validMessage, validPosition } from "./pixel-social-model.mjs";
import { pixelAccountPrincipal, pixelSocialViewerGrant, samePixelSocialGrant } from "./pixel-account.mjs";
import { openLivePresence } from "./pixel-presence.mjs";

export function openCampusRoom(scene, { getPosition, update, allowPreview, requiredPrincipal,
  getVerifiedGrant = () => null, pointAllowed = () => true }) {
  const path = "/pixel/social/" + encodeURIComponent(scene.id);
  const capabilities = scene.capabilities || {};
  const presenceOnly = capabilities.chat !== "public" && capabilities.presence === "public";
  const controller = new AbortController();
  const empty = { campus: scene.id, mode: "closed", chat: false, presence: false, peers: [], messages: [], events: [],
    viewer: null, positionPublic: false, joinedPresence: false, notices: [], follow: null, presenceNickname: "", presenceCount: 0,
    canRead: false, canWrite: false };
  let latest = empty, next, busy = false, queue = Promise.resolve();
  let tab;
  let pageHidden = false;
  let requestedRoom = false;
  let networkRevision = 0;
  let activeRequest;
  let rosterRequest, publicRoster;
  let rosterReadAfter = 0;
  let lastStatus = "connecting";
  const livePresence = openLivePresence({ path, getPosition, pointAllowed, onExpired(scope) {
    if (samePixelSocialGrant(scope, getVerifiedGrant())) endSession();
  }, update() {
    if (latest.mode === "live") apply(latest, lastStatus);
  } });

  function approve(payload) {
    if (payload?.campus !== scene.id || !(payload.mode === "live" || (allowPreview && !requiredPrincipal && payload.mode === "preview"))) return empty;
    const scoped = payload.mode === "live" ? { ...payload,
      chat: payload.chat === true && capabilities.chat === "public",
      presence: payload.presence === true && capabilities.presence === "public",
    } : payload;
    const access = campusChannelAccess(scoped);
    const allowedPoint = (point) => validPosition(point, scene.world) && pointAllowed(point);
    const peers = access.presence && Array.isArray(payload.peers) ? payload.peers.filter((person) => person?.id && person.nickname).slice(0, 40).map((person) => ({
      id: person.id, nickname: String(person.nickname).slice(0, 36), ...(allowedPoint(person.point) ? { point: person.point } : {}),
    })) : [];
    const messages = access.read && Array.isArray(payload.messages) ? payload.messages.filter((post) =>
      post.id && post.author?.id && post.author.nickname && validMessage(post.text)).slice(-80) : [];
    const events = access.read && Array.isArray(payload.events) ? payload.events.filter((event) =>
      event.id && event.author?.id && campusEmotes.includes(event.emoji)).slice(-70) : [];
    return { ...empty, ...scoped, viewer: access.viewer, presence: access.presence, canRead: access.read, canWrite: access.write,
      positionPublic: Boolean(access.presence && access.viewer && payload.positionPublic), peers, messages, events,
      follow: null, presenceNickname: "" };
  }

  async function request(body, grant) {
    const timeout = activeRequest = new AbortController();
    const cancel = () => timeout.abort();
    controller.signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, body?.action === "send" ? 12000 : 6500);
    if (controller.signal.aborted) cancel();
    try {
      const target = !body && presenceOnly && latest.mode !== "preview" ? path + "/presence/access" : path;
      let result = await fetch(target, {
        credentials: grant || allowPreview ? "same-origin" : "omit", cache: "no-store", signal: timeout.signal,
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      if (target !== path && result.status === 404 && allowPreview) {
        result = await fetch(path, { credentials: "same-origin", cache: "no-store", signal: timeout.signal });
      }
      if (result.status === 404 && !body) return null;
      const payload = await result.json().catch(() => null);
      if (!result.ok) {
        const reason = payload?.data?.reason;
        const message = reason === "pixel_chat_pending" ? "消息正在审核，可以稍后重试同一次发送" :
          reason === "pixel_chat_removed" ? "这条消息已撤回，请重新编辑" :
          reason === "pixel_chat_rejected" ? "这条消息未通过审核" : payload?.message;
        const error = new Error(message || "校园频道连接失败");
        error.sessionExpired = result.status === 401 && body?.action !== "signin";
        throw error;
      }
      if (!body && payload?.campus === scene.id && payload.mode === "closed") return null;
      return approve(payload);
    } finally { activeRequest = undefined; clearTimeout(timer); controller.signal.removeEventListener("abort", cancel); }
  }

  function apply(data, status) {
    if (controller.signal.aborted) return;
    const priorGrant = pixelSocialViewerGrant(latest.viewer);
    latest = data;
    lastStatus = status;
    if (priorGrant && !samePixelSocialGrant(priorGrant, pixelSocialViewerGrant(data.viewer))) void livePresence.leave();
    if (data.mode === "live" && data.presence && status === "connected") latest = { ...data, ...livePresence.state };
    update({ ...latest, publicRoster: status === "connected" ? publicRoster : null }, status);
  }

  async function readRoster() {
    if (capabilities.presence !== "public" || latest.mode === "preview" || rosterRequest ||
        Date.now() < rosterReadAfter || controller.signal.aborted) return;
    const request = rosterRequest = new AbortController();
    rosterReadAfter = Date.now() + 10000;
    const timeout = setTimeout(() => request.abort(), 3500);
    try {
      const response = await fetch(path + "/presence/roster", { credentials: "omit", cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error("在线名单暂不可用");
      const { data } = await response.json();
      if (!Number.isSafeInteger(data?.count) || data.count < 0 || !Array.isArray(data.players)) throw new Error("在线名单格式无效");
      const players = data.players.slice(0, 64).flatMap((player, index) => {
        const nickname = player?.nickname;
        if (typeof nickname !== "string" || !nickname.trim()) return [];
        return [{ id: "roster-" + index, nickname: Array.from(nickname.trim()).slice(0, 32).join("") }];
      });
      if (rosterRequest === request) publicRoster = { count: data.count, players };
    } catch {
      if (rosterRequest === request) publicRoster = null;
    } finally {
      clearTimeout(timeout);
      if (rosterRequest === request) {
        rosterRequest = undefined;
        if (!pageHidden && !document.hidden) apply(latest, lastStatus);
      }
    }
  }

  function stopRosterRead() {
    rosterRequest?.abort();
    rosterRequest = undefined;
    rosterReadAfter = 0;
  }

  function showOffline() {
    void livePresence.leave();
    apply({ ...latest, peers: [], messages: latest.mode === "preview" ? latest.messages : [], events: [], viewer: null,
      notices: [], positionPublic: false, joinedPresence: false, follow: null, presenceNickname: "", presenceCount: 0,
      canRead: latest.mode === "preview" && latest.canRead, canWrite: false }, "offline");
  }

  function endSession() {
    tab = undefined;
    void livePresence.leave();
    apply({ ...empty, mode: latest.mode, chat: latest.chat, loginPath: latest.loginPath }, "session-expired");
  }

  function execute(body, expectedViewer, isCurrent = () => true) {
    const revision = networkRevision;
    const liveMutation = body && latest.mode === "live";
    // A room response can describe the current Cookie, but cannot rebind this page to it.
    const grant = getVerifiedGrant();
    const changed = () => !samePixelSocialGrant(grant, getVerifiedGrant());
    const task = queue.catch(() => {}).then(async () => {
      if (!isCurrent()) throw new Error("本次登录已结束");
      if (controller.signal.aborted || navigator.onLine === false || revision !== networkRevision) throw new Error("网络已断开");
      if (body && !liveMutation && latest.mode !== "preview") throw new Error("校园频道暂不可用");
      if (liveMutation && (changed() || !samePixelSocialGrant(grant, pixelSocialViewerGrant(latest.viewer)))) {
        throw new Error("当前网页登录已切换");
      }
      const heartbeat = body?.action === "heartbeat";
      if (heartbeat && body.tab !== tab) return latest;
      const payload = liveMutation ? { ...body, expected_principal_id: grant.principal, expected_challenge_id: grant.challenge } : body;
      const result = await request(payload, grant).catch((error) => {
        if (isCurrent() && revision === networkRevision && error.sessionExpired && grant && !changed()) endSession();
        throw error;
      });
      if (!isCurrent()) throw new Error("本次登录已结束");
      if (controller.signal.aborted || revision !== networkRevision) throw new Error("网络已断开，请重试");
      if (heartbeat && body.tab !== tab) return latest;
      if (liveMutation && changed()) throw new Error("当前网页登录已切换");
      let data = result ?? empty;
      const currentGrant = getVerifiedGrant();
      const receivedGrant = pixelSocialViewerGrant(data.viewer);
      // A disabled room carries no assertion about the login. A live room may
      // only expose private data after the account verifier confirmed this grant.
      if (result !== null && currentGrant && (data.mode !== "live" || !samePixelSocialGrant(currentGrant, receivedGrant))) {
        if (changed()) throw new Error("当前网页登录已切换");
        endSession();
        throw Object.assign(new Error("网页会话已切换"), { sessionExpired: true });
      }
      if (data.mode === "live" && !currentGrant && data.viewer) {
        data = { ...empty, mode: data.mode, chat: data.chat, loginPath: data.loginPath };
      }
      if (expectedViewer && pixelAccountPrincipal(data.viewer) !== expectedViewer) {
        throw Object.assign(new Error("当前账号与本次操作不一致"), { accountSessionMismatch: true });
      }
      if (body && data.mode === "closed") throw new Error("校园频道操作结果未确认");
      if (liveMutation && body.action === "block") livePresence.clearPeers();
      apply(data, data.mode === "closed" ? "closed" : "connected");
      return data;
    });
    queue = task;
    return task;
  }

  async function tick() {
    const hidden = pageHidden || document.hidden;
    if (controller.signal.aborted || busy || (hidden && requestedRoom)) return;
    if (navigator.onLine === false) { showOffline(); return; }
    // Some hosts mark a new WebView hidden before painting it. The first
    // read can discover room availability without starting presence.
    requestedRoom = true;
    busy = true;
    const revision = networkRevision;
    if (!hidden) void readRoster();
    const currentTab = !hidden && latest.mode === "preview" && latest.viewer && latest.presence ? (tab ??= crypto.randomUUID()) : undefined;
    try {
      const point = latest.positionPublic ? getPosition() : undefined;
      await execute(currentTab ? { action: "heartbeat", tab: currentTab, point } : null);
    } catch (error) {
      if (revision !== networkRevision || controller.signal.aborted || pageHidden || document.hidden ||
          (currentTab && currentTab !== tab)) return;
      if (error.sessionExpired) return;
      // Expire transient positions and detach old permissions until the next session check.
      showOffline();
    } finally {
      busy = false;
      if (!controller.signal.aborted && !pageHidden && !document.hidden && navigator.onLine !== false) {
        clearTimeout(next);
        const delay = revision !== networkRevision ? 0 : latest.mode === "closed" ? 11000 : latest.viewer ? 2300 : 4900;
        next = setTimeout(tick, delay);
      }
    }
  }

  function leave() {
    const released = livePresence.leave();
    if (!tab) return released;
    const body = JSON.stringify({ action: "leave", tab });
    tab = undefined;
    if (latest.mode !== "preview") return released;
    void fetch(path, { method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" }, body }).catch(() => {});
    return released;
  }

  function visibility() {
    clearTimeout(next);
    if (document.hidden) { stopRosterRead(); leave(); }
    else void tick();
  }

  function suspend() { pageHidden = true; clearTimeout(next); stopRosterRead(); leave(); }
  function resume() { pageHidden = false; visibility(); }
  function offline() {
    ++networkRevision;
    clearTimeout(next);
    activeRequest?.abort();
    stopRosterRead();
    publicRoster = null;
    tab = undefined;
    showOffline();
  }

  document.addEventListener("visibilitychange", visibility);
  addEventListener("pagehide", suspend);
  addEventListener("pageshow", resume);
  addEventListener("online", visibility);
  addEventListener("offline", offline);
  void tick();
  return {
    async action(action, data = {}) {
      if (action === "follow" && latest.mode !== "live") throw new Error("当前同游暂未开放结伴");
      if (latest.mode === "live" && ["join", "visibility", "react", "leave", "invite", "follow"].includes(action)) {
        if (!latest.presence && action !== "leave") throw new Error("这个校区的同游未开放");
        if (action === "leave") return livePresence.leave();
        const grant = getVerifiedGrant();
        if (!samePixelSocialGrant(grant, pixelSocialViewerGrant(latest.viewer))) throw new Error("当前网页登录已切换");
        return livePresence.action(action, data, grant);
      }
      const result = await execute({ action, ...data });
      if (action === "signin" || action === "visibility") {
        clearTimeout(next);
        if (!busy) void tick();
      }
      return result;
    },
    refresh: visibility,
    reload: (viewer, isCurrent) => execute(null, viewer, isCurrent),
    resetGrant() {
      ++networkRevision;
      activeRequest?.abort();
      void livePresence.leave();
      apply({ ...empty, mode: latest.mode, chat: latest.chat, loginPath: latest.loginPath }, "connecting");
      visibility();
    },
    leave,
    endSession(expected) {
      if (pixelAccountPrincipal(latest.viewer) !== expected) return;
      ++networkRevision;
      activeRequest?.abort();
      void livePresence.leave();
      endSession();
    },
    stop() { clearTimeout(next); controller.abort(); stopRosterRead(); leave(); document.removeEventListener("visibilitychange", visibility);
      removeEventListener("pagehide", suspend); removeEventListener("pageshow", resume);
      removeEventListener("online", visibility); removeEventListener("offline", offline); },
  };
}

const followLabels = {
  incoming: ["想跟随你", "拒绝"],
  outgoing: ["已邀请", "撤回邀请"],
  following: ["正在跟随", "停止跟随"],
  leading: ["正在跟随你", "结束结伴"],
};

export function followControls({ pair, peer, paused, nearby, busy, notice, action }) {
  if (!pair || !peer) return null;
  const [status, stopLabel] = followLabels[pair.state];
  const nameFirst = ["incoming", "leading"].includes(pair.state);
  const name = h("strong", { "data-pixel-private": "" }, peer.nickname);
  return h("div", { class: "pixel-follow" }, [
    h("p", { class: "pixel-follow-status", role: "status" }, [nameFirst && name,
      pair.state === "following" && paused ? "跟随已暂停" : status, !nameFirst && name,
      pair.state === "outgoing" && "带路"]),
    h("div", { class: "pixel-follow-actions" }, [
      pair.state === "incoming" && button("同意带路", () => action("accept", pair),
        { class: "pixel-follow-accept", size: "small", theme: "primary", disabled: busy || !nearby }),
      button(stopLabel, () => action("stop", pair), { class: "pixel-follow-stop", size: "small", variant: "outline" }),
    ]),
    notice && h("p", { class: "pixel-follow-notice", role: "status" }, notice),
  ]);
}

function nicknameTone(id) {
  const colors = ["#a8e5bf", "#ffc37f", "#b8dafe", "#f5b8d9", "#dfc8fb"];
  const hash = Array.from(id || "").reduce((state, char) => (state * 31 + char.charCodeAt(0)) >>> 0, 0);
  return colors[hash % colors.length];
}

function onlineClassmates(snapshot) {
  const self = snapshot?.viewer;
  const peers = snapshot?.peers || [];
  const joined = self && (snapshot.joinedPresence || peers.some(({ id }) => id === self.id));
  if (!joined) return snapshot?.mode === "preview" ? peers : snapshot?.publicRoster?.players || [];
  return [{ id: self.id, nickname: snapshot.presenceNickname || self.nickname, self: true },
    ...peers.filter(({ id }) => id !== self.id)];
}

export function channelHud({ map, snapshot, state, roster, rosterEnabled, showFeed, arrived, outgoingEmote }) {
  const available = snapshot && snapshot.mode !== "closed";
  const connected = available && state === "connected";
  const visible = connected && showFeed;
  const online = state === "offline" ? [] : onlineClassmates(snapshot);
  const namedRoster = snapshot?.mode === "preview" || snapshot?.joinedPresence || snapshot?.publicRoster;
  const count = snapshot?.joinedPresence ? Math.max(online.length, snapshot.presenceCount || 0) :
    snapshot?.publicRoster?.count ?? online.length;
  const cutoff = Date.now() - 12000;
  const reactions = visible ? snapshot.events.slice(-3).filter(({ author }) => author.id !== outgoingEmote?.author.id) : [];
  const recent = visible ? [...snapshot.messages.slice(-3), ...reactions.map((event) => ({ ...event, text: event.emoji }))]
    .filter((item) => item.at >= cutoff).sort((a, b) => a.at - b.at).slice(-3) : [];
  return [
    h("div", { class: "pixel-side-hud" }, [
      h("div", { class: "pixel-campus-radar" }, [map,
      (rosterEnabled || available) && h("div", { class: "pixel-channel-hud" }, [
        online.length > 0 && h("ul", { class: "pixel-channel-roster", "aria-label": "当前在线同学" },
          online.slice(0, 3).map((peer) => h("li", { key: peer.id, "data-pixel-private": "" }, [
            h("span", { class: "pixel-channel-name" }, peer.nickname),
            peer.self && h("span", { class: "pixel-channel-self" }, "我"),
          ]))),
        button(namedRoster && state !== "offline" ? "在线 " + count + " 人" : "在线名单", roster,
          { icon: "peers", variant: "text", class: "pixel-roster-open", ariaLabel: "在线名单", title: "查看全部在线同学" }),
      ])]),
    ]),
    !available && h("div", { class: "pixel-solo" }, state === "offline" ? "离线 · 可单人漫游" : "单人试玩"),
    (outgoingEmote || visible && (arrived || recent.length)) ? h("div", { class: "pixel-public-feed", "aria-label": "最新公屏消息", "data-pixel-private": "" }, [
      visible && arrived && h("p", { class: "pixel-feed-line pixel-arrival" }, arrived),
      ...recent.map((message) => h("p", { key: message.id, class: "pixel-feed-line" }, [
        h("strong", { style: { color: nicknameTone(message.author.id) } }, message.author.nickname), h("span", { dir: "auto" }, message.text),
      ])),
      outgoingEmote && h("p", { class: "pixel-feed-line pixel-outgoing-emote", role: "status", "aria-label": "已发送表情 " + outgoingEmote.emoji },
        [h("strong", "我"), h("span", outgoingEmote.emoji)]),
    ]) : null,
  ];
}

function accountNotice(snapshot, start) {
  if (snapshot.viewer || !start) return null;
  return h("div", { class: "pixel-channel-signin" }, [
    h("p", { class: "muted" }, snapshot.mode === "preview" ? "游客可看消息。发言与同游使用本机联调账号。" : "登录后查看校园公屏和参与同游。"),
    button(snapshot.mode === "preview" ? "登录联调账号" : "登录校里校外", start, { theme: "primary" }),
  ]);
}

export function channelPanel(params) {
  const { snapshot, connected, offlineDraft, busy, draft, setDraft, send, start, position, notice,
    revoke, block, activeReport, beginReport, cancelReport, reason, setReason, report, historyRef } = params;
  const viewer = snapshot.viewer;
  const canWrite = connected && snapshot.canWrite;
  const canEdit = canWrite || offlineDraft;
  const canModerate = connected && viewer && snapshot.canRead;
  return [
    h("p", { class: "muted" }, snapshot.mode === "preview" ? "本机联调房 · 仅用于验证互动" : "校园公屏"),
    snapshot.canRead && h("div", { class: "pixel-chat-history", ref: historyRef, role: "log", tabindex: 0, "aria-label": "校园公屏历史" },
      snapshot.messages.length ? snapshot.messages.map((message) => h("article", { class: "pixel-chat-row", key: message.id }, [
        h("div", { class: "pixel-chat-row-body", "data-pixel-private": "" }, [
          h("strong", message.author.nickname),
          h("p", { dir: "auto" }, message.text),
        ]),
        canModerate && h("div", { class: "pixel-chat-actions" }, [
          message.own ? button("撤回", () => revoke(message), { size: "small", variant: "text", theme: "danger", disabled: busy })
            : [button("举报", () => beginReport(message.id), { size: "small", variant: "text", disabled: busy }),
              button("屏蔽", () => block(message.author), { size: "small", variant: "text", disabled: busy })],
        ]),
      ])) : [h("p", { class: "muted" }, connected ? "暂无公开消息" : "校园频道连接中断")]),
    activeReport && canModerate && h("div", { class: "pixel-report" }, [
      h(Select, { modelValue: reason, options: reportReasons, "onUpdate:modelValue": setReason }),
      button("提交举报", report, { theme: "danger", disabled: busy }),
      button("取消", cancelReport, { variant: "text", disabled: busy }),
    ]),
    canEdit && h("form", { class: "pixel-chat-composer", onSubmit: (event) => { event.preventDefault(); if (canWrite) send(); } }, [
      h("input", {
        class: "t-input__inner", value: draft, placeholder: "说点什么", "aria-label": "发到公屏",
        onInput: (event) => {
          if (!event.isComposing) {
            const value = Array.from(event.target.value).slice(0, MAX_CAMPUS_CHAT_TEXT).join("");
            if (value !== event.target.value) event.target.value = value;
            setDraft(value);
          }
        },
        onCompositionstart: (event) => { event.target.dataset.composing = "true"; },
        onCompositionend: (event) => { delete event.target.dataset.composing; setDraft(event.target.value); },
        onKeydown: (event) => {
          if (event.key === "Enter" && (event.isComposing || event.keyCode === 229 || event.target.dataset.composing)) event.preventDefault();
        },
      }),
      button("发送", send, { theme: "primary", disabled: !canWrite || busy || !validMessage(messageText(draft)) }),
    ]),
    canEdit && h("p", { class: "muted", "data-pixel-draft-count": "" },
      offlineDraft ? "离线 · 草稿仍保留" : `${Array.from(messageText(draft)).length}/${MAX_CAMPUS_CHAT_TEXT}`),
    !viewer && !offlineDraft && accountNotice(snapshot, start),
    viewer && !canWrite && h("p", { class: "muted" }, "当前连接不可发言"),
    notice && h("p", { class: "action-message", role: "status" }, notice),
    position && h("p", { class: "muted" }, position),
  ];
}

export function emojiPanel({ emotes = campusEmotes, pick, phrase, canSend, canReact = canSend, snapshot, start, notice }) {
  return [
    !snapshot.viewer && accountNotice(snapshot, start),
    h("div", { class: "pixel-emoji-grid", "aria-label": "表情" }, emotes.map((glyph) => button(glyph, () => pick(glyph),
      { disabled: !canReact, variant: "light", title: glyph, key: glyph }))),
    h("div", { class: "pixel-quick-phrases", "aria-label": "发送短语" }, campusPhrases.map((text) =>
      button(text, () => phrase(text), { disabled: !canSend, variant: "outline", title: "发送「" + text + "」", key: text }))),
    notice && h("p", { class: "action-message", role: "status" }, notice),
  ];
}

export function rosterPanel({ snapshot, busy, position, setVisibility, join, leave, invite, invitePlace, openInvite,
  find, showFeed, setFeed, signout, start, connected, offline }) {
  const inRoom = snapshot?.mode === "preview" || snapshot?.joinedPresence;
  const peers = onlineClassmates(snapshot);
  return [
    peers.length ? h("div", { class: "pixel-roster" }, peers.map((peer) =>
      h("div", { class: "pixel-roster-row", key: peer.id }, [
        h("div", [h("strong", { "data-pixel-private": "" }, peer.nickname + (peer.self ? " · 我" : "")),
          inRoom && h("span", { class: "muted" }, (peer.self ? snapshot.positionPublic : peer.point) ? "已公开像素位置" : "位置未公开")]),
        peer.point && !peer.self && h("div", { class: "pixel-roster-actions" }, [
          button("找同学", () => find(peer), { variant: "light", theme: "primary" }),
        ]),
      ]))) : h("p", { class: "muted", role: "status" }, offline ? "离线时无法刷新在线名单。" :
        connected && (inRoom || snapshot?.publicRoster) ? "暂无在线同学。" : "在线名单暂不可用。"),
    snapshot?.viewer && snapshot.presence && !inRoom && h("p", { class: "muted" }, "加入后，访客可以看见你的校园昵称。位置默认隐藏。"),
    h("div", { class: "panel-actions" }, [
      start && !snapshot?.viewer && (snapshot?.presence || snapshot?.loginPath) && button(snapshot.mode === "preview" ? "登录联调账号" : "登录校里校外", start,
        { variant: "text", disabled: busy || !connected }),
      snapshot?.viewer && snapshot.presence && !inRoom && button("加入同游", join,
        { theme: "primary", disabled: busy || !connected }),
      snapshot?.viewer && snapshot.presence && inRoom && button(snapshot.positionPublic ? "隐藏像素位置" : "公开像素位置",
        () => setVisibility(!snapshot.positionPublic), { theme: "primary", variant: "outline", disabled: busy || !connected }),
      snapshot?.mode === "live" && snapshot.joinedPresence && button("离开同游", leave, { variant: "text", disabled: busy }),
      invite && button("邀请到这里", invite, { variant: "text", disabled: busy || !connected }),
      button(showFeed ? "隐藏公屏滚动消息" : "显示公屏滚动消息", () => setFeed(!showFeed), { variant: "text" }),
      signout && snapshot.viewer && button(snapshot.mode === "preview" ? "退出联调账号" : "退出网页版登录", signout,
        { variant: "text", disabled: busy || !connected }),
    ]),
    position && h("p", { class: "muted", role: "status" }, position),
    ...((snapshot?.notices || []).filter((item) => item.type === "invite").slice(-2).map((notice) => {
      const place = invitePlace?.(notice.place_id);
      return place && h("div", { key: notice.id, class: "pixel-roster-row" }, [
        h("span", { "data-pixel-private": "" }, notice.nickname + " 邀请你到" + place.name),
        button("查看地点", () => openInvite(notice.place_id), { variant: "text" }),
      ]);
    })),
  ];
}

export function signinPanel({ value, change, sign, busy, snapshot, login, accountBusy, handoff, confirm, qrFailed, onQRFail, restart }) {
  if (snapshot?.mode !== "preview") {
    const waiting = handoff?.state === "pending";
    const approved = handoff?.state === "approved" || handoff?.state === "issued";
    const target = handoff?.confirmation;
    const waitingText = target?.qr ? "用微信扫小程序码，确认后回到此页。" : "在微信小程序确认后，回到当前页面继续。";
    const status = waiting ? (qrFailed ? "暂时无法生成登录码，可以重新发起。" : waitingText) : approved
      ? (handoff.approvedName ? handoff.approvedName + " 已确认" : "账号已确认")
      : handoff?.state === "expired" ? "这次申请已过期" : handoff ? "这次申请已结束" :
      login ? (accountBusy ? "正在准备微信小程序登录" : "用校里校外账号继续。") : "登录暂不可用，可以继续逛校园。";
    return [
      h("p", { class: "muted", role: "status", "data-pixel-private": approved ? "" : undefined }, status),
      waiting && target?.qr && !qrFailed && h("img", { class: "pixel-account-qr", src: target.qr, width: 180, height: 180,
        alt: "微信扫码确认本次登录", "data-pixel-secret": "", onError: onQRFail }),
      waiting && target?.qr && qrFailed && login && button("重新发起", restart, { theme: "primary", disabled: accountBusy }),
      waiting && target?.href && button("前往微信小程序", undefined, { class: "pixel-account-link", theme: "primary",
        href: target.href, target: "_blank", rel: "noopener noreferrer", disabled: accountBusy }),
      approved && button("继续登录", confirm, { theme: "primary", disabled: accountBusy }),
      !waiting && !approved && login && button(handoff ? "重新发起" : "开始登录", login, { theme: "primary", disabled: accountBusy }),
    ];
  }
  return [
    h("p", { class: "muted" }, "此凭据只用于本机联调。相同账号的多个标签页计作一人。"),
    h(Input, { modelValue: value, "onUpdate:modelValue": change, type: "password", placeholder: "联调凭据", "aria-label": "联调凭据",
      onEnter: sign }),
    h("div", { class: "panel-actions" }, [button("登录本机联调", sign, { theme: "primary", disabled: busy || !value })]),
  ];
}
