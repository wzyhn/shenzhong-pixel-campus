export const campusEmotesByID = Object.freeze({
  wave: "👋", smile: "😀", laugh: "😂", love: "🥰", cry: "😭", "thumbs-up": "👍",
  clap: "👏", heart: "❤️", fire: "🔥", party: "🎉", sleep: "😴", think: "🤔",
  pray: "🙏", noodles: "🍜", moon: "🌙", sun: "☀️", football: "⚽",
});
export const campusEmotes = Object.freeze(Object.values(campusEmotesByID));
export const campusPhrases = Object.freeze(["你好", "一起逛校园", "图书馆见"]);
export const MAX_CAMPUS_CHAT_TEXT = 120;

export const reportReasons = Object.freeze([
  { value: "abuse", label: "辱骂或骚扰" },
  { value: "spam", label: "广告或刷屏" },
  { value: "personal_info", label: "泄露个人信息" },
  { value: "other", label: "其他问题" },
]);

export function messageText(value) {
  return typeof value === "string" ? value.normalize("NFC").trim() : "";
}

export function validMessage(value) {
  return typeof value === "string" && Boolean(value) && Array.from(value).length <= MAX_CAMPUS_CHAT_TEXT
    && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
}

export function validPosition(value, world) {
  return value && Number.isFinite(value.x) && Number.isFinite(value.y) &&
    value.x >= 0 && value.x <= world.width && value.y >= 0 && value.y <= world.height;
}

export function campusChannelAccess({ mode, viewer, chat, presence, can_read, can_send }) {
  const authenticated = Boolean(viewer?.id && viewer.nickname);
  const preview = mode === "preview";
  const read = chat === true && (preview || (authenticated && can_read !== false));
  return {
    viewer: authenticated ? viewer : null,
    read,
    write: read && authenticated && (preview || (viewer.can_send ?? can_send) === true),
    presence: presence === true && (preview || authenticated),
  };
}
