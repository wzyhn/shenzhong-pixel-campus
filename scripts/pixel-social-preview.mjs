import { createHash, randomBytes, randomUUID } from "node:crypto";
import { MAX_CAMPUS_CHAT_TEXT, campusEmotes, campusPhrases, messageText, reportReasons, validMessage, validPosition } from "../web/pixel-social-model.mjs";

const LEASE = 18_000;
const EXPIRE = 2 * 60 * 60_000;
const LIMIT = 80;
const idFormat = /^[a-z0-9_-]{1,96}$/i;
const keyFormat = /^[a-f0-9]{64}$/;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const cookieKey = "compass_pixel_preview";
const guestMessages = new Set([...campusPhrases, "深中公屏测试", "收到，西南门见"]);

function invalid(status, message) { return Object.assign(new Error(message), { status }); }

export function newPixelPreviewCredentials() {
  return Array.from({ length: 2 }, (_, i) => ({
    id: "preview-" + randomUUID(), nickname: "联调同学 " + (i ? "乙" : "甲"), code: randomBytes(32).toString("hex"),
  }));
}

export function parsePixelPreviewCredentials(records) {
  if (!Array.isArray(records) || records.length < 2 || records.length > 8) throw new Error("联调身份名单无效");
  const keys = new Map(), ids = new Set();
  for (const row of records) {
    if (!idFormat.test(row.id || "") || !row.id.startsWith("preview-") || ids.has(row.id) ||
      !keyFormat.test(row.code || "") || typeof row.nickname !== "string" ||
      row.nickname.length > 24 || !row.nickname.startsWith("联调同学") || keys.has(hash(row.code))) {
      throw new Error("联调身份无效");
    }
    keys.set(hash(row.code), { id: row.id, nickname: row.nickname });
    ids.add(row.id);
  }
  return keys;
}

export function previewCookie(value, maxAge) {
  return cookieKey + "=" + value + "; Path=/pixel/social; HttpOnly; SameSite=Strict; Max-Age=" + maxAge;
}

export function createPixelPreviewRooms({ identities, now = Date.now } = {}) {
  const rooms = new Map(), sessions = new Map();
  function room(scene) {
    if (!rooms.has(scene.id)) rooms.set(scene.id, { tabs: new Map(), retiredTabs: new Map(), visibility: new Map(), posts: [], operations: new Map(),
      blocks: new Map(), reports: new Set(), reactions: [], last: new Map() });
    return rooms.get(scene.id);
  }

  function signed(headers) {
    const token = headers.cookie?.split(";").map((value) => value.trim()).find((value) => value.startsWith(cookieKey + "="))?.slice(cookieKey.length + 1);
    if (!keyFormat.test(token || "")) return null;
    const key = hash(token);
    const session = sessions.get(key);
    if (!session || session.expires <= now()) { sessions.delete(key); return null; }
    return { ...session, key };
  }

  function advance(room) {
    const clock = now();
    for (const [id, tab] of room.tabs) if (tab.until <= clock) room.tabs.delete(id);
    for (const [id, until] of room.retiredTabs) if (until <= clock) room.retiredTabs.delete(id);
    room.reactions = room.reactions.filter((event) => event.at > clock - 7500);
  }

  function view(scene, session) {
    const active = room(scene);
    advance(active);
    const viewer = session?.user ?? null;
    const blocks = active.blocks.get(viewer?.id) || new Set();
    const participants = new Map();
    for (const tab of active.tabs.values()) {
      if (blocks.has(tab.user.id) || (participants.get(tab.user.id)?.updated ?? 0) > tab.updated) continue;
      participants.set(tab.user.id, tab);
    }
    const visible = (id) => active.visibility.get(id) === true;
    return {
      mode: "preview", campus: scene.id, chat: true, presence: true, viewer,
      positionPublic: viewer ? visible(viewer.id) : false,
      peers: [...participants.values()].map(({ user, point }) => ({ ...user, ...(point && visible(user.id) ? { point } : {}) })),
      messages: active.posts.filter((post) => !post.removed && !blocks.has(post.author.id))
        .map(({ removed, ...post }) => ({ ...post, own: post.author.id === viewer?.id })),
      events: active.reactions.filter((event) => !blocks.has(event.author.id)),
    };
  }

  function userAction(scene, session, data) {
    if (!session) throw invalid(401, "请先登录联调账号");
    const actor = session.user;
    const active = room(scene);
    advance(active);
    const action = data?.action;

    if (action === "signout") {
      sessions.delete(session.key);
      for (const candidate of rooms.values()) {
        for (const [id, entry] of candidate.tabs) if (entry.session === session.key) candidate.tabs.delete(id);
      }
      return { cookie: previewCookie("", 0), body: view(scene, null) };
    }

    if (action === "heartbeat" || action === "leave") {
      if (!idFormat.test(data.tab || "")) throw invalid(422, "会话标识无效");
      const key = session.key + ":" + data.tab;
      if (action === "leave") {
        active.tabs.delete(key);
        active.retiredTabs.set(key, now() + LEASE);
      } else if (!active.retiredTabs.has(key)) {
        const point = active.visibility.get(actor.id) === true && validPosition(data.point, scene.world)
          ? { x: Math.round(data.point.x), y: Math.round(data.point.y), dir: ["up","down","left","right"].includes(data.point.dir)
            ? data.point.dir : "down" } : null;
        active.tabs.set(key, { user: actor, point, session: session.key, updated: now(), until: now() + LEASE });
      }
      return { body: view(scene, session) };
    }

    if (action === "visibility") {
      if (typeof data.visible !== "boolean") throw invalid(422, "位置状态无效");
      active.visibility.set(actor.id, data.visible);
      if (!data.visible) {
        for (const entry of active.tabs.values()) if (entry.user.id === actor.id) entry.point = null;
        active.reactions = active.reactions.filter((event) => event.author.id !== actor.id);
      }
      return { body: view(scene, session) };
    }

    if (action === "send") {
      const text = messageText(data.text);
      if (!validMessage(text) || !idFormat.test(data.operationId || "")) throw invalid(422, `消息须在 ${MAX_CAMPUS_CHAT_TEXT} 字以内`);
      const key = actor.id + ":" + data.operationId;
      const previous = active.operations.get(key);
      if (previous) {
        if (previous.text !== text) throw invalid(409, "请重新发送改过的消息");
        return { body: { ...view(scene, session), receipt: { operationId: data.operationId, status: previous.removed ? "revoked" : "published" } } };
      }
      if (!guestMessages.has(text)) throw invalid(422, "联调仅接收预设消息，如「图书馆见」");
      limit(active, actor.id, "send", 1100);
      const post = { id: randomUUID(), author: actor, text, at: now(), removed: false };
      active.operations.set(key, post);
      if (active.operations.size > 400) active.operations.delete(active.operations.keys().next().value);
      active.posts.push(post);
      if (active.posts.length > LIMIT) active.posts.shift();
      return { body: { ...view(scene, session), receipt: { operationId: data.operationId, status: "published" } } };
    }

    if (action === "react") {
      if (!campusEmotes.includes(data.emoji)) throw invalid(422, "表情无效");
      limit(active, actor.id, "react", 750);
      active.reactions.push({ id: randomUUID(), author: actor, emoji: data.emoji, at: now() });
      return { body: view(scene, session) };
    }

    if (action === "block" || action === "unblock") {
      if (!idFormat.test(data.author || "") || data.author === actor.id ||
        ![...identities.values()].some(({ id }) => id === data.author)) throw invalid(422, "同学无效");
      const blocks = active.blocks.get(actor.id) || new Set();
      if (action === "block") blocks.add(data.author);
      else blocks.delete(data.author);
      active.blocks.set(actor.id, blocks);
      return { body: view(scene, session) };
    }

    const post = active.posts.find((message) => message.id === data.messageId && !message.removed);
    if (!post || (active.blocks.get(actor.id) || new Set()).has(post.author.id)) throw invalid(404, "消息已不可见");
    if (action === "revoke") {
      if (post.author.id !== actor.id) throw invalid(403, "只能撤回自己的消息");
      post.removed = true;
    } else if (action === "report") {
      if (post.author.id === actor.id || !reportReasons.some(({ value }) => value === data.reason)) throw invalid(422, "举报原因无效");
      active.reports.add(actor.id + ":" + post.id);
    } else throw invalid(405, "不支持该操作");
    return { body: view(scene, session) };
  }

  function limit(room, actor, action, interval) {
    const key = actor + ":" + action;
    if (room.last.has(key) && now() - room.last.get(key) < interval) throw invalid(429, "操作过于频繁");
    room.last.set(key, now());
  }

  return {
    request(scene, method, headers, data) {
      const session = signed(headers);
      if (method === "GET") return { body: view(scene, session) };
      if (method !== "POST") throw invalid(405, "不支持该操作");
      if (data?.action !== "signin") return userAction(scene, session, data || {});
      limit(room(scene), "loopback", "signin", 350);
      const credentials = typeof data.code === "string" && keyFormat.test(data.code) ? identities.get(hash(data.code)) : null;
      if (!credentials) throw invalid(401, "联调凭据无效");
      if (session) throw invalid(409, "切换联调账号前请先退出");
      const token = randomBytes(32).toString("hex");
      for (const [key, entry] of sessions) if (entry.expires <= now()) sessions.delete(key);
      if (sessions.size >= 64) throw invalid(429, "联调会话已满");
      const entry = { user: credentials, expires: now() + EXPIRE };
      sessions.set(hash(token), entry);
      return { cookie: previewCookie(token, EXPIRE / 1000), body: view(scene, entry) };
    },
  };
}
