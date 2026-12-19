import { computed, createApp, h, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from "vue";
import { setupCampusOutfit } from "./campus-outfit.mjs";
import { controlsPanel, wardrobePanel } from "./pixel-settings.mjs";
import Alert from "tdesign-vue-next/es/alert/alert.mjs";
import Input from "tdesign-vue-next/es/input/input.mjs";
import Loading from "tdesign-vue-next/es/loading/loading.mjs";
import Tag from "tdesign-vue-next/es/tag/tag.mjs";
import "tdesign-vue-next/es/style/index.css";
import "tdesign-vue-next/es/input/style/css.mjs";
import "tdesign-vue-next/es/tag/style/css.mjs";
import "tdesign-vue-next/es/loading/style/css.mjs";
import "tdesign-vue-next/es/alert/style/css.mjs";
import "./pixel-player.css";
import { canWalkSegment, isWalkable, nearbyPlace, placesMatching, sceneKey } from "./pixel-model.mjs";
import { coldCompassMapURL, reviewedCompassPlace } from "./pixel-compass-places.mjs";
import { compassPixelShareOrigin } from "./pixel-compass-ingress.mjs";
import { assetURL, atlas, button, miniCampusMap } from "./pixel-view.mjs";
import { activateGrid } from "./pixel-motion.mjs";
import { connectAtlasControls, connectPixelTouch } from "./pixel-input.mjs";
import { channelHud, channelPanel, emojiPanel, followControls, openCampusRoom, rosterPanel, signinPanel } from "./pixel-social.mjs";
import { MAX_CAMPUS_CHAT_TEXT, campusEmotes, campusEmotesByID, messageText, validMessage } from "./pixel-social-model.mjs";
import { connectB401PeerLayer, createCampusFollowSteering, findCampusPath } from "./pixel-peer-layer.mjs";
import { addCampusCodeToAlbumPhoto, captureBlob, makeCampusPhoto, makePoster, readAlbum, removePhoto, storePhoto } from "./pixel-photo.mjs";
import { campusChatKeyboardOffset, createCampusChatViewportScheduler } from "./campus-chat.mjs";
import { campusCheckInDate, canCheckInAtStop, restoreStroll, saveStroll, strollCheckInKey,
  strollCheckInStops, strollStops, walkedIntoStop } from "./pixel-stroll.mjs";
import { createPixelAccountHandoff, hasPixelAccountHandoff, logoutPixelAccount, lookupPixelBrowserAccount,
  pixelAccountPrincipal, readPublishedBrowserModes } from "./pixel-account.mjs";
import { createNativePixelHandoff } from "./pixel-native-launch.mjs";
import { hasNativeCampusRecovery, miniProgramBridge, miniProgramReturn, miniSDK, openNativeCampusRecovery } from "./pixel-mini-bridge.mjs";
import { readNativePixelScene, startPixelEngineProbe } from "./pixel-startup.mjs";
import { livePresenceEmotes } from "./pixel-presence.mjs";
import { campusPoseKey, decodeCampusPose, encodeCampusPose } from "./pixel-progress.mjs";
import { createLandmarkGuide } from "./pixel-landmark-guide.mjs";

const segments = location.pathname.split("/").filter(Boolean);
const slug = segments[0] === "c" ? segments[1] : "shenzhong";
const query = new URLSearchParams(location.search);
const legacy = new URLSearchParams(location.hash.slice(1));
const requested = segments[2] === "p" ? segments[3] : query.get("place") || legacy.get("place");
const mini = query.get("host") === "mini";
const openedFromHome = mini && legacy.get("compassReturn") === "home";
const draftCampus = isLocalCandidate() ? query.get("draft") : null;
function isLocalCandidate() { return ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname); }
const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
const themes = { day: "晴", night: "夜", rain: "雨", snow: "雪" };
const photoScrollAreas = ".panel-body,.atlas-scroll,.atlas-results,.atlas-filters,.pixel-chat-history";
const movementKey = /^(?:Arrow(?:Up|Down|Left|Right)|[wasd])$/i;
const editKeys = (target) => target?.closest?.("input,textarea,select,[contenteditable=true],[role=combobox]");
const composingKeys = (event) => event.isComposing || event.keyCode === 229 || event.target?.dataset?.composing;
const focusableSelector = "button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],[tabindex='0']";
const browserAccountSignal = "compass-pixel-browser-account-changed";
const browserDeviceMode = navigator.userAgentData?.mobile || /Android|iPhone|iPad/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "mobile" : "desktop";
const sameBrowserGrant = (first, second) => first?.principal === second?.principal && first?.challenge === second?.challenge && first?.mode === second?.mode;
let cameraModule;

function cachePublishedCampus() {
  if (draftCampus || !navigator.serviceWorker || !document.querySelector('meta[name="campus-offline"][content="public-release"]')) return;
  const workerURL = new URL("/pixel-campus-offline.js", location.href).href;
  const start = async () => {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && [existing.active, existing.waiting, existing.installing].some((worker) => worker && worker.scriptURL !== workerURL)) return;
    const registration = await navigator.serviceWorker.register(workerURL, { updateViaCache: "none" });
    const worker = registration.active || registration.installing || registration.waiting;
    const cache = () => { if (worker.state === "activated") worker.postMessage("cache-public-campus"); };
    if (worker?.state === "activated") cache();
    else worker?.addEventListener("statechange", cache);
  };
  const run = () => { if (navigator.onLine) void start().catch(() => {}); };
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1000);
}

function loadCamera() {
  cameraModule ||= import("/pixel/capture.js").catch((error) => { cameraModule = undefined; throw error; });
  return cameraModule;
}

function allowsCampusShutter(panel) {
  return panel !== "photo" && panel !== "share" && panel !== "signin";
}

function getPlace(scene, id) {
  return scene.features.find((feature) => feature.kind === "place" && feature.status === "active" && feature.id === id);
}

function shareLink(scene, place) {
  const origin = compassPixelShareOrigin(location.origin, scene.slug, isLocal);
  return origin + "/c/" + scene.slug + (place ? "/p/" + place.id : "");
}

function download(blob, file) {
  const href = URL.createObjectURL(blob);
  const element = document.createElement("a");
  element.href = href; element.download = file;
  document.body.append(element); element.click(); element.remove();
  setTimeout(() => URL.revokeObjectURL(href), 3000);
}

const player = (nativeLaunch) => ({
  setup() {
    const scene = shallowRef(null);
    const compassPlaces = shallowRef({});
    const usingOfflineCampus = ref(false);
    const status = ref("loading");
    const alert = ref("");
    const nativeReturnOnly = ref(false);
    const nativeReturning = ref(false);
    const nativeRecovering = ref(false);
    const nativeRecoveryError = ref("");
    const canRecoverNatively = hasNativeCampusRecovery(nativeLaunch);
    const nativeView = nativeLaunch && new AbortController();
    const nativeHandoff = nativeLaunch && createNativePixelHandoff({ launch: nativeLaunch, origin: location.origin,
      hidden: () => document.hidden,
      async openConfirmation(page, signal, rejected) {
        const api = await miniProgramBridge("navigateTo", signal);
        if (!signal.aborted) api.navigateTo({ url: page, fail: rejected });
      },
    });
    let nativePrincipal = "", nativeLeaving = false, loading = false;
    const actionMessage = ref("");
    const accountRequest = shallowRef(null);
    const accountBusy = ref(false);
    const accountQRFailed = ref(false);
    const browserAccountModes = shallowRef([]);
    const browserAccount = shallowRef(null);
    const browserOnline = ref(navigator.onLine !== false);
    const browserAccountNotice = ref("");
    const browserAccountLifetime = new AbortController();
    const frame = ref(null);
    const canvas = ref(null);
    const stage = ref(null);
    const worldInteractions = ref(null);
    const drawer = ref(null);
    const selected = ref("");
    const person = shallowRef(null);
    const neighbor = shallowRef(null);
    const worldMenu = ref("");
    const worldFlow = shallowRef(null);
    const worldFeedback = shallowRef(null);
    const worldActionNotice = ref("");
    const worldPlaceDetails = ref(false);
    let worldActionTimer, lastWorldView, worldLayoutFrame;
    const hostMoveKeys = new Map();
    const desktopMedia = matchMedia("(min-width: 820px) and (any-pointer: fine)");
    const desktopLayout = ref(!mini && desktopMedia.matches);
    const shortcutHint = ref(true);
    let hintTimer;
    let chatFocus;
    const search = ref("");
    const category = ref("");
    const zoom = ref(1);
    const atlasFit = ref(0);
    const atlasContainer = ref(null);
    const panelBody = ref(null);
    let stopAtlas;
    const photoType = ref("original");
    const photo = shallowRef(null);
    const photoURL = ref("");
    const caption = ref("");
    const hideIdentity = ref(false);
    const cameraError = ref("");
    const renderingPhoto = ref(false);
    const shareTarget = shallowRef(null);
    const shareBusy = ref(false);
    const manualShareLink = ref("");
    const photos = shallowRef([]);
    const albumLoading = ref(false);
    const albumPreview = shallowRef(null);
    const albumSaving = ref("");
    const routeState = reactive({ id: "", visited: [], paused: false });
    const routeMessage = ref("");
    const landmarkGuide = shallowRef(null);
    const confirmPlace = ref("");
    let guideController, placeBackToAtlas = false, atlasListReturn;
    const atlasOffset = { x: 0, y: 0 };
    const activeStops = computed(() => strollStops(scene.value, scene.value?.routes.find(({ id }) => id === routeState.id)));
    const checkInStops = computed(() => strollCheckInStops(scene.value));
    const checkedIn = shallowRef([]);
    let checkInDate = "";
    let routeOwner = "visitor";
    let sceneVersion = "";
    const weather = ref("day");
    const cleanView = ref(false);
    const themeMode = ref("system");
    const audio = shallowRef(null);
    const viewZoom = ref(null);
    const room = shallowRef(null);
    const roomState = ref("closed");
    const showFeed = ref(true);
    const chatMode = ref("text");
    const panelKeyboard = ref(0);
    const chatDraft = ref("");
    const socialCode = ref("");
    const socialBusy = ref(false);
    const roomNotice = ref("");
    const joinedNotice = ref("");
    const outgoingEmote = shallowRef(null);
    const seenRoomNotices = new Set();
    const reportMessage = ref("");
    const reportReason = ref("abuse");
    const historyScroll = ref(null);
    const peerRoute = shallowRef(null);
    const followNotice = ref("");
    const followPending = ref(0);
    const followPathBlocked = ref(false);
    let followNoticeTimer, followSteering, followFrame = 0, drivenPair = "", autoMotion = false;
    let channel, roomOperation;
    const verifiedRoomGrant = () => nativeHandoff?.grant || browserAccount.value;

    function retireRoomOperation() {
      if (!roomOperation) return;
      roomOperation = undefined;
      socialBusy.value = false;
    }
    let postAttempt;
    let chatDraftOwner;
    let joinTimer, reactionTimer;
    let routeTimer;
    let canAnnounce = false;
    const outfit = ref(null);
    const wardrobeCanvas = ref(null);
    let wardrobePainter;
    let wardrobeSource;
    const colorPreference = matchMedia("(prefers-color-scheme: dark)");
    const viewport = window.visualViewport;
    const panelViewport = createCampusChatViewportScheduler(window, () => {
      const focused = document.activeElement;
      const editing = drawer.value && focused?.closest(".pixel-panel") &&
        (focused.matches("input,textarea") || focused.isContentEditable);
      const offset = editing ? campusChatKeyboardOffset(innerHeight, viewport) : 0;
      const shouldScroll = offset > panelKeyboard.value;
      panelKeyboard.value = offset;
      if (shouldScroll) void nextTick(() => {
        if (document.activeElement === focused) focused.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    });
    let engine;
    const engineReady = ref(false);
    const engineBoot = ref("loading");
    const frameAttempt = ref(0);
    const loadedFrames = new WeakSet();
    let lastPanelFocus;
    let photoJob = 0;
    let shutter;
    let photoReturn;
    let preloadCamera;
    let albumRequest = 0;
    let accountHandoff, accountTimer, accountPolling, signinReturn, logoutAttempt;
    let browserGrant, browserCheck, browserCheckTimer, nextBrowserCheck = 0;
    let browserRestoreLocked = false, logoutPending = false;
    let realMapReturn, mapReturnAttempt;
    const mapReturnPending = ref(false);
    let lifespan = true;
    const poseToRestore = shallowRef(null);
    let poseOwner = null;
    let spawnPose, lastPose = "", nextPoseSave = 0;

    const picked = () => scene.value && getPlace(scene.value, selected.value);

    function walkingPose() {
      const { x, y, dir } = engine.point();
      return { x, y, dir, zoom: engine.getZoom() };
    }

    function storedPose() {
      const key = campusPoseKey(scene.value.id, draftCampus, poseOwner);
      try { return key ? decodeCampusPose(scene.value, localStorage.getItem(key), engine.canStand) : null; }
      catch { return null; }
    }

    function persistPose(force = false) {
      if (!spawnPose || poseToRestore.value) return;
      const now = performance.now();
      if (!force && now < nextPoseSave) return;
      nextPoseSave = now + 750;
      const key = campusPoseKey(scene.value.id, draftCampus, poseOwner);
      const encoded = encodeCampusPose(scene.value, walkingPose());
      if (!key || encoded === lastPose || !decodeCampusPose(scene.value, encoded, engine.canStand)) return;
      try { localStorage.setItem(key, encoded); lastPose = encoded; } catch { /* Continue this walk without local storage. */ }
    }

    function restoreWalkingPose(pose) {
      pauseFollowMotion();
      if (!engine.restorePose(pose)) return false;
      setPosition(engine.point());
      return true;
    }

    function initializePose(defaults) {
      spawnPose = defaults;
      nextPoseSave = performance.now() + 750;
      restoreWalkingPose(storedPose() || spawnPose);
    }

    function syncPoseOwner(next, preserveView = false) {
      if (next === undefined || next === poseOwner) return;
      const previous = poseOwner;
      persistPose(true);
      poseOwner = next;
      lastPose = "";
      poseToRestore.value = null;
      nextPoseSave = performance.now() + 750;
      if (!spawnPose) return;
      const saved = storedPose();
      if (previous === null && next !== null) {
        poseToRestore.value = saved;
        return;
      }
      if (preserveView) return;
      selected.value = "";
      if (drawer.value) close();
      restoreWalkingPose(saved || spawnPose);
    }

    function restoreSavedWalk() {
      const pose = poseToRestore.value;
      if (!pose) return;
      if (!restoreWalkingPose(pose)) { actionMessage.value = "上次的位置暂时无法抵达"; return; }
      stopFollowOnArrival();
      keepCurrentWalk();
    }

    function keepCurrentWalk() {
      poseToRestore.value = null;
      persistPose(true);
      close();
    }

    function routeKey() {
      return ["compass-pixel-stroll-v1", draftCampus ? "draft" : "public", scene.value.id, encodeURIComponent(routeOwner)].join(":");
    }

    function savedRoute() {
      try { return JSON.parse(localStorage.getItem(routeKey())); } catch { return null; }
    }

    function openSavedRoute() {
      clearTimeout(routeTimer);
      const saved = savedRoute();
      routeState.id = saved?.id || "";
      if (!activeStops.value.length) routeState.id = "";
      routeState.paused = saved?.paused === true;
      routeState.visited = restoreStroll(activeStops.value, saved?.visited);
      routeMessage.value = "";
      restoreCheckIns();
    }

    function checkInKey(stop) {
      return strollCheckInKey(scene.value.id, localOwner(), stop.id);
    }

    function restoreCheckIns() {
      checkInDate = campusCheckInDate();
      try {
        checkedIn.value = checkInStops.value.filter((stop) => localStorage.getItem(checkInKey(stop)) === checkInDate)
          .map(({ id }) => id);
      } catch { checkedIn.value = []; }
    }

    function syncCheckInStorage(event) {
      if (checkInStops.value.some((stop) => event.key === null || event.key === checkInKey(stop))) restoreCheckIns();
    }

    function checkIn(stop, origin) {
      if (roomState.value === "connecting" || !checkInStops.value.includes(stop) ||
          !engine || !canCheckInAtStop(stop, engine.point(), engine.canStand)) {
        announceWorldAction("到达地点后可以签到", origin);
        return;
      }
      const today = campusCheckInDate();
      try {
        const key = checkInKey(stop);
        if (localStorage.getItem(key) !== today) localStorage.setItem(key, today);
        restoreCheckIns();
        const finished = recordStop(stop.id, Boolean(origin));
        announceWorldAction(finished ? "已签到 · 漫步完成" : "已签到", origin);
      } catch { announceWorldAction("本机暂时无法保存签到", origin); }
    }

    function persistRoute() {
      try {
        localStorage.setItem(routeKey(), JSON.stringify({ id: routeState.id, paused: routeState.paused,
          version: sceneVersion, visited: saveStroll(activeStops.value, routeState.visited) }));
      } catch { /* Navigation still works if local storage is unavailable. */ }
    }

    function recordStop(id, quiet = false) {
      if (routeState.paused || routeState.visited.includes(id)) return;
      const stop = activeStops.value.find((place) => place.id === id);
      if (!stop) return;
      const saved = savedRoute();
      const otherVisits = saved?.id === routeState.id ? restoreStroll(activeStops.value, saved.visited) : [];
      routeState.visited = [...new Set([...routeState.visited, ...otherVisits, id])];
      persistRoute();
      const finished = routeState.visited.length === activeStops.value.length;
      if (quiet) return finished;
      routeMessage.value = finished ? "漫步完成，可以拍纪念海报" : "已到访 · " + stop.name;
      clearTimeout(routeTimer);
      routeTimer = setTimeout(() => { routeMessage.value = ""; }, 3900);
    }

    function startStroll(route) {
      const sameRoute = routeState.id === route.id;
      if (!sameRoute) {
        routeState.id = route.id;
        routeState.visited = [];
      }
      routeState.paused = false;
      routeMessage.value = "";
      persistRoute();
      if (!sameRoute) {
        const startingStop = engine && activeStops.value.find((stop) => canCheckInAtStop(stop, person.value, engine.canStand));
        if (startingStop) recordStop(startingStop.id);
      }
    }

    function setPosition(point, walked = false) {
      if (!point || !scene.value) return;
      if (checkInStops.value.length && checkInDate !== campusCheckInDate()) restoreCheckIns();
      const previous = person.value;
      person.value = point;
      persistPose();
      const close = nearbyPlace(scene.value, point, neighbor.value?.id, engine?.canStand);
      if (close?.id !== neighbor.value?.id) neighbor.value = close;
      if (guideController) refreshLandmarkGuide(point);
      if (walked && !routeState.paused && activeStops.value.length > routeState.visited.length) {
        const stop = walkedIntoStop(activeStops.value, previous, point, scene.value.world.tileSize, engine?.canStand);
        if (stop) recordStop(stop.id);
      }
    }

    function applyPeers() {
      const snapshot = roomState.value === "connected" ? room.value : null;
      const echo = snapshot?.mode === "live" && outgoingEmote.value;
      engine?.setPeers?.(echo ? { ...snapshot, events: [...snapshot.events, echo] } : snapshot);
    }

    function syncLocalAccount(pose, account, preserveView = false, refresh = false) {
      syncPoseOwner(pose, preserveView);
      if (routeOwner !== (account || "visitor")) {
        routeOwner = account || "visitor";
        openSavedRoute();
        resetPhotoAccount();
        joinedNotice.value = "";
        seenRoomNotices.clear();
        peerRoute.value = null;
        followNotice.value = "";
      } else if (refresh && drawer.value === "album") {
        void refreshAlbum();
      }
      if (chatDraftOwner && chatDraftOwner !== account) {
        chatDraft.value = "";
        postAttempt = undefined;
        chatDraftOwner = undefined;
      }
      if (account) chatDraftOwner = account;
    }

    function updateRoom(snapshot, state) {
      const prior = room.value;
      const deciding = roomState.value === "connecting";
      const had = new Set(prior?.peers.map((peer) => peer.id) || []);
      const verifiedOwner = browserAccount.value?.principal || (state === "session-expired" ? "" : nativePrincipal);
      room.value = snapshot;
      roomState.value = state;
      if (state !== "connected" || prior?.viewer?.id !== snapshot.viewer?.id) {
        clearTimeout(reactionTimer);
        outgoingEmote.value = null;
      }
      if (state !== "connecting" && state !== "offline") {
        const owner = snapshot.viewer ? (snapshot.mode === "preview" ? "preview:" + snapshot.viewer.id : pixelAccountPrincipal(snapshot.viewer) || undefined) : null;
        syncLocalAccount(verifiedOwner || owner, verifiedOwner || snapshot.viewer?.id, false, deciding);
      }
      applyPeers();
      syncFollowMotion();
      if (prior?.joinedPresence && !snapshot.joinedPresence) {
        joinedNotice.value = "";
        seenRoomNotices.clear();
      }
      const after = snapshot.viewer?.id;
      if (state === "connected" && snapshot.mode === "live") {
        for (const notice of snapshot.notices || []) {
          if (seenRoomNotices.has(notice.id)) continue;
          seenRoomNotices.add(notice.id);
          if (seenRoomNotices.size > 64) seenRoomNotices.delete(seenRoomNotices.values().next().value);
          const destination = getPlace(scene.value, notice.place_id);
          const suffix = notice.type === "joined" ? " 加入校园" : destination ? " 邀请大家去" + destination.name : "";
          if (suffix) showArrival(notice.nickname + suffix);
        }
      } else if (canAnnounce && state === "connected" && prior?.mode === snapshot.mode) {
        const arrivals = snapshot.peers.filter((peer) => peer.id !== after && !had.has(peer.id));
        if (arrivals.length) showArrival(arrivals[0].nickname + " 加入校园");
      }
      canAnnounce = state === "connected" && snapshot.mode !== "closed";
      if (peerRoute.value) {
        const target = snapshot.peers.find((peer) => peer.id === peerRoute.value.id);
        if (!target?.point || state !== "connected") {
          peerRoute.value = null;
          roomNotice.value = "同学的位置暂时不可用";
        } else if (Math.hypot(target.point.x - peerRoute.value.target.x, target.point.y - peerRoute.value.target.y) > 28) {
          recalculateRoute(target);
        }
      }
      if (nativePrincipal && state === "session-expired") {
        nativeReturnOnly.value = true;
        status.value = "error";
        alert.value = "小程序账号已退出或切换，请返回后重新进入校园。";
        const expired = channel;
        channel = undefined;
        retireRoomOperation();
        expired?.stop();
      } else if (state === "session-expired" && browserAccount.value) {
        const expired = browserAccount.value;
        queueMicrotask(() => {
          if (roomState.value === "session-expired" && sameBrowserGrant(expired, browserAccount.value)) {
            endBrowserAccount("此页面的登录已更新，请重新登录。");
          }
        });
      }
    }

    function showArrival(text) {
      joinedNotice.value = text;
      clearTimeout(joinTimer);
      joinTimer = setTimeout(() => { joinedNotice.value = ""; }, 5200);
    }

    function startRoom() {
      retireRoomOperation();
      channel?.stop();
      channel = undefined;
      const current = scene.value;
      const hasChannels = current.capabilities.chat === "public" || current.capabilities.presence === "public";
      const allowPreview = isLocal && !nativePrincipal;
      if (draftCampus || (!hasChannels && !allowPreview)) {
        room.value = null;
        roomState.value = "closed";
        if (!nativePrincipal && !browserAccount.value) syncPoseOwner(null);
        return;
      }
      roomState.value = "connecting";
      channel = openCampusRoom(current, {
        allowPreview,
        requiredPrincipal: nativePrincipal,
        getVerifiedGrant: verifiedRoomGrant,
        getPosition: () => engine?.point?.(),
        pointAllowed: (point) => engine?.canStand?.(point) ?? isWalkable(current, point),
        update: updateRoom,
      });
    }

    async function roomOp(action, data, done, scopedFeedback = true) {
      if (!channel || socialBusy.value) return;
      socialBusy.value = true;
      const operation = roomOperation = { channel, grant: verifiedRoomGrant() };
      const stillCurrent = () => roomOperation === operation && channel === operation.channel &&
        sameBrowserGrant(operation.grant, verifiedRoomGrant());
      roomNotice.value = "";
      actionMessage.value = "";
      try {
        const result = await operation.channel.action(action, data);
        if (stillCurrent()) done?.(result);
      } catch (error) {
        if (!stillCurrent()) return;
        if (scopedFeedback) roomNotice.value = error.message;
        else actionMessage.value = error.message;
      } finally {
        if (roomOperation === operation) retireRoomOperation();
      }
    }

    function changeChat(value) {
      chatDraft.value = Array.from(value).slice(0, MAX_CAMPUS_CHAT_TEXT).join("");
    }

    function reactInCampus(emoji, origin) {
      const viewer = room.value?.viewer;
      if (!viewer) return;
      return roomOp("react", { emoji }, () => {
        if (room.value?.viewer?.id !== viewer.id) return;
        if (origin) announceWorldAction("已挥手", origin);
        if (drawer.value === "chat" && chatMode.value === "quick") close();
        clearTimeout(reactionTimer);
        outgoingEmote.value = { id: crypto.randomUUID(), author: viewer, emoji, at: Date.now() };
        applyPeers();
        reactionTimer = setTimeout(() => { outgoingEmote.value = null; applyPeers(); }, 6200);
      });
    }

    function sendChat(phrase) {
      const isPhrase = typeof phrase === "string";
      const text = messageText(isPhrase ? phrase : chatDraft.value);
      if (!validMessage(text) || !room.value?.canWrite || roomState.value !== "connected") return;
      if (postAttempt?.text !== text) postAttempt = { text, operationId: crypto.randomUUID() };
      const sent = postAttempt;
      return roomOp("send", sent, (result) => {
        const receipt = result.receipt;
        if (receipt?.operationId !== sent.operationId || !["published", "pending"].includes(receipt.status)) {
          roomNotice.value = receipt?.status === "revoked" ? "这条消息已撤回，请重新编辑" :
            isPhrase ? "发送结果未确认，可再次选择这条短语" : "发送结果未确认，草稿已保留";
          return;
        }
        if (!isPhrase && messageText(chatDraft.value) === sent.text) chatDraft.value = "";
        postAttempt = undefined;
        roomNotice.value = receipt.status === "published" ? "已发送" : "已提交审核";
      });
    }

    function signIn() {
      const code = socialCode.value.trim();
      if (!code) return;
      return roomOp("signin", { code }, () => {
        socialCode.value = "";
        finishSignin();
      }, false);
    }

    function availableBrowserMode() {
      if (mini || nativeHandoff || draftCampus || usingOfflineCampus.value || !browserOnline.value) return "";
      const published = browserAccountModes.value;
      const enabled = published.length ? published.includes(browserDeviceMode) :
        isLocal && hasPixelAccountHandoff(room.value?.loginPath);
      return enabled ? browserDeviceMode : "";
    }

    function setBrowserAccount(account) {
      const previous = browserAccount.value;
      if (sameBrowserGrant(account, previous)) return;
      retireRoomOperation();
      if (previous && previous.principal === account?.principal) {
        chatDraft.value = "";
        postAttempt = undefined;
      }
      browserAccount.value = account;
      syncLocalAccount(account?.principal || null, account?.principal, true);
      channel?.resetGrant();
    }

    function stopBrowserCheck() {
      clearTimeout(browserCheckTimer);
      browserCheck?.abort();
      browserCheck = undefined;
    }

    function endBrowserAccount(message) {
      browserRestoreLocked = true;
      browserGrant = undefined;
      stopBrowserCheck();
      setBrowserAccount(null);
      browserAccountNotice.value = message;
    }

    function scheduleBrowserCheck() {
      clearTimeout(browserCheckTimer);
      if (browserGrant && browserAccountModes.value.length && browserOnline.value && !document.hidden) {
        browserCheckTimer = setTimeout(() => void refreshBrowserAccount(), 30000);
      }
    }

    async function refreshBrowserAccount(force = false) {
      const modes = browserAccountModes.value;
      if (!modes.length || browserRestoreLocked || !browserOnline.value || document.hidden || accountHandoff || logoutPending ||
          (!force && (browserCheck || Date.now() < nextBrowserCheck))) return;
      stopBrowserCheck();
      const checking = browserCheck = new AbortController();
      nextBrowserCheck = Date.now() + 3000;
      try {
        const session = await lookupPixelBrowserAccount({ campus: scene.value.id, enabledModes: modes, signal: checking.signal });
        if (checking !== browserCheck || !lifespan) return;
        if (browserGrant && (!session || !sameBrowserGrant(browserGrant, session))) {
          endBrowserAccount(session ? "此页面的登录已更新，请重新登录。" : "网页版登录已失效，请重新登录。");
        } else if (session) {
          browserGrant = session;
          setBrowserAccount(session);
          browserAccountNotice.value = "";
        }
      } catch {
        if (checking !== browserCheck || !browserGrant) return;
        setBrowserAccount(null);
        browserAccountNotice.value = "暂时无法核对网页版登录";
      } finally {
        if (checking === browserCheck) { browserCheck = undefined; scheduleBrowserCheck(); }
      }
    }

    async function readBrowserAccountPolicy(campus, version) {
      if (mini || nativeHandoff || draftCampus || usingOfflineCampus.value || !browserOnline.value) return;
      try {
        const modes = await readPublishedBrowserModes({ origin: location.origin, slug: campus.slug, version,
          signal: browserAccountLifetime.signal });
        if (!lifespan) return;
        browserAccountModes.value = modes;
        await refreshBrowserAccount(true);
      } catch { /* The campus can remain open for visitors when the account policy is unavailable. */ }
    }

    function notifyBrowserAccountChange() {
      try { localStorage.setItem(browserAccountSignal, crypto.randomUUID()); } catch { /* Focus still rechecks the current grant. */ }
    }

    function browserAccountStorage(event) {
      if (event.key !== browserAccountSignal || !browserAccountModes.value.length) return;
      stopBrowserCheck();
      nextBrowserCheck = 0;
      // A delayed notification may concern an earlier grant. Verify the Cookie before resetting the room.
      void refreshBrowserAccount(true);
    }

    function suspendBrowserAccount() {
      browserOnline.value = false;
      stopBrowserCheck();
      nextBrowserCheck = 0;
      clearTimeout(accountTimer);
      setBrowserAccount(null);
    }

    function stopAccountHandoff(cancel = true) {
      clearTimeout(accountTimer);
      if (cancel && ["approved", "issued"].includes(accountRequest.value?.state)) browserRestoreLocked = true;
      accountHandoff?.close(cancel);
      accountHandoff = undefined;
      accountRequest.value = null;
      accountBusy.value = false;
      accountQRFailed.value = false;
    }

    function finishSignin() {
      const destination = signinReturn;
      signinReturn = undefined;
      stopAccountHandoff(false);
      if (destination) show(destination);
      else close();
    }

    function scheduleAccountStatus(delay = 2000) {
      clearTimeout(accountTimer);
      const state = accountRequest.value?.state;
      if (!accountHandoff || accountPolling === accountHandoff || !browserOnline.value || document.hidden || drawer.value !== "signin" ||
          (state !== "pending" && state !== "approved")) return;
      const untilExpiry = Math.max(0, accountRequest.value.expiry - Date.now());
      const next = state === "approved" ? untilExpiry : Math.min(untilExpiry, delay);
      accountTimer = setTimeout(async () => {
        const current = accountPolling = accountHandoff;
        try {
          const result = await current.status();
          if (current === accountHandoff) { accountRequest.value = result; actionMessage.value = ""; }
        } catch {
          if (current === accountHandoff) actionMessage.value = "暂时查不到确认结果，可以保留这次申请";
        } finally {
          if (accountPolling === current) accountPolling = undefined;
        }
        const request = accountRequest.value;
        if (current === accountHandoff && !(request?.state === "approved" && request.expiry <= Date.now())) scheduleAccountStatus();
      }, next);
    }

    async function beginAccountHandoff() {
      const mode = availableBrowserMode();
      if (!mode || accountBusy.value || logoutPending || browserAccount.value) return;
      if (accountRequest.value && ["denied", "cancelled", "expired"].includes(accountRequest.value.state)) stopAccountHandoff(false);
      if (!accountHandoff) {
        stopBrowserCheck();
        accountHandoff = createPixelAccountHandoff({ origin: location.origin, campus: scene.value.id, mode });
      }
      const current = accountHandoff;
      accountBusy.value = true;
      actionMessage.value = "";
      try {
        const result = await current.start();
        if (current === accountHandoff) { accountRequest.value = result; scheduleAccountStatus(); }
      } catch (error) { if (current === accountHandoff) actionMessage.value = error.message; }
      finally { if (current === accountHandoff) accountBusy.value = false; }
    }

    async function confirmAccountHandoff() {
      if (!accountHandoff || !accountRequest.value || accountBusy.value || !browserOnline.value) return;
      const current = accountHandoff;
      const { id, mode } = accountRequest.value;
      clearTimeout(accountTimer);
      accountBusy.value = true;
      actionMessage.value = "";
      try {
        const principal = await current.exchange();
        if (current !== accountHandoff) return;
        browserGrant = { principal, challenge: id, mode };
        browserRestoreLocked = false;
        setBrowserAccount(browserGrant);
        browserAccountNotice.value = "";
        finishSignin();
        notifyBrowserAccountChange();
        scheduleBrowserCheck();
        void channel?.reload(principal).catch(() => {});
      } catch (error) {
        if (current !== accountHandoff) return;
        if (error.restartRequired) stopAccountHandoff();
        actionMessage.value = error.message;
      }
      finally { if (current === accountHandoff) accountBusy.value = false; }
    }

    async function signOutWebAccount(principal) {
      const active = browserAccount.value;
      if (mini || nativeHandoff || !principal || principal !== (active?.principal || pixelAccountPrincipal(room.value?.viewer)) ||
          (browserAccountModes.value.length && !active) || !browserOnline.value || socialBusy.value) return;
      const challenge = active?.challenge;
      if (logoutAttempt?.principal !== principal || logoutAttempt.challenge !== challenge) {
        logoutAttempt = { principal, challenge, operationId: crypto.randomUUID() };
      }
      stopBrowserCheck();
      logoutPending = true;
      socialBusy.value = true;
      roomNotice.value = "";
      browserAccountNotice.value = "";
      try {
        // Stop position writes and attempt to leave before revoking the Cookie.
        if (channel) await Promise.race([channel.leave(), new Promise((resolve) => setTimeout(resolve, 350))]);
        await logoutPixelAccount({ campus: scene.value.id, ...logoutAttempt });
        if (!lifespan) return;
        channel?.endSession(principal);
        endBrowserAccount("已退出网页版登录");
        logoutAttempt = undefined;
        roomNotice.value = "已退出网页版登录";
        notifyBrowserAccountChange();
        void channel?.reload().catch(() => {});
      } catch (error) {
        if (!lifespan) return;
        const changed = error.status === 409 || (error.status === 401 && error.code === 10002);
        const message = changed ? "此页面的登录已更新，请重新登录。" : error.message;
        if (changed) {
          channel?.endSession(principal);
          endBrowserAccount(message);
          logoutAttempt = undefined;
          void channel?.reload().catch(() => {});
        }
        roomNotice.value = browserAccountNotice.value = message;
      } finally {
        logoutPending = false;
        socialBusy.value = false;
        scheduleBrowserCheck();
      }
    }

    function recalculateRoute(target) {
      const current = engine?.point?.();
      const trail = current && findCampusPath(scene.value.world, current, target.point, (point) =>
        engine?.canStand?.(point) ?? isWalkable(scene.value, point));
      peerRoute.value = trail ? { id: target.id, label: target.nickname, target: target.point, trail } : null;
      roomNotice.value = trail ? "" : "当前没有安全可走的路线";
      return trail;
    }

    function findPeer(target) {
      if (target.point && recalculateRoute(target)) {
        stopLandmarkGuide();
        show("atlas");
      }
    }

    function findInteraction(point) {
      if (!engineReady.value || !point || !engine?.canStand) return null;
      const campus = scene.value;
      const place = point === person.value ? neighbor.value : nearbyPlace(campus, point, neighbor.value?.id, engine.canStand);
      let closest = place ? { key: "place:" + place.id, place, name: place.name } : null;
      let distance = place ? Math.hypot(place.landing.x - point.x, place.landing.y - point.y) : Infinity;
      const snapshot = room.value;
      if (roomState.value !== "connected" || !snapshot?.viewer || snapshot.follow) return closest;
      const reach = 3 * campus.world.tileSize;
      for (const peer of snapshot.peers) {
        if (!peer.point || peer.id === snapshot.viewer.id || (!nearbyFollowPeer(peer, point) && !canGreetPeer(snapshot))) continue;
        const gap = Math.hypot(peer.point.x - point.x, peer.point.y - point.y);
        if (gap > reach || gap >= distance || !canWalkSegment(point, peer.point, engine.canStand)) continue;
        closest = { key: "peer:" + peer.id, peer, name: peer.nickname };
        distance = gap;
      }
      return closest;
    }

    const interactionTarget = computed(() => findInteraction(person.value));
    watch(() => interactionTarget.value?.key, (nearby) => {
      if (worldMenu.value !== nearby) worldMenu.value = "";
    });

    function interact(expected, event) {
      if (drawer.value || document.hidden || findInteraction(engine?.point())?.key !== expected.key) return;
      worldMenu.value = worldMenu.value === expected.key ? "" : expected.key;
      if (worldMenu.value && event?.detail === 0) requestAnimationFrame(() => {
        if (lastWorldView) syncWorldInteractions(lastWorldView);
        if (worldMenu.value === expected.key) worldInteractions.value?.querySelector(".pixel-world-menu button:not(:disabled)")?.focus();
      });
    }

    function canGreetPeer(snapshot) {
      return snapshot.mode === "live" ? snapshot.positionPublic : snapshot.canWrite;
    }

    function nearbyFollowPeer(peer, point = person.value) {
      return engineReady.value && scene.value?.engine === "b401" && roomState.value === "connected" &&
        room.value?.mode === "live" && room.value.positionPublic && point && peer?.point &&
        Math.hypot(peer.point.x - point.x, peer.point.y - point.y) <= 3 * scene.value.world.tileSize;
    }

    async function followAction(verb, target, origin) {
      if (!channel || (verb !== "stop" && followPending.value)) return;
      const connection = channel;
      const principal = pixelAccountPrincipal(room.value?.viewer);
      const detail = verb === "invite" ? { verb, peerId: target.id } : { verb, followId: target.id };
      const feedback = (message) => {
        if (!lifespan || connection !== channel || principal !== pixelAccountPrincipal(room.value?.viewer)) return;
        if (origin) {
          if (message) announceWorldAction(message, origin);
          return;
        }
        clearTimeout(followNoticeTimer);
        followNotice.value = message;
        if (message) followNoticeTimer = setTimeout(() => { followNotice.value = ""; }, 4200);
      };
      followPending.value++;
      if (origin) announceWorldAction("正在邀请…", origin);
      else feedback("");
      if (verb === "stop") pauseFollowMotion();
      try {
        const result = await connection.action("follow", detail);
        if (origin && connection === channel && principal === pixelAccountPrincipal(room.value?.viewer)) {
          if (result.follow) worldFeedback.value = null;
          else announceWorldAction("邀请暂未发出", origin);
        }
        if (lifespan && connection === channel && result.follow && verb !== "stop" && drawer.value === "roster") close();
      } catch (error) {
        feedback(error.message);
      } finally { followPending.value--; }
    }

    function writeFollowMotion(vector) {
      const moving = Boolean(vector?.x || vector?.y);
      if (moving || autoMotion) engine?.driveFollow?.(vector?.x || 0, vector?.y || 0);
      autoMotion = moving;
    }

    function pauseFollowMotion() {
      writeFollowMotion(null);
      followSteering?.clear();
      followPathBlocked.value = false;
    }

    function activeFollower() {
      const snapshot = room.value;
      const pair = snapshot?.follow;
      return roomState.value === "connected" && snapshot?.positionPublic && pair?.state === "following" &&
        pair.expiresAt > performance.now() ? pair : null;
    }

    function syncFollowMotion() {
      if (!followSteering || !activeFollower()) {
        cancelAnimationFrame(followFrame);
        followFrame = 0;
        drivenPair = "";
        pauseFollowMotion();
      } else if (!followFrame) followFrame = requestAnimationFrame(followTick);
    }

    function followTick(now) {
      followFrame = 0;
      const pair = activeFollower();
      const peer = pair && room.value.peers.find(({ id }) => id === pair.peerId);
      if (pair?.id !== drivenPair) {
        pauseFollowMotion();
        drivenPair = pair?.id || "";
      }
      if (peer?.point && !cleanView.value && !landmarkGuide.value && !shutter && document.hasFocus() && engine.canDriveFollow()) {
        const motion = followSteering.step(engine.point(), peer.point, now);
        writeFollowMotion(motion);
        followPathBlocked.value = !motion;
      } else pauseFollowMotion();
      syncFollowMotion();
    }

    function stopFollowingOnMove() {
      const pair = activeFollower();
      if (pair) void followAction("stop", pair);
    }

    function stopFollowOnArrival() {
      const pair = room.value?.follow;
      if (pair && ["following", "leading"].includes(pair.state)) void followAction("stop", pair);
    }

    function followPanel(pair, peer) {
      return followControls({ pair, peer, paused: Boolean(drawer.value), nearby: nearbyFollowPeer(peer),
        busy: Boolean(followPending.value), action: followAction,
        notice: followNotice.value || (followPathBlocked.value ? "暂未找到可走路线" : "") });
    }

    function syncWorldInteractions(view) {
      lastWorldView = view;
      for (const element of worldInteractions.value?.children || []) {
        const x = (Number(element.dataset.worldX) - view.x) * view.zoom / view.w;
        const y = (Number(element.dataset.worldY) - view.y) * view.zoom / view.h;
        const visible = element.dataset.keepVisible === "true" || (x >= 0 && x <= 1 && y >= 0 && y <= 1);
        element.hidden = !visible;
        if (!visible) continue;
        const left = (100 * Math.max(0, Math.min(1, x))).toFixed(2) + "%";
        const top = (100 * Math.max(0, Math.min(1, y))).toFixed(2) + "%";
        if (element.style.getPropertyValue("--anchor-x") !== left) element.style.setProperty("--anchor-x", left);
        if (element.style.getPropertyValue("--anchor-y") !== top) element.style.setProperty("--anchor-y", top);
        if (element.classList.contains("pixel-world-menu")) {
          const nearRadar = String(x > .78 && y < .29);
          if (element.dataset.nearRadar !== nearRadar) element.dataset.nearRadar = nearRadar;
        }
        if (element.classList.contains("pixel-world-surface") && worldFlow.value) {
          const width = innerWidth;
          const height = Math.max(140, innerHeight - panelKeyboard.value);
          const ax = Math.max(6, Math.min(width - 6, x * width));
          const ay = Math.max(6, Math.min(height - 6, y * innerHeight));
          const { dx, dy } = worldFlow.value;
          const half = Math.min(176, (width - 24) / 2);
          const cx = Math.max(half + 12, Math.min(width - half - 12, ax + dx));
          const up = dy < 0 ? ay >= 190 || ay > height / 2 : ay > height / 2 && height - ay < 265;
          const gap = Math.max(18, Math.min(52, Math.abs(dy)));
          const edge = ay + gap * (up ? -1 : 1);
          const available = Math.max(80, (up ? edge : height - edge) - 12);
          const anchorStyle = `${Math.round(cx)}:${Math.round(edge)}:${Math.round(available)}:${up}`;
          if (element.dataset.surfaceLayout === anchorStyle) continue;
          element.dataset.surfaceLayout = anchorStyle;
          element.dataset.opensUp = String(up);
          const values = {
            "--surface-x": cx + "px", "--surface-y": edge + "px", "--surface-room": available + "px",
            "--tether-distance": Math.hypot(cx - ax, edge - ay) + "px",
            "--tether-angle": Math.atan2(edge - ay, cx - ax) + "rad",
          };
          for (const [name, value] of Object.entries(values)) element.style.setProperty(name, value);
        }
      }
    }

    function scheduleWorldLayout() {
      if (worldLayoutFrame) return;
      worldLayoutFrame = requestAnimationFrame(() => {
        worldLayoutFrame = 0;
        if (lastWorldView) syncWorldInteractions(lastWorldView);
      });
    }

    function liveWorldPoint(target) {
      if (target.place) return target.place.geometry.points[0];
      return room.value?.peers.find(({ id }) => id === target.peer.id)?.point;
    }

    function worldAnchor(kind, id, name, point, actions, keepVisible = false) {
      return h("div", {
        key: kind + id, class: ["pixel-world-anchor", "pixel-world-" + kind], hidden: true,
        role: "group", "aria-label": name, "data-world-x": point.x, "data-world-y": point.y,
        "data-keep-visible": keepVisible, "data-pixel-secret": kind === "menu" ? "" : undefined,
      }, actions);
    }

    function canSignAt(stop) {
      return stop && !checkedIn.value.includes(stop.id) && roomState.value !== "connecting" && engineReady.value &&
        canCheckInAtStop(stop, person.value, engine.canStand);
    }

    function announceWorldAction(message, origin) {
      if (origin && !liveWorldPoint(origin.target)) return;
      worldFeedback.value = origin ? { ...origin, message } : null;
      worldActionNotice.value = origin ? "" : message;
      clearTimeout(worldActionTimer);
      worldActionTimer = setTimeout(() => { worldActionNotice.value = ""; worldFeedback.value = null; }, 3400);
    }

    function worldActionOptions(target) {
      const { place, peer } = target;
      if (place) {
        const stop = checkInStops.value.find(({ id }) => id === place.id);
        const binding = reviewedCompassPlace(scene.value, place);
        const contentTabs = binding && mini ? compassPlaces.value[place.id]?.tabs || [] : [];
        const openReal = (tab) => {
          openPlace(place.id, { fromWorld: true });
          realMap(place, tab);
        };
        return [
          canSignAt(stop) && { text: "签到", icon: "check", primary: true, run: (origin) => checkIn(stop, origin) },
          { text: "详情", icon: "info", panel: true, run: () => openPlace(place.id, { fromWorld: true }) },
          binding && { text: "校园地图", icon: "location", panel: true, directMap: true, run: () => openReal("") },
          contentTabs.includes("guide") && { text: "指南", icon: "info", panel: true, directMap: true, run: () => openReal("guide") },
          contentTabs.includes("talk") && { text: "说说", icon: "chat", panel: true, directMap: true, run: () => openReal("talk") },
          !draftCampus && { text: "分享", icon: "share", panel: true, run: () => openShare(place) },
        ].filter(Boolean);
      }
      return [
        nearbyFollowPeer(peer) && { text: "跟随", icon: "peers", primary: true, disabled: Boolean(followPending.value),
          run: (origin) => followAction("invite", peer, origin) },
        canGreetPeer(room.value) && { text: "挥手", icon: "smile", disabled: socialBusy.value,
          run: async (origin) => {
            await reactInCampus(campusEmotesByID.wave, origin);
            if (roomNotice.value) announceWorldAction(roomNotice.value, origin);
          } },
      ].filter(Boolean);
    }

    function renderWorldMenu(target) {
      const options = worldActionOptions(target);
      if (!options.length) return null;
      const anchor = target.place?.geometry.points[0] || target.peer.point;
      const startAngle = options.length === 2 ? Math.PI / 2 : 0;
      return worldAnchor("menu", target.key, target.name + "互动选项", anchor, [
        h("div", { class: "pixel-ring-origin", "aria-hidden": "true" }),
        h("div", { class: ["pixel-ring-menu", options.length > 4 && "pixel-ring-menu-wide"] }, options.map((action, index) => {
          const angle = startAngle + 2 * Math.PI * index / options.length;
          return button(action.text, () => {
            if (drawer.value || document.hidden || worldMenu.value !== target.key) return;
            const fresh = findInteraction(engine?.point());
            if (fresh?.key !== target.key) { worldMenu.value = ""; return; }
            const current = worldActionOptions(fresh).find(({ text }) => text === action.text);
            if (!current || current.disabled) return;
            const radius = options.length > 4 ? 82 : 61;
            const origin = { target: fresh, action: action.text, dx: Math.sin(angle) * radius,
              dy: -Math.cos(angle) * radius, directMap: current.directMap === true };
            worldFlow.value = current.panel ? origin : null;
            worldMenu.value = "";
            void current.run(origin);
          }, { key: action.text, icon: action.icon, disabled: action.disabled, class: "pixel-ring-action",
            theme: action.primary ? "primary" : "default", variant: action.primary ? "base" : "outline",
            style: { "--ring-x": Math.sin(angle).toFixed(4), "--ring-y": (-Math.cos(angle)).toFixed(4) } });
        })),
      ]);
    }

    function renderWorldInteractions(panel, content) {
      const snapshot = room.value;
      const pair = snapshot?.follow;
      const paired = pair && snapshot.peers.find(({ id, point }) => id === pair.peerId && point);
      const target = interactionTarget.value;
      const flow = worldFlow.value;
      const feedback = worldFeedback.value;
      const feedbackPoint = feedback && liveWorldPoint(feedback.target);
      const flowPoint = flow && liveWorldPoint(flow.target);
      return h("div", { ref: worldInteractions, class: ["pixel-world-interactions", worldMenu.value && "pixel-world-interactions-open",
        content && "pixel-world-interactions-modal"],
        inert: panel && !content ? true : undefined }, [
        !panel && target?.key === worldMenu.value && renderWorldMenu(target),
        !panel && target && !worldMenu.value && desktopLayout.value && liveWorldPoint(target) &&
          worldAnchor("prompt", target.key, target.name, liveWorldPoint(target),
            h("button", { class: "pixel-nearby-key", type: "button", "aria-label": "互动",
              "aria-keyshortcuts": "E", onClick: (event) => interact(target, event) },
            [h("kbd", "E"), h("span", target.name)])),
        !panel && feedbackPoint && worldAnchor("result", feedback.target.key, feedback.target.name, feedbackPoint,
          h("p", { class: "pixel-world-result-label", role: "status",
            style: { "--origin-dx": feedback.dx + "px", "--origin-dy": feedback.dy + "px" } }, feedback.message)),
        !panel && paired && worldAnchor("peer", paired.id, "结伴状态", paired.point, followPanel(pair, paired)),
        content && flowPoint && worldAnchor("surface", flow.target.key, flow.target.name, flowPoint, [
          h("div", { class: "pixel-world-dismiss", onClick: () => close(), "aria-hidden": "true" }),
          h("div", { class: "pixel-ring-origin", "aria-hidden": "true" }),
          h("div", { class: "pixel-world-tether", "aria-hidden": "true" }),
          h("div", { class: "pixel-world-surface-position" }, content),
        ], true),
      ]);
    }

    function finishWorldFlow() {
      const flow = worldFlow.value;
      if (!flow) return false;
      worldFlow.value = null;
      lastPanelFocus = null;
      const target = findInteraction(engine?.point());
      if (!cleanView.value && target?.key === flow.target.key) {
        worldMenu.value = target.key;
        void nextTick(() => {
          if (lastWorldView) syncWorldInteractions(lastWorldView);
          const options = [...document.querySelectorAll(".pixel-world-menu button:not(:disabled)")];
          const action = options.find((item) => item.getAttribute("aria-label") === flow.action) || options[0];
          (action || stage.value)?.focus({ preventScroll: true });
        });
      } else void nextTick(() => stage.value?.focus({ preventScroll: true }));
      return true;
    }

    function setTheme(mode = themeMode.value) {
      if (!["system", "light", "dark"].includes(mode)) mode = "system";
      themeMode.value = mode;
      const resolved = mode === "system" ? (colorPreference.matches ? "dark" : "light") : mode;
      document.documentElement.setAttribute("theme-mode", resolved);
      engine?.setTheme?.(mode);
      try { localStorage.setItem("compass-pixel-theme", mode); } catch {}
    }

    function toggleClean(fromKeyboard = false) {
      worldMenu.value = "";
      pauseFollowMotion();
      engine?.clear?.();
      if (drawer.value) close();
      cleanView.value = !cleanView.value;
      engine?.setGuide?.(cleanView.value ? null : landmarkGuide.value?.trail);
      nextTick(() => {
        if (fromKeyboard === true) stage.value?.focus({ preventScroll: true });
        else if (cleanView.value) document.querySelector(".restore-hud button:last-child")?.focus();
        else document.querySelector(".hud-more")?.focus();
      });
    }

    function sceneShortcut(event) {
      if (event.type !== "keydown" || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          event.defaultPrevented || composingKeys(event) || editKeys(event.target) || event.target?.isContentEditable) return false;
      const key = event.key.toLowerCase();
      if (key === "escape" && worldMenu.value) {
        event.preventDefault();
        event.stopImmediatePropagation();
        worldMenu.value = "";
        void nextTick(() => {
          if (lastWorldView) syncWorldInteractions(lastWorldView);
          (document.querySelector(".pixel-nearby-key,.interaction-button") || stage.value)?.focus({ preventScroll: true });
        });
        return true;
      }
      const camera = key === "p" && engineReady.value && allowsCampusShutter(drawer.value) &&
        scene.value?.capabilities.camera === "public";
      const panel = drawer.value;
      const canUseWorld = !panel && engineReady.value && !cleanView.value;
      const social = scene.value?.capabilities;
      let action;
      if (camera && !worldMenu.value) action = () => void takePhoto();
      else if (!panel && (key === "h" || cleanView.value && key === "escape")) action = () => toggleClean(true);
      else if (key === "m" && panel === "atlas") action = () => close();
      else if (canUseWorld && key === "m") action = () => show("atlas");
      else if (canUseWorld && key === "e" && interactionTarget.value) action = () => interact(interactionTarget.value, { detail: 0 });
      else if (canUseWorld && key === "f" && social?.presence === "public") action = () => show("roster");
      else if (canUseWorld && ["t", "l"].includes(key) && (social?.chat === "public" || room.value?.chat))
        action = () => openChat(null, key === "l" ? "history" : "input");
      else if (canUseWorld && ["+", "=", "-", "_"].includes(key))
        action = () => engine.setZoom(engine.getZoom() * (key === "-" || key === "_" ? .88 : 1.14));
      else if (canUseWorld && key === "?") action = () => show("more");
      if (!action) return false;
      event.preventDefault();
      event.stopImmediatePropagation();
      shortcutHint.value = false;
      action();
      return true;
    }

    function dismissWorldMenu(event) {
      if (worldMenu.value && !event.target?.closest?.(".pixel-world-menu button,.interaction-button,.pixel-nearby-key")) worldMenu.value = "";
    }

    function drawOutfit() {
      const element = wardrobeCanvas.value;
      if (element && wardrobePainter && outfit.value) {
        wardrobePainter(element.getContext("2d"), element, 0, outfit.value);
      }
    }

    async function openWardrobe() {
      const current = engine?.appearance?.();
      if (!current) return;
      wardrobeSource = current;
      outfit.value = setupCampusOutfit(current);
      if (!outfit.value) { actionMessage.value = "当前装扮无法读取"; return; }
      show("wardrobe");
      try {
        const module = await import(assetURL(scene.value, "avatar.mjs"));
        wardrobePainter = module.drawCampusAvatar;
        drawOutfit();
      } catch { if (drawer.value === "wardrobe") actionMessage.value = "暂时无法显示装扮预览"; }
    }

    function saveWardrobe() {
      const values = setupCampusOutfit(outfit.value);
      if (!values || !wardrobeSource || !engine?.saveAppearance) return;
      engine.saveAppearance({ ...wardrobeSource, ...values });
      show("more");
      actionMessage.value = "装扮已保存";
    }

    function retryB401() {
      if (engineBoot.value !== "error") return;
      engineBoot.value = "loading";
      frameAttempt.value++;
    }
    function startB401(element) {
      const cleanup = [];
      function stop() {
        for (const release of cleanup.splice(0).reverse()) {
          try { release(); } catch {}
        }
      }
      function fail() {
        try { persistPose(true); } catch {}
        stop();
        engine = null;
        engineReady.value = false;
        engineBoot.value = "error";
        cancelAnimationFrame(followFrame);
        followFrame = 0;
        followSteering = undefined;
        autoMotion = false;
        stopLandmarkGuide();
      }
      return startPixelEngineProbe(() => {
        if (!lifespan || frame.value !== element) return "stop";
        const child = element.contentWindow;
        const runtime = child?.__ppEngine;
        const game = child?.PPGame;
        if (!runtime || !game?.isEntered()) {
          return loadedFrames.has(element) && child?.location.href !== "about:blank" && (!runtime || !game)
            ? "failed" : "waiting";
        }
        if (!engine) {
          child.__compassStand = (x, y) => isWalkable(scene.value, { x, y });
          // Old workbench assets still have the original autosave. A private managed visit blocks it.
          if (!child.__compassManagedPose) child.ppInvite = { compassManaged: true };
          const peers = connectB401PeerLayer(child, runtime, syncWorldInteractions);
          cleanup.push(() => peers?.stop());
          const moveKeys = new Set();
          let moveStick = false, movingSinceSample = false;
          const currentPoint = () => {
            const point = runtime.state();
            return { x: point.x * 32, y: point.y * 32, dir: point.dir };
          };
          const trackKey = (event) => {
            if (!movementKey.test(event.key)) return;
            const key = event.key.toLowerCase();
            if (event.type === "keydown") {
              if (!drawer.value && !document.hidden && !child.ppBlocksMove) stopFollowingOnMove();
              moveKeys.add(key);
              movingSinceSample = true;
            }
            else if (moveKeys.delete(key) && !drawer.value && !document.hidden) setPosition(currentPoint(), true);
          };
          const focusDesktopStage = (event) => {
            if (mini || event.pointerType !== "mouse" || event.button !== 0 || event.target?.id !== "game" || drawer.value) return;
            event.preventDefault();
            stage.value?.focus({ preventScroll: true });
          };
          const touch = connectPixelTouch(child.document.getElementById("game"), {
            canMove: () => !drawer.value && !document.hidden && !child.ppBlocksMove,
            move(x, y) {
              const releasing = moveStick && !x && !y;
              moveStick = Boolean(x || y);
              if (moveStick) stopFollowingOnMove();
              movingSinceSample ||= moveStick;
              runtime.setCompassMotion(x, y);
              if (releasing && !drawer.value && !document.hidden) setPosition(currentPoint(), true);
            },
            getZoom: () => runtime.compassZoom(),
            setZoom: (value) => runtime.setCompassZoom(value),
            min: 1, max: 2.6,
          });
          cleanup.push(() => touch.stop());
          const clearMovement = () => { moveKeys.clear(); moveStick = false; movingSinceSample = false; touch.clear(); runtime.clearInput(); };
          cleanup.push(clearMovement);
          function listen(type, handler, capture = false) {
            child.addEventListener(type, handler, capture);
            cleanup.push(() => child.removeEventListener(type, handler, capture));
          }
          listen("keydown", sceneShortcut, true);
          listen("pointerdown", dismissWorldMenu, true);
          listen("pointerdown", focusDesktopStage, true);
          listen("keydown", trackKey, true);
          listen("keyup", trackKey, true);
          listen("blur", clearMovement);
          function restorePose(point) {
            const target = { x: point.x / 32, y: point.y / 32 };
            if (!runtime.canStand(target.x, target.y)) return false;
            clearMovement();
            return runtime.arrive(target, null, point.zoom || runtime.compassZoom(), point.dir || runtime.state().dir);
          }
          engine = {
            point: currentPoint,
            modal(value) { game.setModal(value); clearMovement(); },
            walking() {
              const moved = movingSinceSample || moveStick || moveKeys.size > 0;
              movingSinceSample = false;
              return moved && !drawer.value && !document.hidden;
            },
            getZoom: () => runtime.compassZoom(),
            setZoom: (value) => runtime.setCompassZoom(value),
            canStand: (point) => runtime.canStand(point.x / 32, point.y / 32),
            canDriveFollow: () => !drawer.value && !document.hidden && !child.ppBlocksMove && !moveStick && !moveKeys.size,
            driveFollow(x, y) {
              runtime.setCompassMotion(x, y);
              movingSinceSample ||= Boolean(x || y);
            },
            setPeers: (snapshot) => peers?.update(snapshot),
            setGuide: (points) => peers?.setGuide(points),
            emotes: game.emotes || campusEmotes,
            restorePose,
            travel(point) {
              const arrived = restorePose(point);
              if (arrived) stopFollowOnArrival();
              return arrived;
            },
            labels: peers?.labels,
            setWeather: (preset) => runtime.setNameEggWeather?.(preset),
            setTheme: (mode) => child.PPTD?.setTheme?.(mode),
            appearance: () => runtime.appearance(),
            saveAppearance(values) { runtime.restoreAppearance(values); runtime.outfit(); },
            readAudio: () => child.PPAudio?.state?.(),
            setAudio: (name, value) => child.PPAudio?.set?.(name, value),
            resumeAudio: () => child.PPAudio?.resume?.(),
            key(type, event) {
              child.window.dispatchEvent(new child.KeyboardEvent(type, { key: event.key, code: event.code, bubbles: true, cancelable: true }));
            },
            clear: clearMovement,
            stop,
          };
          followSteering = createCampusFollowSteering(scene.value.world, engine.canStand);
          initializePose({ ...scene.value.spawn, dir: "up", zoom: engine.getZoom() });
          engineReady.value = true;
          engineBoot.value = "ready";
          weather.value = runtime.state().light || "day";
          applyPeers();
          setTheme();
          if (drawer.value) engine.modal(true);
          syncFollowMotion();
        }
        setPosition(engine.point(), engine.walking());
        if (drawer.value === "more") {
          const current = engine.readAudio();
          if (current && Object.keys(current).some((key) => current[key] !== audio.value?.[key])) audio.value = current;
        }
        return "ready";
      }, fail);
    }

    async function load() {
      if (loading || nativeLeaving || nativeReturnOnly.value) return;
      loading = true;
      status.value = "loading";
      alert.value = "";
      try {
        if (!sceneKey(slug)) throw new Error("没有找到这所校园");
        if (draftCampus && !sceneKey(draftCampus)) throw new Error("草稿校区无效");
        if (nativeHandoff && !nativePrincipal) {
          if (draftCampus) throw new Error("请从工作台进入草稿校区");
          const principal = await nativeHandoff.connect();
          if (!lifespan || nativeLeaving) return;
          nativePrincipal = principal;
          routeOwner = poseOwner = principal;
        }
        // Keep protected admissions off the older public cache key and its worker.
        const sceneURL = "/pixel/scene/" + slug;
        let payload, headers;
        if (nativeHandoff) {
          ({ payload, headers } = await readNativePixelScene(sceneURL + "?compassEntry=1", nativeView.signal));
        } else {
          const response = draftCampus ? await fetch("/pixel-workbench/api/" + draftCampus + "?preview=1", {
            headers: { Authorization: "Bearer " + (sessionStorage.getItem("compass-pixel-workbench") || "") },
          }) : await fetch(sceneURL);
          if (!response.ok) throw new Error(draftCampus ? "请从工作台打开这个校区的草稿" : "没有找到这所校园");
          payload = await response.json();
          headers = response.headers;
        }
        if (draftCampus) {
          if (payload.draft.slug !== slug) throw new Error("草稿校区不匹配");
          payload.scene = { ...payload.draft, draftAssets: true, capabilities: Object.fromEntries(
            Object.entries(payload.draft.capabilities).map(([name, mode]) => [name, mode === "preview" ? "public" : mode])) };
        }
        if (!lifespan || nativeLeaving) return;
        if (nativeHandoff && (payload.scene?.id !== nativeLaunch.campus || payload.scene?.slug !== slug)) {
          throw new Error("校区资料与这次入园不匹配");
        }
        const offlineScene = headers.get("X-Campus-Offline") === "1";
        if (nativeHandoff && offlineScene) throw new Error("请联网后重新进入校园");
        scene.value = payload.scene;
        compassPlaces.value = draftCampus ? {} : payload.placeFacts?.places || {};
        usingOfflineCampus.value = offlineScene;
        sceneVersion = payload.version || "draft";
        openSavedRoute();
        document.documentElement.style.setProperty("--campus", scene.value.theme);
        document.title = scene.value.schoolName + " · 像素校园";
        status.value = "ready";
        if (usingOfflineCampus.value) {
          roomState.value = "offline";
          if (!nativePrincipal) syncPoseOwner(null);
        } else {
          startRoom();
          void readBrowserAccountPolicy(scene.value, sceneVersion);
          if (scene.value.tier !== "playable" || scene.value.capabilities.walk !== "public") cachePublishedCampus();
        }
        if (requested) {
          const place = getPlace(scene.value, requested);
          if (place) { selected.value = place.id; drawer.value = "place"; }
          else alert.value = "这个地点目前不在公开地图上，已打开原校区。";
        }
      } catch (error) {
        if (!lifespan || nativeLeaving) return;
        status.value = "error";
        nativeReturnOnly.value = Boolean(error.returnRequired);
        alert.value = error.message;
      } finally { loading = false; }
    }

    async function recoverInNativeCampus() {
      if (!canRecoverNatively || nativeRecovering.value || nativeReturning.value || nativeLeaving) return;
      nativeRecovering.value = true;
      nativeRecoveryError.value = "";
      const { signal } = nativeView;
      const outcome = await openNativeCampusRecovery(nativeLaunch, signal);
      if (!lifespan || signal.aborted) return;
      nativeRecovering.value = false;
      if (outcome !== "opened") nativeRecoveryError.value = "暂时无法打开原生漫游，可返回小程序后重新进入。";
    }

    function nativeRecoveryAction() {
      if (!canRecoverNatively) return;
      return button(nativeRecovering.value ? "正在打开小程序" : "使用原生漫游", recoverInNativeCampus,
        { variant: "outline", size: "small", disabled: nativeRecovering.value || nativeReturning.value });
    }

    async function returnFromProtectedCampus() {
      if (nativeReturning.value || nativeRecovering.value) return;
      nativeReturning.value = nativeLeaving = true;
      nativeHandoff.close();
      const { signal } = nativeView;
      try {
        const api = await miniProgramBridge("navigateBack", signal);
        const outcome = await miniProgramReturn(api, "navigateBack", { delta: 1 }, signal);
        if (outcome === "opened" || signal.aborted) return;
        if (outcome === "failed" && !openedFromHome) {
          const bridge = await miniProgramBridge("reLaunch", signal);
          const fallback = await miniProgramReturn(bridge, "reLaunch", { url: coldCompassMapURL(slug, requested) }, signal);
          if (fallback === "opened" || signal.aborted) return;
        }
      } catch { /* The native navigation control is still available. */ }
      if (!lifespan || signal.aborted) return;
      nativeReturning.value = false;
      nativeReturnOnly.value = true;
      status.value = "error";
      alert.value = "请使用小程序左上角返回。";
    }

    function stopNativeEntry(event) {
      if (!nativeHandoff || event.persisted) return;
      nativeLeaving = true;
      nativeView.abort();
      nativeHandoff.close();
      channel?.stop();
    }

    function show(which, trigger) {
      cameraError.value = "";
      worldMenu.value = "";
      if (which === "signin" && drawer.value !== "signin") signinReturn = drawer.value;
      if (!drawer.value) lastPanelFocus = trigger || document.activeElement;
      actionMessage.value = "";
      drawer.value = which;
      roomNotice.value = "";
      if (which !== "chat") reportMessage.value = "";
      if (which === "more") {
        viewZoom.value = engine?.getZoom?.() ?? null;
        audio.value = engine?.readAudio?.() ?? null;
      }
      if (which === "album") void refreshAlbum();
    }

    function close(returnToAtlas = true) {
      if (drawer.value === "share") {
        closeShare();
        return;
      }
      shutter?.abort();
      photoJob++;
      renderingPhoto.value = false;
      cameraError.value = "";
      if (drawer.value === "signin") {
        stopAccountHandoff();
        const destination = signinReturn;
        signinReturn = undefined;
        if (destination) { show(destination); return; }
      }
      if (drawer.value === "photo" && photoReturn) {
        restoreCameraPanel();
        return;
      }
      if (drawer.value === "real" && realMapReturn && !worldFlow.value?.directMap) {
        const previous = realMapReturn;
        realMapReturn = undefined;
        show(previous);
        return;
      }
      realMapReturn = undefined;
      confirmPlace.value = "";
      if (drawer.value === "place" && placeBackToAtlas) {
        placeBackToAtlas = false;
        if (returnToAtlas !== false) { show("atlas"); return; }
        atlasListReturn = undefined;
      }
      const focus = lastPanelFocus;
      drawer.value = null;
      lastPanelFocus = null;
      if (finishWorldFlow()) return;
      void nextTick(() => {
        if (!drawer.value && !cleanView.value) (focus?.isConnected && focus !== frame.value ? focus : stage.value)?.focus({ preventScroll: true });
      });
    }
    function openPlace(id, { fromWorld = false } = {}) {
      if (!getPlace(scene.value, id)) return;
      worldPlaceDetails.value = fromWorld;
      placeBackToAtlas = drawer.value === "atlas";
      if (placeBackToAtlas) atlasListReturn = { scroll: panelBody.value?.scrollTop || 0,
        resultsScroll: panelBody.value?.querySelector(".atlas-results")?.scrollTop || 0, place: id };
      confirmPlace.value = "";
      selected.value = id;
      show("place");
    }
    function stopLandmarkGuide() {
      guideController = null;
      landmarkGuide.value = null;
      engine?.setGuide?.(null);
    }
    function refreshLandmarkGuide(point) {
      const place = guideController.place;
      const route = guideController.update(point, performance.now());
      if (!route) return;
      if (route.state === "guiding") {
        landmarkGuide.value = { id: place.id, label: place.name, target: place.landing, trail: route.trail };
        engine?.setGuide?.(cleanView.value ? null : route.trail);
        return;
      }
      stopLandmarkGuide();
      const note = route.state === "arrived" ? "已到" + place.name + "附近" : "暂未找到可走路线";
      if (drawer.value === "place") { actionMessage.value = note; return; }
      routeMessage.value = note;
      clearTimeout(routeTimer);
      routeTimer = setTimeout(() => { routeMessage.value = ""; }, 3600);
    }
    function guideTo(place) {
      if (!engine || !place.landing) return;
      stopLandmarkGuide();
      guideController = createLandmarkGuide(scene.value.world, place, engine.canStand);
      refreshLandmarkGuide(engine.point());
      if (!landmarkGuide.value) return;
      peerRoute.value = null;
      pauseFollowMotion();
      stopFollowOnArrival();
      close(false);
    }
    function travel(place) {
      if (!engine || !place?.landing) return;
      if (!engine.travel({ ...place.landing, id: place.id, name: place.name })) {
        actionMessage.value = "这个地点当前无法安全抵达";
        return;
      }
      stopLandmarkGuide();
      peerRoute.value = null;
      setPosition(engine.point());
      persistPose(true);
      if (activeStops.value.some((stop) => stop.id === place.id && canCheckInAtStop(stop, person.value, engine.canStand))) recordStop(place.id);
      close(false);
    }
    function keyboard(event) {
      const identity = event.code || event.key.toLowerCase();
      if (event.type === "keyup") {
        const held = hostMoveKeys.get(identity);
        if (hostMoveKeys.delete(identity)) {
          event.preventDefault();
          engine?.key?.("keyup", held);
        }
        return;
      }
      if (event.defaultPrevented || composingKeys(event) || event.altKey || event.ctrlKey || event.metaKey) return;
      if (sceneShortcut(event)) return;
      if (event.key === "Escape") {
        if (!event.repeat && drawer.value) {
          event.preventDefault();
          if (confirmPlace.value) { confirmPlace.value = ""; return; }
          if (reportMessage.value) { reportMessage.value = ""; return; }
          close();
        }
        return;
      }
      if (event.key === "Tab" && (drawer.value || worldMenu.value)) {
        const scope = document.querySelector(drawer.value ? ".pixel-panel" : ".pixel-world-menu");
        const nodes = [...(scope?.querySelectorAll(focusableSelector) || [])].filter((item) => !item.hidden && item.getClientRects().length);
        if (nodes.length) {
          const first = nodes[0], last = nodes.at(-1);
          if (!scope.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
          else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
        return;
      }
      if (!drawer.value && !editKeys(event.target) && !event.target?.isContentEditable && engine?.key &&
          (!event.target?.closest?.("button,a,[role=button]") || event.target.closest(".pixel-world-menu")) &&
          (movementKey.test(event.key) || event.key === "Shift")) {
        if (event.repeat || hostMoveKeys.has(identity)) return;
        shortcutHint.value = false;
        hostMoveKeys.set(identity, { key: event.key, code: event.code });
        if (worldMenu.value) stage.value?.focus({ preventScroll: true });
        worldMenu.value = "";
        event.preventDefault();
        engine.key("keydown", event);
      }
    }

    function openChat(trigger, focus = "input") {
      chatMode.value = "text";
      chatFocus = focus;
      show("chat", trigger);
    }

    async function updatePhoto() {
      const current = photo.value;
      if (!current) return;
      const job = ++photoJob;
      const format = photoType.value;
      const hidden = hideIdentity.value;
      const displayMode = `${format}:${hidden}`;
      if (photoURL.value && current.displayMode !== displayMode) {
        URL.revokeObjectURL(photoURL.value);
        photoURL.value = "";
      }
      current.blob = null;
      current.publicTarget = null;
      renderingPhoto.value = true;
      actionMessage.value = "";
      try {
        const photoFrame = hidden && current.anonymous ? current.anonymous : current.frame;
        const link = draftCampus ? "" : shareLink(scene.value, current.place);
        const source = format === "original" ? await makeCampusPhoto(photoFrame, scene.value, current.place, link)
          : await makePoster(photoFrame, scene.value, current.place, link, caption.value, current.stroll);
        const blob = await captureBlob(source);
        if (job !== photoJob) return;
        if (photoURL.value) URL.revokeObjectURL(photoURL.value);
        current.blob = blob;
        current.publicTarget = link ? { placeId: current.place?.id || "", link } : null;
        current.displayMode = displayMode;
        photoURL.value = URL.createObjectURL(blob);
      } catch {
        if (job === photoJob) {
          current.blob = null;
          if (photoURL.value) URL.revokeObjectURL(photoURL.value);
          photoURL.value = "";
          actionMessage.value = "暂时无法生成图片";
        }
      } finally {
        if (job === photoJob) renderingPhoto.value = false;
      }
    }
    function snapshotPanel(panel) {
      const focused = document.activeElement;
      return panel && { panel, message: actionMessage.value,
        label: focused?.closest(".pixel-panel") && focused.getAttribute("aria-label"),
        offsets: [...document.querySelectorAll(photoScrollAreas)].map(({ scrollLeft, scrollTop }) => ({ left: scrollLeft, top: scrollTop })),
      };
    }
    function restorePanelSnapshot(previous) {
      drawer.value = previous.panel;
      if (previous.share) shareTarget.value = previous.share;
      actionMessage.value = previous.message;
      void nextTick(() => {
        if (drawer.value !== previous.panel) return;
        document.querySelectorAll(photoScrollAreas).forEach((element, index) => {
          const offset = previous.offsets[index];
          if (offset) element.scrollTo(offset.left, offset.top);
        });
        if (previous.label) [...document.querySelectorAll(".pixel-panel [aria-label]")].find((element) =>
          element.getAttribute("aria-label") === previous.label)?.focus({ preventScroll: true });
      });
    }
    function restoreCameraPanel() {
      const previous = photoReturn;
      photoReturn = undefined;
      restorePanelSnapshot(previous);
    }
    function localOwner() {
      const realm = draftCampus ? "draft" : "public";
      return realm + (routeOwner === "visitor" ? ":visitor" : ":account:" + routeOwner);
    }
    async function refreshAlbum() {
      const ticket = ++albumRequest;
      const owner = localOwner();
      clearAlbumPreview();
      photos.value = [];
      albumLoading.value = true;
      if (roomState.value === "connecting") return;
      try {
        const list = await readAlbum(scene.value.id, owner);
        if (ticket === albumRequest && owner === localOwner() && drawer.value === "album") photos.value = list;
      } catch {
        if (ticket === albumRequest && drawer.value === "album") actionMessage.value = "本机相册暂不可用";
      } finally { if (ticket === albumRequest) albumLoading.value = false; }
    }
    function resetPhotoAccount() {
      if (drawer.value === "share" && shareTarget.value?.picture) closeShare();
      shutter?.abort();
      photoJob++;
      albumRequest++;
      photo.value = null;
      photos.value = [];
      clearAlbumPreview();
      photoReturn = undefined;
      if (photoURL.value) URL.revokeObjectURL(photoURL.value);
      photoURL.value = "";
      if (drawer.value === "photo") close();
      if (drawer.value === "album") void refreshAlbum();
    }
    async function takePhoto(stroll = null) {
      const originalPanel = drawer.value;
      if (!engine || shutter || !allowsCampusShutter(originalPanel)) return;
      const capture = shutter = new AbortController();
      pauseFollowMotion();
      const owner = localOwner();
      const viewedPlace = originalPanel === "place" ? picked() : null;
      const previous = snapshotPanel(originalPanel);
      cameraError.value = "";
      try {
        const camera = await loadCamera();
        if (capture.signal.aborted || drawer.value !== originalPanel) return;
        const { frame: frozen, anonymous, point } = await camera.capturePixelViewport({ child: frame.value?.contentWindow,
          stage: frame.value || canvas.value, captureGrid: engine.capture, readLabels: engine.labels, readPoint: engine.point, signal: capture.signal });
        if (capture.signal.aborted || drawer.value !== originalPanel) return;
        if (!originalPanel) lastPanelFocus = document.activeElement;
        if (previous) photoReturn = previous;
        if (photoURL.value) URL.revokeObjectURL(photoURL.value);
        photoURL.value = "";
        photoType.value = stroll ? "poster" : "original";
        caption.value = "";
        hideIdentity.value = false;
        photo.value = { owner, frame: frozen, anonymous, place: viewedPlace || nearbyPlace(scene.value, point, "", engine.canStand),
          stroll, id: crypto.randomUUID(), date: new Date().toISOString() };
        drawer.value = "photo";
        await updatePhoto();
      } catch {
        if (!capture.signal.aborted) {
          cameraError.value = "照片未生成，请再拍一次";
        }
      } finally { shutter = undefined; }
    }
    async function savePhoto() {
      const current = photo.value;
      if (!current?.blob || renderingPhoto.value || current.owner !== localOwner() || roomState.value === "connecting") return;
      const job = photoJob;
      try {
        await storePhoto({ key: current.id, campus: scene.value.id, owner: current.owner, date: current.date, caption: caption.value,
          place: current.place?.name || scene.value.name, publicTarget: current.publicTarget, blob: current.blob });
        if (photo.value === current && photoJob === job) actionMessage.value = "已保存到本机相册";
      } catch (error) { if (photo.value === current && photoJob === job) actionMessage.value = error.message; }
    }
    function photoFile() {
      if (renderingPhoto.value) return null;
      const blob = photo.value?.blob;
      return blob && new File([blob], scene.value.slug + "-" + photoType.value + ".png", { type: blob.type });
    }

    function clearAlbumPreview() {
      if (albumPreview.value) URL.revokeObjectURL(albumPreview.value.url);
      albumPreview.value = null;
    }

    function showAlbumPhoto(entry) {
      const wasOpen = albumPreview.value?.key === entry.key;
      clearAlbumPreview();
      if (!wasOpen && entry.blob instanceof Blob) albumPreview.value = { key: entry.key, url: URL.createObjectURL(entry.blob) };
    }

    function albumPublicTarget(entry) {
      const campus = scene.value;
      if (draftCampus || entry.campus !== campus.id || !(entry.blob instanceof Blob) || entry.blob.type !== "image/png") return null;
      if (entry.publicTarget === undefined) return { link: shareLink(campus), coded: false };
      const target = entry.publicTarget;
      if (!target || typeof target.placeId !== "string" || (target.placeId && !sceneKey(target.placeId))) return null;
      const place = target.placeId && getPlace(campus, target.placeId);
      if (target.placeId && !place) return null;
      const link = shareLink(campus, place);
      return target.link === link ? { link, coded: true } : null;
    }

    async function exportAlbumPhoto(entry, owner) {
      const target = albumPublicTarget(entry);
      if (!target || owner !== localOwner() || albumSaving.value) return;
      const campus = scene.value;
      const ticket = albumRequest;
      const current = () => lifespan && ticket === albumRequest && owner === localOwner() && drawer.value === "album";
      albumSaving.value = entry.key;
      actionMessage.value = "";
      try {
        const blob = target.coded ? entry.blob : await addCampusCodeToAlbumPhoto(entry.blob, campus, target.link);
        if (current()) download(blob, campus.slug + "-campus.png");
      } catch {
        if (current()) actionMessage.value = "这张照片暂时只能在本机相册查看";
      } finally { albumSaving.value = ""; }
    }
    function openShare(place, picture = null) {
      if (draftCampus || shareTarget.value) return;
      const campus = scene.value;
      const panelSnapshot = snapshotPanel(drawer.value);
      cancelMapReturn();
      shareTarget.value = { campus, place, picture, panelSnapshot, url: shareLink(campus, place),
        title: place?.name || campus.schoolName };
      manualShareLink.value = "";
      show("share");
    }
    function closeShare(restoreWorld = true) {
      const target = shareTarget.value;
      shareTarget.value = null;
      shareBusy.value = false;
      if (!target?.panelSnapshot) {
        drawer.value = null;
        const focus = lastPanelFocus;
        lastPanelFocus = null;
        if (restoreWorld && finishWorldFlow()) return;
        if (restoreWorld) void nextTick(() => {
          if (!drawer.value) (focus?.isConnected && focus !== frame.value ? focus : stage.value)?.focus({ preventScroll: true });
        });
        return;
      }
      restorePanelSnapshot(target.panelSnapshot);
    }
    async function shareTo(channel) {
      const target = shareTarget.value;
      if (!target || shareBusy.value) return;
      const current = () => lifespan && shareTarget.value === target;
      manualShareLink.value = "";
      actionMessage.value = "";
      shareBusy.value = true;
      try {
        if (mini) {
          const api = await miniProgramBridge("navigateTo");
          if (!current()) return;
          const parameters = new URLSearchParams({ campus: target.campus.id, channel });
          if (target.place) parameters.set("place", target.place.id);
          await new Promise((resolve, reject) => api.navigateTo({
            url: "/subpackages/pixel-web/pages/share/index?" + parameters, success: resolve, fail: reject,
          }));
          return;
        }
        if (channel === "timeline") {
          await buildSharePoster("保存海报后，可在微信朋友圈发布。");
          return;
        }
        if (navigator.share) {
          const file = target.picture && photoFile();
          if (file && navigator.canShare?.({ files: [file] })) {
            await navigator.share({ title: target.title, files: [file] });
          } else await navigator.share({ title: target.title, url: target.url });
        } else {
          await navigator.clipboard.writeText(target.url);
          if (current()) actionMessage.value = "链接已复制，可以发给好友";
        }
      } catch (error) {
        if (!current() || error?.name === "AbortError") return;
        actionMessage.value = mini ? "暂时无法打开微信分享，可以再试一次" : "长按或选中链接，发给好友";
        if (!mini) manualShareLink.value = target.url;
      } finally {
        if (current()) shareBusy.value = false;
      }
    }
    async function buildSharePoster(hint = "") {
      const target = shareTarget.value;
      if (!target || (target.picture && target.picture !== photo.value)) return;
      const current = () => lifespan && shareTarget.value === target;
      if (target.picture) {
        closeShare();
        target.picture.shareHint = hint;
        if (photoType.value !== "poster") photoType.value = "poster";
        else void updatePhoto();
        return;
      }
      shareBusy.value = true;
      actionMessage.value = "正在生成海报…";
      try {
        const image = new Image();
        image.src = assetURL(target.campus, "atlas.png");
        await image.decode();
        if (!current()) return;
        const fromWorld = worldFlow.value;
        closeShare(false);
        photoReturn = fromWorld ? { panel: "share", share: target, label: "生成海报", offsets: [] } : target.panelSnapshot;
        photoType.value = "poster";
        caption.value = "";
        hideIdentity.value = false;
        photo.value = { owner: localOwner(), frame: image, place: target.place, shareHint: hint, atlasPoster: true,
          id: crypto.randomUUID(), date: new Date().toISOString() };
        drawer.value = "photo";
        await updatePhoto();
      } catch {
        if (current()) actionMessage.value = "海报暂时无法生成，可以再试一次";
      } finally {
        if (current()) shareBusy.value = false;
      }
    }
    function cancelMapReturn() {
      if (!mapReturnAttempt) return;
      clearTimeout(mapReturnAttempt.timeout);
      mapReturnAttempt = undefined;
      mapReturnPending.value = false;
    }

    function realMap(place, tab = "") {
      if (drawer.value !== "place" || selected.value !== place.id || mapReturnPending.value) return;
      const binding = reviewedCompassPlace(scene.value, place);
      if (tab && !(binding && ["guide", "talk"].includes(tab) && compassPlaces.value[place.id]?.tabs?.includes(tab))) return;
      const api = window.wx?.miniProgram;
      function unavailable() {
        if (drawer.value === "real") return;
        realMapReturn = drawer.value;
        show("real");
      }
      if (mapReturnAttempt || !mini || !window.WeixinJSBridge || document.hidden ||
          (openedFromHome ? !api?.navigateBack || !api.postMessage : !api?.reLaunch)) return unavailable();

      const campusId = binding?.mapCampusId || scene.value.id;
      const query = new URLSearchParams({ view: "map", campus: campusId });
      if (binding) query.set("place", binding.mapPlaceId);
      if (tab) query.set("tab", tab);
      const panel = drawer.value;
      const viewedPlace = selected.value;
      const stillOpen = () => lifespan && !document.hidden && drawer.value === panel && selected.value === viewedPlace;
      const failed = (confirmed) => {
        if (mapReturnAttempt !== attempt || !mapReturnPending.value) return;
        if (confirmed) cancelMapReturn();
        else mapReturnPending.value = false;
        if (stillOpen()) unavailable();
      };
      // An elapsed wait does not tell us whether WeChat has already accepted the navigation.
      const attempt = { accepted: false, timeout: setTimeout(() => failed(false), 5000) };
      mapReturnAttempt = attempt;
      mapReturnPending.value = true;
      const success = () => { attempt.accepted = true; };
      const fail = () => { if (!attempt.accepted) failed(true); };
      void channel?.leave();
      try {
        if (openedFromHome) {
          api.postMessage({ data: { type: "compass-pixel-map", campusId, place: binding?.poiId || "", ...(tab && { tab }) } });
          api.navigateBack({ delta: 1, success, fail });
        } else {
          api.reLaunch({ url: "/pages/index/index?" + query, success, fail });
        }
      } catch { failed(false); }
    }
    if (mini && !draftCampus) {
      watch([scene, drawer, selected, photo, shareTarget], ([campus, panel, id, shot, target]) => {
        if (!campus) return;
        const place = panel === "share" ? target?.place
          : panel === "photo" ? shot?.place : panel === "place" ? getPlace(campus, id) : null;
        const url = new URL(location.href);
        url.pathname = "/c/" + campus.slug + (place ? "/p/" + place.id : "");
        url.searchParams.delete("place");
        if (url.href === location.href) return;
        try { history.replaceState(history.state, "", url); }
        catch { /* The visible place still has its own share action. */ }
      }, { flush: "post" });
    }
    watch(drawer, async (next, old) => {
      if (next) { worldMenu.value = ""; pauseFollowMotion(); }
      if (old === "album" && next !== "photo") clearAlbumPreview();
      if (Boolean(next) !== Boolean(old)) {
        hostMoveKeys.clear();
        engine?.modal(Boolean(next));
      }
      if (next) {
        await nextTick();
        if (drawer.value !== next) return;
        if (next === "atlas" && atlasListReturn && panelBody.value) {
          const { scroll, resultsScroll, place } = atlasListReturn;
          atlasListReturn = undefined;
          const row = Array.from(panelBody.value.querySelectorAll("[data-atlas-place]"))
            .find((item) => item.dataset.atlasPlace === place);
          row?.focus({ preventScroll: true });
          const results = panelBody.value.querySelector(".atlas-results");
          if (results) results.scrollTop = resultsScroll;
          panelBody.value.scrollTop = scroll;
        } else if (next === "atlas" && desktopLayout.value) document.querySelector(".pixel-panel-atlas input")?.focus({ preventScroll: true });
        else if (next === "chat" && chatFocus) {
          const target = chatFocus === "history" ? document.querySelector(".pixel-chat-history")
            : document.querySelector(".pixel-chat-composer input");
          (target || document.querySelector(".panel-title .pixel-panel-close"))?.focus({ preventScroll: true });
          chatFocus = undefined;
        }
        else if (!panelBody.value?.contains(document.activeElement)) document.querySelector(".panel-title .pixel-panel-close")?.focus({ preventScroll: true });
      }
      scheduleAccountStatus();
    });
    watch([worldFlow, worldFeedback, worldMenu, drawer, panelKeyboard], scheduleWorldLayout, { flush: "post" });
    watch(frame, (element, previous, onCleanup) => {
      if (element) onCleanup(startB401(element));
    });
    watch(canvas, (element) => {
      if (element && scene.value?.engine === "grid") {
        engine = activateGrid(element, scene.value, setPosition, syncWorldInteractions);
        initializePose({ ...scene.value.spawn, dir: "up", zoom: engine.getZoom() });
        applyPeers();
        engineReady.value = true;
        if (drawer.value) engine.modal(true);
      }
    });
    watch(engineReady, (ready) => {
      if (!ready) return;
      if (!usingOfflineCampus.value) cachePublishedCampus();
      if (scene.value?.capabilities.camera !== "public") return;
      const preload = () => { void loadCamera().catch(() => {}); };
      if (window.requestIdleCallback) {
        const handle = window.requestIdleCallback(preload, { timeout: 1800 });
        preloadCamera = () => window.cancelIdleCallback(handle);
      } else {
        const handle = setTimeout(preload, 600);
        preloadCamera = () => clearTimeout(handle);
      }
    });
    watch(atlasContainer, (element) => {
      stopAtlas?.();
      if (!element) { stopAtlas = null; return; }
      const fit = () => {
        const world = scene.value.world;
        atlasFit.value = desktopLayout.value ? Math.max(0, Math.floor(Math.min(element.clientWidth, element.clientHeight * world.width / world.height))) : 0;
      };
      const observer = new ResizeObserver(fit);
      observer.observe(element);
      const viewport = requestAnimationFrame(() => { fit(); element.scrollTo(atlasOffset.x, atlasOffset.y); });
      const controls = connectAtlasControls(element, {
        getScale: () => zoom.value,
        setScale: (value) => { zoom.value = value; },
        onScroll(x, y) { atlasOffset.x = x; atlasOffset.y = y; },
      });
      stopAtlas = () => { cancelAnimationFrame(viewport); observer.disconnect(); controls(); };
    });
    watch([photoType, caption, hideIdentity], () => { if (drawer.value === "photo") void updatePhoto(); }, { flush: "sync" });
    onMounted(() => {
      void load();
      let saved;
      try { saved = localStorage.getItem("compass-pixel-theme"); } catch {}
      setTheme(saved || "system");
      colorPreference.addEventListener("change", systemThemeChanged);
      desktopMedia.addEventListener("change", syncDesktopLayout);
      addEventListener("resize", scheduleWorldLayout);
      hintTimer = setTimeout(() => { shortcutHint.value = false; }, 11000);
      if (!nativeHandoff) miniSDK();
      addEventListener("keydown", keyboard);
      addEventListener("keyup", keyboard);
      addEventListener("blur", interrupt);
      addEventListener("pagehide", flushPose);
      addEventListener("pagehide", cancelMapReturn);
      addEventListener("pagehide", stopNativeEntry);
      addEventListener("pageshow", resumeAccountStatus);
      addEventListener("focus", resumeAccountStatus);
      addEventListener("online", resumeAccountStatus);
      addEventListener("offline", suspendBrowserAccount);
      addEventListener("storage", syncCheckInStorage);
      addEventListener("storage", browserAccountStorage);
      document.addEventListener("visibilitychange", interrupt);
      document.addEventListener("pointerdown", dismissWorldMenu, true);
      document.addEventListener("visibilitychange", resumeAccountStatus);
      document.addEventListener("focusin", panelViewport.request);
      document.addEventListener("focusout", panelViewport.request);
      viewport?.addEventListener("resize", panelViewport.request);
      viewport?.addEventListener("scroll", panelViewport.request);
    });
    function flushPose() { persistPose(true); }
    function syncDesktopLayout() { desktopLayout.value = !mini && desktopMedia.matches; }
    function interrupt() {
      worldMenu.value = "";
      hostMoveKeys.clear();
      if (document.hidden) flushPose();
      pauseFollowMotion();
      engine?.clear?.();
    }
    function resumeAccountStatus() {
      nativeHandoff?.resume();
      browserOnline.value = navigator.onLine !== false;
      scheduleAccountStatus(0);
      void refreshBrowserAccount();
    }
    function systemThemeChanged() { if (themeMode.value === "system") setTheme(); }
    onUnmounted(() => {
      desktopMedia.removeEventListener("change", syncDesktopLayout);
      removeEventListener("resize", scheduleWorldLayout);
      cancelAnimationFrame(worldLayoutFrame);
      clearTimeout(hintTimer);
      shutter?.abort();
      photoJob++;
      preloadCamera?.();
      stopAccountHandoff();
      stopBrowserCheck();
      browserAccountLifetime.abort();
      nativeView?.abort();
      nativeHandoff?.close();
      cancelMapReturn();
      flushPose();
      lifespan = false;
      clearTimeout(followNoticeTimer);
      cancelAnimationFrame(followFrame);
      pauseFollowMotion();
      engine?.stop?.();
      channel?.stop();
      stopAtlas?.();
      stopLandmarkGuide();
      clearTimeout(joinTimer);
      clearTimeout(reactionTimer);
      clearTimeout(routeTimer);
      clearTimeout(worldActionTimer);
      removeEventListener("keydown", keyboard); removeEventListener("keyup", keyboard);
      removeEventListener("blur", interrupt); document.removeEventListener("visibilitychange", interrupt);
      document.removeEventListener("pointerdown", dismissWorldMenu, true);
      removeEventListener("pagehide", flushPose);
      removeEventListener("pagehide", cancelMapReturn);
      removeEventListener("pagehide", stopNativeEntry);
      removeEventListener("storage", syncCheckInStorage);
      removeEventListener("storage", browserAccountStorage);
      document.removeEventListener("visibilitychange", resumeAccountStatus);
      removeEventListener("pageshow", resumeAccountStatus);
      removeEventListener("focus", resumeAccountStatus);
      removeEventListener("online", resumeAccountStatus);
      removeEventListener("offline", suspendBrowserAccount);
      colorPreference.removeEventListener("change", systemThemeChanged);
      document.removeEventListener("focusin", panelViewport.request);
      document.removeEventListener("focusout", panelViewport.request);
      viewport?.removeEventListener("resize", panelViewport.request);
      viewport?.removeEventListener("scroll", panelViewport.request);
      panelViewport.cancel();
      if (photoURL.value) URL.revokeObjectURL(photoURL.value);
      clearAlbumPreview();
    });

    function strollPanel(route, stops) {
      const selectedRoute = routeState.id === route.id;
      const visited = selectedRoute ? routeState.visited : [];
      const complete = visited.length === stops.length;
      return h("section", { class: "stroll-card", key: route.id, "aria-label": route.name }, [
        h("div", { class: "stroll-heading" }, [h("strong", route.name), h("span", visited.length + "/" + stops.length)]),
        h("ul", { class: "stroll-stops" }, stops.map((stop) => h("li", { key: stop.id }, [
          button(stop.name, () => openPlace(stop.id), { size: "small", icon: "location",
            variant: visited.includes(stop.id) ? "light" : "text", theme: visited.includes(stop.id) ? "primary" : "default",
            title: visited.includes(stop.id) ? stop.name + " · 已到访" : stop.name }),
          visited.includes(stop.id) && h("span", { class: "stroll-visited" }, "已到访"),
        ]))),
        !selectedRoute && h("p", { class: "muted" }, "逛过这些地标，留下一张校园海报。"),
        complete && scene.value.capabilities.camera === "public" ? button("拍纪念海报", () => takePhoto({
          title: route.name, stops: stops.map(({ name }) => name),
        }), { icon: "camera", size: "small", theme: "primary", class: "stroll-primary", disabled: !engineReady.value }) : null,
        !complete && (!selectedRoute || routeState.paused) && button(selectedRoute ? "继续漫步" : "开始漫步", () => startStroll(route),
          { disabled: !engineReady.value, theme: "primary", size: "small", class: "stroll-primary" }),
        !complete && selectedRoute && !routeState.paused && button("暂停漫步", () => {
          routeState.paused = true;
          routeMessage.value = "";
          persistRoute();
        }, { variant: "text", size: "small" }),
      ]);
    }

    function atlasPanel() {
      const current = scene.value;
      const places = placesMatching(current, search.value, category.value);
      const categories = [...new Set(current.features.filter((item) => item.kind === "place").map((item) => item.category).filter(Boolean))];
      const routes = current.routes.map((route) => ({ route, stops: strollStops(current, route) })).filter(({ stops }) => stops.length);
      return h("div", { class: "atlas-layout" }, [
        h("div", { class: "atlas-filters" }, [
          ...routes.map(({ route, stops }) => strollPanel(route, stops)),
        h(Input, { modelValue: search.value, "onUpdate:modelValue": (value) => { search.value = value; },
          placeholder: "找校园地点", clearable: true, "aria-label": "找校园地点" }),
        h("div", { class: "atlas-categories" }, ["", ...categories].map((item) => button(item || "全部",
          () => { category.value = item; }, { size: "small", theme: item === category.value ? "primary" : "default",
            variant: item === category.value ? "light" : "text", key: item }))),
        ]),
        atlas(current, { features: [...current.features.filter((item) => item.kind !== "place" && item.kind !== "obstacle"), ...places],
          selected: selected.value, player: person.value, onPick: openPlace, scale: zoom.value, viewRef: atlasContainer, fitWidth: desktopLayout.value ? atlasFit.value : 0,
          peers: roomState.value === "connected" ? room.value?.peers.filter((peer) => peer.id !== room.value?.viewer?.id) : [],
          trail: landmarkGuide.value?.trail || peerRoute.value?.trail }),
        h("div", { class: "atlas-results" }, [
        peerRoute.value && h("div", { class: "atlas-zoom" }, [
          h("span", { "data-pixel-private": "" }, "正在前往 " + peerRoute.value.label),
          button("结束找同学", () => { peerRoute.value = null; }, { variant: "text", size: "small" }),
        ]),
        places.length ? h("div", { class: "location-list" }, places.map((place) => button(place.name, () => openPlace(place.id),
          { icon: "location", variant: "text", key: place.id, "data-atlas-place": place.id,
            "aria-pressed": place.id === selected.value }))) : h("p", { class: "muted" }, "没找到匹配的地点"),
        ]),
      ]);
    }
    function placePanel() {
      const place = picked();
      if (!place) return [h("p", "此地点当前不可用")];
      const binding = reviewedCompassPlace(scene.value, place);
      const facts = binding && compassPlaces.value[place.id];
      const stop = checkInStops.value.find(({ id }) => id === place.id);
      const signed = stop && checkedIn.value.includes(stop.id);
      const canTravel = Boolean(!worldPlaceDetails.value && neighbor.value?.id !== place.id && engineReady.value &&
        place.landing && engine.canStand(place.landing));
      const confirming = canTravel && confirmPlace.value === place.id;
      return [
        h("div", { class: "place-context" }, [
          h(Tag, { theme: "primary", variant: "light" }, () => place.category || "校园地点"),
          h("span", scene.value.name),
        ]),
        place.description && h("p", { class: "muted" }, place.description),
        facts ? h("div", { class: "place-facts", "aria-label": "真实地点资料" }, [
          h("p", "校园地图 · " + facts.mapName + (facts.positionStatus === "estimated"
            ? " · 示意位置（范围约 " + facts.uncertaintyM + " 米）" : "")),
          facts.description && h("p", facts.description),
          h("div", { class: "place-sources" }, facts.sources.map(({ title, url }) =>
            h("a", { href: url, target: "_blank", rel: "noopener noreferrer", key: url }, title))),
        ]) : binding && place.real.accuracy === "approximate" && h("p", { class: "muted" }, "真实位置仅作约略参考"),
        signed ? h("p", { class: "muted", "data-pixel-private": "" }, "今日已签到 · 仅保存在本机") :
          stop && !worldPlaceDetails.value && h("p", { class: "muted" }, "靠近后点「互动」即可签到。"),
        !worldPlaceDetails.value && h("div", { class: "panel-actions" }, [
          canTravel && !confirming && button("带路", () => guideTo(place), { icon: "map", theme: "primary" }),
          canTravel && !confirming && button("前往", () => { confirmPlace.value = place.id; }, { variant: "outline" }),
          !draftCampus && button("分享", () => openShare(place), { icon: "share", variant: "text" }),
        ]),
        !draftCampus && (binding || !worldPlaceDetails.value) && h("div", { class: "panel-actions", "aria-label": "校园地点服务" }, [
          button(binding ? "在真实地图看" : "看真实校区", () => realMap(place),
            { icon: "location", variant: "outline", disabled: mapReturnPending.value }),
          ...(binding && mini ? (facts?.tabs || []).filter((tab) => ["guide", "talk"].includes(tab)).map((tab) =>
            button(tab === "guide" ? "指南" : "说说", () => realMap(place, tab),
              { icon: tab === "guide" ? "info" : "chat", variant: "text", disabled: mapReturnPending.value })) : []),
        ]),
        mapReturnPending.value && h("p", { class: "muted", role: "status" }, "正在打开校园地点…"),
        confirming && h("div", { class: "place-confirmation", role: "group", "aria-label": "确认前往" }, [
          h("p", "将角色移动到" + place.name + "的安全落点。"),
          button("取消", () => { confirmPlace.value = ""; }, { variant: "text" }),
          button("确认前往", () => travel(place), { theme: "primary" }),
        ]),
      ];
    }
    function photoPanel() {
      return [
        !photo.value?.atlasPoster && h("div", { class: "panel-actions" }, ["original", "poster"].map((kind) =>
          button(kind === "original" ? "照片" : "海报", () => { photoType.value = kind; },
            { variant: photoType.value === kind ? "light" : "text", theme: "primary" }))),
        photoURL.value ? h("img", { class: "photo-preview", src: photoURL.value, alt: "当前校园取景", "data-pixel-private": "" })
          : renderingPhoto.value ? h(Loading, { loading: true, text: "正在生成照片" })
            : actionMessage.value && button("重新生成", () => void updatePhoto(), { variant: "outline" }),
        photo.value?.anonymous && button(hideIdentity.value ? "显示昵称和聊天" : "隐藏昵称和聊天",
          () => { hideIdentity.value = !hideIdentity.value; }, { variant: "text", "aria-pressed": hideIdentity.value }),
        photoType.value === "poster" && h(Input, { placeholder: "写一行文字（可选）", modelValue: caption.value,
          "onUpdate:modelValue": (value) => { caption.value = Array.from(value).slice(0, 40).join(""); } }),
        photoType.value === "poster" && photo.value?.shareHint && h("p", { class: "muted" }, photo.value.shareHint),
        photoURL.value && h("div", { class: "panel-actions" }, [
          !draftCampus && button("保存图片", () => { const ready = photoFile(); if (ready) download(ready, ready.name); },
            { theme: "primary", disabled: renderingPhoto.value }),
          button("加入本机相册", savePhoto, { variant: "outline", disabled: renderingPhoto.value || roomState.value === "connecting" }),
          !draftCampus && button("分享", () => openShare(photo.value.place, photo.value),
            { variant: "text", icon: "share", disabled: renderingPhoto.value }),
        ]),
      ];
    }
    function sharePanel() {
      return [
        h("div", { class: "pixel-share-choices", key: "share-choices" }, [
          button("发给好友", () => shareTo("friend"), { icon: "chat", variant: "text", disabled: shareBusy.value }),
          button("朋友圈", () => shareTo("timeline"), { icon: "camera", variant: "text", disabled: shareBusy.value }),
          button("生成海报", () => buildSharePoster(), { icon: "image", variant: "text", disabled: shareBusy.value }),
        ]),
        manualShareLink.value && h("input", { class: "pixel-share-link", readonly: true,
          value: manualShareLink.value, "aria-label": "可分享的地点链接", onFocus: (event) => event.target.select() }),
      ];
    }
    function morePanel() {
      const account = browserAccount.value;
      const available = availableBrowserMode();
      const settings = controlsPanel({
        theme: themeMode.value, setTheme,
        visualZoom: viewZoom.value,
        setVisualZoom(value) { engine?.setZoom?.(value); viewZoom.value = engine?.getZoom?.() ?? null; },
        audio: audio.value,
        setAudio(name, value) { audio.value = engine.setAudio(name, value) || audio.value; },
        resumeAudio() { audio.value = engine.resumeAudio() || audio.value; },
        openWardrobe: engine?.appearance ? openWardrobe : null,
        renderWeather: engine?.setWeather ? () => h("div", { class: "panel-actions" },
          Object.entries(themes).map(([id, label]) => button(label, () => {
            weather.value = id; engine.setWeather(id);
          }, { theme: weather.value === id ? "primary" : "default", variant: weather.value === id ? "light" : "text" }))) : null,
        openAlbum: () => show("album"),
        restoreTrip: poseToRestore.value ? restoreSavedWalk : null,
        keepTrip: poseToRestore.value ? keepCurrentWalk : null,
        clean: toggleClean, credit: scene.value.credit || "校里校外",
      });
      const shortKeys = !mini && h("section", { class: "pixel-settings-section pixel-key-guide" }, [
        h("h2", "键盘操作"),
        ...[["WASD / ↑↓←→", "移动"], ["Shift", "按住加速"], ["E", "互动"], ["M", "全图"],
          ...(scene.value.capabilities.chat === "public" ? [["T / L", "聊天 / 记录"]] : []),
          ...(scene.value.capabilities.presence === "public" ? [["F", "在线名单"]] : []),
          ["P", "拍照"], ["H", "隐藏 / 恢复界面"], ["+ / −", "缩放"], ["Esc", "返回"]]
          .map(([keys, label]) => h("div", { key: keys }, [h("kbd", keys), h("span", label)])),
      ]);
      if (!available && !account && !browserAccountNotice.value) return [...settings, shortKeys];
      return [h("section", { class: "pixel-settings-section" }, [
        h("h2", "账号"),
        account ? [h("p", { class: "muted", "data-pixel-private": "" }, "已登录校里校外"),
          button("退出网页版登录", () => signOutWebAccount(account.principal), { variant: "outline", disabled: socialBusy.value })]
          : available && button("登录校里校外", () => show("signin"), { variant: "outline", disabled: socialBusy.value }),
        browserAccountNotice.value && h("p", { class: "muted", role: "status" }, browserAccountNotice.value),
      ]), ...settings, shortKeys];
    }

    function outfitPanel() {
      if (!outfit.value) return h("p", { class: "muted" }, "暂时无法读取装扮");
      return wardrobePanel({
        draft: outfit.value,
        update(key, value) { outfit.value[key] = value; drawOutfit(); },
        attach(element) { wardrobeCanvas.value = element; drawOutfit(); },
        save: saveWardrobe, cancel: () => show("more"),
      });
    }
    function albumPanel() {
      if (albumLoading.value) return h(Loading, { loading: true, text: "正在打开相册" });
      const owner = localOwner();
      return photos.value.length ? photos.value.map((entry) => {
        const preview = albumPreview.value?.key === entry.key ? albumPreview.value : null;
        return h("div", { key: entry.key }, [
          h("div", { class: "album-row" }, [
            h("span", { "data-pixel-private": "" }, entry.place + " · " + entry.date.slice(0, 10)),
            entry.blob instanceof Blob && button(preview ? "收起" : "查看", () => showAlbumPhoto(entry), { variant: "text" }),
            albumPublicTarget(entry) && button("保存", () => exportAlbumPhoto(entry, owner),
              { variant: "text", disabled: Boolean(albumSaving.value) }),
            button("删除", async () => {
              if (owner !== localOwner() || !window.confirm("删除这张本机照片？")) return;
              try {
                await removePhoto(scene.value.id, owner, entry.key);
                if (owner === localOwner() && drawer.value === "album") await refreshAlbum();
              } catch { if (owner === localOwner() && drawer.value === "album") actionMessage.value = "没有删除成功，请再试一次"; }
            }, { variant: "text", theme: "danger" }),
          ]),
          preview && h("img", { class: "album-photo-preview", src: preview.url, alt: entry.place + "的本机照片", "data-pixel-secret": "" }),
        ]);
      }) : [h("p", { class: "muted" }, "还没有保存的照片")];
    }
    function realPanel() {
      const place = picked();
      const binding = reviewedCompassPlace(scene.value, place);
      const facts = binding && compassPlaces.value[place.id];
      const mapLabel = facts?.mapLabel || facts?.mapName || place?.name;
      return [
        h("p", scene.value.schoolName + " · " + scene.value.name),
        binding && h("p", { class: "muted" }, "校园地图地点 · " + mapLabel),
        scene.value.slug === "shenzhong" && h("p", { class: "muted" }, "河北省衡水市深州市长江东路"),
        h("p", { class: "muted" }, mini ? "当前小程序连接不可用，请用系统返回。"
          : binding ? `在「校里校外」微信小程序打开这所学校，在校园地图中选择「${mapLabel}」。`
            : "可在「校里校外」微信小程序搜索校名，查看真实地图与学校资料。"),
      ];
    }
    function talkPanel() {
      if (usingOfflineCampus.value) return [h("p", { class: "muted" }, "当前离线，联网后可以聊天。"),
        button("重新联网", () => location.reload(), { theme: "primary", variant: "light" })];
      if (roomState.value === "connecting") return h(Loading, { loading: true, text: "正在连接校园频道" });
      if (!room.value?.chat && !room.value?.presence) return h("p", { class: "muted" }, "这所校园暂未开放聊天。");
      return [h("div", { class: "pixel-chat-modes", role: "group", "aria-label": "聊天方式" },
        [["text", "文字", "chat"], ["quick", "表情和短语", "smile"]].map(([mode, label, icon]) =>
          button(label, () => { chatMode.value = mode; }, {
            icon, "aria-pressed": chatMode.value === mode, theme: chatMode.value === mode ? "primary" : "default",
            variant: chatMode.value === mode ? "light" : "text",
          }))), chatMode.value === "quick" ? reactionPanel()
          : !room.value.chat ? h("p", { class: "muted" }, "这所校园暂未开放文字聊天。") : channelPanel({
        snapshot: room.value, connected: roomState.value === "connected", busy: socialBusy.value,
        offlineDraft: roomState.value === "offline" && Boolean(chatDraftOwner),
        draft: chatDraft.value, setDraft: changeChat, send: sendChat, start: roomSignin(),
        notice: roomNotice.value, historyRef: historyScroll,
        revoke: (message) => {
          if (window.confirm("撤回这条消息？")) void roomOp("revoke", { messageId: message.id },
            () => { roomNotice.value = "消息已撤回"; });
        },
        block: (author) => {
          if (window.confirm("屏蔽「" + author.nickname + "」的消息和像素位置？")) void roomOp("block",
            { author: author.id }, () => { joinedNotice.value = ""; roomNotice.value = "已屏蔽该同学"; });
        },
        activeReport: reportMessage.value,
        beginReport(id) { reportMessage.value = id; reportReason.value = "abuse"; },
        cancelReport() { reportMessage.value = ""; },
        reason: reportReason.value,
        setReason(value) { reportReason.value = value; },
        report: () => roomOp("report", { messageId: reportMessage.value, reason: reportReason.value },
          () => { reportMessage.value = ""; roomNotice.value = "举报已收到"; }),
      })];
    }

    function reactionPanel() {
      const live = room.value.mode === "live";
      const interactive = roomState.value === "connected" && !socialBusy.value;
      const viewer = room.value.viewer;
      return [live && viewer && !room.value.positionPublic && h("div", { class: "pixel-channel-signin" }, [
        h("p", { class: "muted" }, room.value.presence
          ? "加入同游并公开像素位置后可发表情。" : "这所校园暂未开放同游表情。"),
        room.value.presence && button("在线名单", () => show("roster"), { variant: "outline" }),
      ]), ...emojiPanel({ snapshot: room.value, start: roomSignin(),
        emotes: live ? livePresenceEmotes : engine?.emotes || campusEmotes,
        canSend: Boolean(room.value.canWrite && interactive),
        canReact: Boolean(interactive && (live ? room.value.positionPublic : room.value.canWrite)),
        pick: reactInCampus,
        phrase: sendChat, notice: roomNotice.value,
      })];
    }

    function playersPanel() {
      const snapshot = room.value;
      const principal = pixelAccountPrincipal(snapshot?.viewer);
      const signout = snapshot?.mode === "preview" ?
        () => roomOp("signout", {}, () => { chatDraft.value = ""; postAttempt = undefined; }) :
        !mini && principal && hasPixelAccountHandoff(snapshot?.loginPath) ? () => signOutWebAccount(principal) : null;
      const place = neighbor.value;
      const here = snapshot?.joinedPresence && snapshot.peers.length && ["southwest-gate", "wenrui-garden"].includes(place?.id)
        ? place : null;
      return rosterPanel({
        snapshot, busy: socialBusy.value, connected: roomState.value === "connected",
        join: () => roomOp("join", { publicRoster: true }),
        leave: () => roomOp("leave", {}),
        setVisibility: (visible) => roomOp("visibility", { visible }),
        invite: here ? () => roomOp("invite", { place: here.id }, () => { roomNotice.value = "邀请已发送"; }) : null,
        invitePlace: (id) => getPlace(scene.value, id),
        openInvite: openPlace,
        find: findPeer,
        position: roomNotice.value,
        showFeed: showFeed.value, setFeed(value) { showFeed.value = value; },
        signout,
        start: roomSignin(), offline: roomState.value === "offline",
      });
    }

    function roomSignin() {
      if (!mini && (room.value?.mode === "preview" || availableBrowserMode())) return () => show("signin");
      return null;
    }

    function loginPanel() {
      const state = room.value;
      const handoff = accountRequest.value;
      return signinPanel({ snapshot: state, value: socialCode.value,
        change(value) { socialCode.value = value; }, busy: socialBusy.value, sign: signIn,
        handoff, accountBusy: accountBusy.value || !browserOnline.value, confirm: confirmAccountHandoff,
        login: availableBrowserMode() ? beginAccountHandoff : null,
        qrFailed: accountQRFailed.value, onQRFail() { if (accountRequest.value?.id === handoff?.id) accountQRFailed.value = true; },
        restart() { stopAccountHandoff(); void beginAccountHandoff(); } });
    }

    const panels = { chat: talkPanel, roster: playersPanel, signin: loginPanel, atlas: atlasPanel, place: placePanel, photo: photoPanel, share: sharePanel, more: morePanel, wardrobe: outfitPanel, album: albumPanel, real: realPanel };
    const titles = { chat: "聊天", roster: "在线同学", signin: "登录", atlas: "校园全图", photo: "拍照", more: "更多", wardrobe: "换装", album: "本机相册", real: "真实校区" };

    function renderPanel(panel, title, canPhoto, recovery, anchored) {
      return h("section", { class: ["pixel-panel", "pixel-panel-" + panel, anchored && "pixel-panel-anchored"],
        role: "dialog", "aria-modal": "true", "aria-label": title }, [
        h("header", { class: "panel-title" }, [
          h("h1", title),
          h("div", { class: "panel-title-actions" }, [
            panel === "more" && !draftCampus && button("分享校园", () => openShare(null), { icon: "share", iconOnly: true, variant: "text" }),
            canPhoto && allowsCampusShutter(panel) && button("拍照", () => takePhoto(), { icon: "camera", iconOnly: true, variant: "text", disabled: !engineReady.value }),
            button("关闭", close, { icon: "close", iconOnly: true, variant: "text", class: "pixel-panel-close" }),
          ]),
        ]),
        h("div", { class: "panel-body", ref: panelBody }, [
          recovery && panel !== "share" && h("section", { class: "scene-recovery-inline", role: "status" }, recovery()),
          panels[panel](),
        ]),
        (cameraError.value || actionMessage.value) && h("p", { class: "action-message", role: "status" }, cameraError.value || actionMessage.value),
      ]);
    }

    return () => {
      const current = scene.value;
      if (status.value !== "ready" || !current) {
        const returning = nativeReturning.value;
        const pending = status.value === "loading" || returning;
        const message = returning ? "正在返回小程序" : nativeHandoff && !nativePrincipal ? "正在确认小程序账号" : "正在打开校园";
        return h("main", { class: "initial" }, [
          pending ? h(Loading, { loading: true, text: message }) :
            h(Alert, { theme: "warning", message: navigator.onLine || nativeReturnOnly.value ? alert.value : "联网后可重新打开校园。" }),
          !pending && !nativeReturnOnly.value && button("重试", load, { variant: "outline" }),
          !pending && nativeRecoveryAction(),
          !pending && nativeRecoveryError.value && h("p", { role: "status" }, nativeRecoveryError.value),
          nativeHandoff && button("返回小程序", returnFromProtectedCampus, { variant: "text", disabled: returning || nativeRecovering.value }),
        ]);
      }
      const canWalk = current.tier === "playable" && current.capabilities.walk === "public";
      const canPhoto = canWalk && current.capabilities.camera === "public";
      const canChat = current.capabilities.chat === "public" || room.value?.chat;
      const panel = drawer.value;
      const panelTitle = panel === "share" ? shareTarget.value?.title || "分享"
        : panel === "place" ? picked()?.name || "校园地点"
          : panel === "photo" && photo.value?.atlasPoster ? "海报" : titles[panel];
      const interaction = !panel && !cleanView.value && canWalk ? interactionTarget.value : null;
      const waitingForEngine = canWalk && current.engine === "b401" && engineBoot.value !== "ready";
      const failedEngine = waitingForEngine && engineBoot.value === "error";
      const recovery = () => [
        h("p", "校园画面暂未加载，地点和全图仍可查看。"),
        h("div", { class: "scene-recovery-actions" }, [
          button("重试画面", retryB401, { theme: "primary", size: "small" }),
          !panel && button("看校园全图", () => show("atlas"), { variant: "outline", size: "small" }),
          nativeRecoveryAction(),
        ]),
        nativeRecoveryError.value && h("p", { role: "status" }, nativeRecoveryError.value),
      ];
      const anchored = Boolean(panel && worldFlow.value);
      const panelContent = panel && renderPanel(panel, panelTitle, canPhoto, failedEngine && recovery, anchored);
      return h("main", { class: ["pixel-root", mini && "mini-host", desktopLayout.value && "pixel-desktop"] }, [
        h("div", { ref: stage, tabindex: mini ? undefined : 0, "aria-label": mini ? undefined : "校园漫游",
          class: ["stage", "weather-" + weather.value], inert: panel ? true : undefined }, [
          canWalk && current.engine === "b401" && h("iframe", { ref: frame, key: frameAttempt.value, class: ["scene-frame", !engineReady.value && "scene-frame-pending"], title: current.schoolName + "像素校园",
            tabindex: mini ? undefined : -1,
            // The iframe's authored visit suppresses pre-compass autosave before the player takes over the pose.
            src: assetURL(current, "engine.html") + "#place=southwest-gate",
            onLoad: ({ currentTarget }) => loadedFrames.add(currentTarget), allow: "autoplay" }),
          canWalk && current.engine === "grid" && h("canvas", { ref: canvas, class: "scene-frame", "aria-label": "校园漫游画面" }),
          !canWalk && h("div", { class: "atlas-base" }, atlas(current, { onPick: openPlace })),
        ]),
        waitingForEngine && !panel && h("section", { class: "scene-recovery", role: "status" }, failedEngine
          ? recovery() : h(Loading, { loading: true, text: "正在准备校园画面" })),
        cleanView.value && h("div", { class: "restore-hud", inert: panel ? true : undefined }, [
          canPhoto && button("拍照", () => takePhoto(), { icon: "camera", iconOnly: true, class: "hud-button", disabled: !engineReady.value }),
          button("恢复界面", toggleClean, { class: "hud-button", variant: "outline" }),
        ]),
        !cleanView.value && h("header", { class: "hud-top", inert: panel ? true : undefined }, [
          h("div", { class: "hud-title" }, [h("strong", current.schoolName), h("span", draftCampus ? "草稿试玩 · " + current.name : neighbor.value?.name || current.name),
            usingOfflineCampus.value && button("重新联网", () => location.reload(), { variant: "text", size: "small", class: "offline-campus-reopen" })]),
          h("div", { class: "hud-top-actions" }, [
            !canWalk && button("全图", () => show("atlas"), { icon: "map", class: "hud-button" }),
            !browserAccount.value && availableBrowserMode() && button("登录", (event) => {
              show("signin", event.currentTarget);
              void beginAccountHandoff();
            }, { ariaLabel: "登录校里校外", class: "hud-button", variant: "outline" }),
            button("更多", (event) => show("more", event.currentTarget), { icon: "more", iconOnly: true, class: "hud-button hud-more" }),
          ]),
        ]),
        !cleanView.value && canWalk && h("div", { inert: panel ? true : undefined },
          [channelHud({ map: miniCampusMap(current, { player: person.value,
            showArtwork: desktopLayout.value,
            target: landmarkGuide.value?.target || peerRoute.value?.target,
            trail: landmarkGuide.value?.trail || peerRoute.value?.trail,
            peers: roomState.value === "connected" ? room.value?.peers.filter(({ id }) => id !== room.value.viewer?.id) : [],
            onClick: (event) => show("atlas", event.currentTarget) }),
            snapshot: room.value, state: roomState.value, roster: (event) => show("roster", event.currentTarget),
            rosterEnabled: current.capabilities.presence === "public", showFeed: showFeed.value,
            arrived: joinedNotice.value, outgoingEmote: outgoingEmote.value })]),
        (!cleanView.value && canWalk || anchored) && renderWorldInteractions(panel, anchored ? panelContent : null),
        !cleanView.value && !panel && followNotice.value && !room.value?.follow &&
          h("p", { class: "pixel-follow-feedback", role: "status" }, followNotice.value),
        alert.value && h("div", { class: "ambient-alert" }, h(Alert, { theme: "warning", message: alert.value, close: true,
          onClose: () => { alert.value = ""; } })),
        !panel && cameraError.value && h("div", { class: "camera-feedback", role: "status" }, cameraError.value),
        !cleanView.value && canWalk && ((interaction && !worldMenu.value && !desktopLayout.value) || routeMessage.value || worldActionNotice.value || landmarkGuide.value) && h("div", { class: "hud-context", inert: panel ? true : undefined }, [
          routeMessage.value && h("span", { class: "stroll-feedback", role: "status" }, routeMessage.value),
          worldActionNotice.value && h("span", { class: "stroll-feedback", role: "status" }, worldActionNotice.value),
          landmarkGuide.value && h("div", { class: "landmark-guide-hud", "aria-label": "地标带路" }, [
            h("strong", landmarkGuide.value.label),
            button("结束带路", stopLandmarkGuide, { icon: "close", iconOnly: true, variant: "text", size: "small" }),
          ]),
          interaction && !worldMenu.value && !desktopLayout.value && button("互动", (event) => interact(interaction, event), { class: "hud-button interaction-button", "data-pixel-secret": "",
            "data-ripple": "rgba(255,255,255,.22)", title: interaction.name, "aria-expanded": interaction.key === worldMenu.value }),
        ]),
        !cleanView.value && !worldMenu.value && !anchored && h("footer", { class: "hud-bottom", inert: panel ? true : undefined }, [
          h("div", { class: "hud-actions" }, [
            canPhoto && button("拍照", () => takePhoto(), { icon: "camera", theme: "primary", disabled: !engineReady.value, class: "hud-button photo-button" }),
            canWalk && (!desktopLayout.value || canChat) && button("聊天", (event) => openChat(event.currentTarget), {
              icon: "chat", class: "hud-button desktop-chat-button", "aria-keyshortcuts": "T" }),
          ]),
        ]),
        desktopLayout.value && canWalk && shortcutHint.value && !panel && !cleanView.value && !worldMenu.value &&
          h("div", { class: "pixel-start-hint", "aria-label": "漫游快捷键" }, [
            h("span", [h("kbd", "WASD"), "移动"]), h("span", [h("kbd", "E"), "互动"]),
            h("span", [h("kbd", "M"), "全图"]),
          ]),
        panel && !anchored && h("div", { class: ["panel-backdrop", "pixel-panel-overlay-" + panel, panel === "share" && "pixel-share-backdrop", panelKeyboard.value > 0 && "keyboard-open"],
          style: { "--panel-keyboard": panelKeyboard.value + "px" },
          onClick: (event) => { if (event.target === event.currentTarget) close(); } },
          panelContent),
      ]);
    };
  },
});
export function mountPixelPlayer(nativeLaunch) {
  createApp(player(nativeLaunch)).mount("#app");
}
