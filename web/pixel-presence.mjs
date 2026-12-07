import { campusEmotes, campusEmotesByID } from "./pixel-social-model.mjs";
import { samePixelSocialGrant } from "./pixel-account.mjs";

const sceneID = "hebei-shenzhou-campus";
const directions = new Set(["up", "down", "left", "right"]);
const followStates = new Set(["incoming", "outgoing", "following", "leading"]);
const emotes = Object.freeze({ ...campusEmotesByID, sparkle: "✨", hello: "你好", thanks: "谢谢" });
export const livePresenceEmotes = campusEmotes;

function wirePoint(point) {
  if (!point || !directions.has(point.dir) ||
      !Number.isFinite(point.x) || point.x <= 0 || point.x >= 1984 ||
      !Number.isFinite(point.y) || point.y <= 0 || point.y >= 2176) return null;
  return { x: point.x / 32, y: point.y / 32, direction: point.dir };
}

function roomSnapshot(data, pointAllowed, requestedAt) {
  const peers = [], events = [];
  for (const peer of Array.isArray(data.players) ? data.players : []) {
    if (typeof peer?.id !== "string" || typeof peer.nickname !== "string") continue;
    const point = { x: peer.x * 32, y: peer.y * 32, dir: peer.direction };
    const positioned = peer.hidden === false && wirePoint(point) && pointAllowed(point);
    peers.push({ id: peer.id, nickname: Array.from(peer.nickname).slice(0, 32).join(""), ...(positioned && { point }) });
    if (positioned && typeof peer.emote_id === "string" && Object.hasOwn(emotes, peer.emote)) {
      events.push({ id: peer.emote_id, author: { id: peer.id, nickname: peer.nickname }, emoji: emotes[peer.emote], at: Date.now() });
    }
  }
  const notices = (Array.isArray(data.events) ? data.events : []).filter((item) =>
    typeof item?.id === "string" && typeof item.nickname === "string" &&
    (item.type === "joined" || (item.type === "invite" && ["southwest-gate", "wenrui-garden"].includes(item.place_id))));
  const pair = data.follow;
  const followTTL = Math.min(pair?.ttl_ms, data.ttl_ms, ["following", "leading"].includes(pair?.state) ? 2800 : 12000);
  const expiresAt = requestedAt + followTTL;
  const follow = data.hidden === false && typeof pair?.id === "string" && pair.id && followStates.has(pair.state) &&
    expiresAt > performance.now() && peers.some((peer) => peer.id === pair.peer_id && peer.point)
    ? { id: pair.id, peerId: pair.peer_id, state: pair.state, expiresAt } : null;
  return { peers, events, notices, follow, presenceCount: peers.length + 1, positionPublic: data.hidden === false,
    joinedPresence: true, presenceNickname: typeof data.self_nickname === "string" ? Array.from(data.self_nickname).slice(0, 32).join("") : "" };
}

const notJoined = Object.freeze({ peers: [], events: [], notices: [], follow: null, presenceNickname: "", presenceCount: 0,
  positionPublic: false, joinedPresence: false });

export function openLivePresence({ path, getPosition, pointAllowed, update, onExpired = () => {} }) {
  let grant, leaseID = "", visible = false, generation = 0;
  let visit;
  let projection = 0;
  let closingVisibility = false;
  let followSequence = 0, stoppedFollowID = "", followExpiry;
  let next, inFlight, releasing, current = notJoined;
  function publish(state) {
    clearTimeout(followExpiry);
    if (state.follow) {
      const remaining = state.follow.expiresAt - performance.now();
      if (!state.positionPublic || state.follow.id === stoppedFollowID || remaining <= 0) state = { ...state, follow: null };
      else followExpiry = setTimeout(() => publish({ ...current, follow: null }), Math.ceil(remaining));
    }
    current = state;
    update(state);
  }

  async function send(action, scope, request, keepalive = false) {
    const response = await fetch(path + "/presence/" + action, {
      method: "POST", credentials: "same-origin", cache: "no-store", keepalive,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_principal_id: scope.principal, expected_challenge_id: scope.challenge, request }),
      signal: AbortSignal.timeout(4800),
    });
    const body = await response.json().catch(() => null);
    if (response.ok && body?.code === 0 && body.data) return body.data;
    const reason = body?.data?.reason;
    const followMessage = action === "follow" && (response.status === 429 ? "操作太快，请稍后重试" :
      reason === "pixel_presence_no_recipients" ? "这位同学暂时无法结伴，请确认双方位置已公开且在附近" :
      reason === "pixel_presence_session_conflict" ? "这次邀请已失效，或同学正在结伴" : "");
    const error = new Error(followMessage || (reason === "pixel_presence_session_conflict" ? "此账号仍有同游连接，请稍后再试" :
      reason === "pixel_presence_no_recipients" ? "当前没有可邀请的同学" :
      response.status === 401 ? "网页登录已过期" : "同游连接中断，请重新加入"));
    error.status = response.status;
    throw error;
  }

  async function submitFollow(submit, revision, verb) {
    try { return await submit(); }
    catch (error) {
      if (error.status !== 429 || revision !== generation) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (revision !== generation || (closingVisibility && verb !== "stop")) throw error;
      return submit();
    }
  }

  function release(scope, lease) {
    if (!scope || !lease) return Promise.resolve();
    const previous = releasing;
    const task = Promise.resolve(previous).then(() => send("leave", scope, { lease_id: lease }, true)).catch(() => {});
    releasing = task;
    void task.then(() => { if (releasing === task) releasing = undefined; });
    return task;
  }

  function leave() {
    ++generation;
    clearTimeout(next);
    const scope = grant, lease = leaseID;
    grant = undefined;
    leaseID = "";
    if (lease) visit = undefined;
    visible = false;
    closingVisibility = false;
    followSequence = 0;
    stoppedFollowID = "";
    if (current !== notJoined) publish(notJoined);
    return release(scope, lease);
  }

  function schedule(interval = 1000) {
    clearTimeout(next);
    if (leaseID) next = setTimeout(() => {
      void operate("heartbeat").catch(() => {});
    }, interval);
  }

  async function operate(action, detail = {}) {
    const revision = generation;
    const hiding = action === "visibility" && !detail.visible;
    if (hiding) {
      closingVisibility = true;
      visible = false;
      clearTimeout(next);
      publish({ ...current, positionPublic: false });
    }
    while (inFlight || releasing) await (inFlight || releasing).catch(() => {});
    if (revision !== generation) throw new Error("同游操作已结束");
    if (action !== "join" && !leaseID) throw new Error("请先加入同游");
    if (action === "heartbeat" && closingVisibility) return current;
    const scope = grant, previousLease = leaseID;
    let payload;
    if (action === "join") {
      if (!samePixelSocialGrant(visit?.grant, scope)) visit = { grant: scope, id: crypto.randomUUID() };
      payload = { consent: true, scene: sceneID, visit_id: visit.id, hidden: true,
        ...(detail.publicRoster === true && { public_roster: true }) };
    } else {
      payload = { lease_id: leaseID };
      if (action === "visibility") payload.hidden = !detail.visible;
      if (action === "invite") payload.place_id = detail.place;
      if (action === "follow") {
        if (detail.verb !== "stop" && !visible) throw new Error("公开像素位置后才能结伴");
        payload.action = detail.verb;
        payload.sequence = ++followSequence;
        if (detail.verb === "invite") payload.peer_id = detail.peerId;
        else payload.follow_id = detail.followId;
      }
      if ((action === "visibility" && detail.visible) || (action === "heartbeat" && visible)) {
        const point = wirePoint(getPosition());
        if (!point) {
          if (action === "heartbeat") void leave();
          throw new Error("当前位置暂不可用");
        }
        Object.assign(payload, point);
        if (detail.emote) payload.emote = detail.emote;
      }
    }
    clearTimeout(next);
    const requestProjection = projection;
    let requestedAt;
    const submit = () => {
      requestedAt = performance.now();
      return send(action, scope, payload);
    };
    const request = action === "follow" ? submitFollow(submit, revision, detail.verb) : submit();
    inFlight = request;
    try {
      const data = await request;
      if (revision !== generation) {
        if (action === "join") void release(scope, data.lease_id);
        throw new Error("同游操作已结束");
      }
      if (typeof data.lease_id !== "string" || !data.lease_id || (previousLease && data.lease_id !== previousLease)) {
        throw new Error("未确认同游租约");
      }
      leaseID = data.lease_id;
      if (hiding) {
        if (data.hidden !== true) throw new Error("未确认隐藏位置");
        closingVisibility = false;
      }
      visible = data.hidden === false && !closingVisibility;
      const view = requestProjection === projection ? roomSnapshot(data, pointAllowed, requestedAt)
        : { ...current, joinedPresence: true };
      publish({ ...view, positionPublic: visible });
      schedule(Math.max(850, Math.min(2800, data.interval_ms || 1000)));
      return current;
    } catch (error) {
      if (revision === generation) {
        if (!hiding && (error.status === 429 || ["invite", "follow"].includes(action) && error.status === 409)) schedule();
        else {
          void leave();
          if (error.status === 401) onExpired(scope);
        }
      }
      throw error;
    } finally {
      if (inFlight === request) inFlight = undefined;
    }
  }

  function changeFollow(detail) {
    if (detail.verb !== "stop") return operate("follow", detail);
    if (current.follow?.id !== detail.followId || stoppedFollowID === detail.followId) return current;
    stoppedFollowID = detail.followId;
    publish({ ...current, follow: null });
    return operate("follow", detail);
  }

  return {
    leave,
    clearPeers() {
      ++projection;
      if (leaseID) {
        publish({ ...current, peers: [], events: [], notices: [], follow: null, presenceCount: 1 });
        schedule();
      }
    },
    get state() { return current; },
    async action(action, detail, scope) {
      if (action === "leave") return leave();
      if (!scope?.principal || !scope?.challenge) throw new Error("请先登录校里校外");
      if (action === "join") {
        const sameGrant = samePixelSocialGrant(grant, scope);
        if (sameGrant && leaseID) return current;
        if (!sameGrant) {
          void leave();
          grant = { principal: scope.principal, challenge: scope.challenge };
        }
        return operate("join", detail);
      }
      if (!samePixelSocialGrant(grant, scope) || !leaseID) throw new Error("请先加入同游");
      if (action === "visibility") return operate(action, detail);
      if (action === "invite") return operate(action, detail);
      if (action === "follow") return changeFollow(detail);
      const emote = Object.keys(emotes).find((key) => emotes[key] === detail.emoji);
      if (!visible || !emote) throw new Error("公开像素位置后才能向同学发表情");
      return operate("heartbeat", { emote });
    },
  };
}
