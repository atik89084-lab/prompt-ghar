import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  doc,
  updateDoc,
  arrayUnion,
  arrayRemove,
  increment,
  setDoc,
  deleteDoc,
  addDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const searchInput = document.getElementById("searchInput");
const mobileSearchInput = document.getElementById("mobileSearchInput");

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const sortButtons = document.querySelectorAll("[data-sort]");
const streamTitle = document.getElementById("streamTitle");
const streamCount = document.getElementById("streamCount");
const postsList = document.getElementById("postsList");

const feedLightbox = document.getElementById("feedImageLightbox");
const feedLightboxFullImg = document.getElementById("feedLightboxFullImg");
const closeFeedLightboxBtn = document.getElementById("closeFeedLightboxBtn");

const LOCAL_VIEWED_KEY = "prompt_ghor_viewed_posts_v2";
const LOCAL_VISITOR_KEY = "prompt_ghor_visitor_id_v1";
const STAR_PRICE_CENTS = 1;
const STAR_PACK_OPTIONS = [1, 5, 10, 50, 100, 200];

const REACTIONS = [
  { key: "like", emoji: "👍", label: "Like" },
  { key: "love", emoji: "❤️", label: "Love" },
  { key: "fire", emoji: "🔥", label: "Fire" },
  { key: "wow", emoji: "🤯", label: "Wow" },
  { key: "haha", emoji: "😂", label: "Haha" }
];
let currentUser = null;
let currentUserProfile = null;
let currentUserStarBalance = 0;
let followingSet = new Set();
let unsubscribeFollowing = null;
let allPosts = [];
let searchQuery = "";
let activeSort = "foryou";
let openPickerPostId = null;
let openPostMenuId = null;
let reactionModalState = null;
let starPopupState = null;
let longPressTimer = null;
let longPressTriggeredPostId = null;
let audioCtx = null;
const countedViewPostIds = new Set();

const creatorProfilesMap = new Map();
const creatorProfileUnsubs = new Map();
let unsubCurrentUserDoc = null;
let isHandlingBlockedAccount = false;

sortButtons.forEach((btn) => {
  const mode = btn.dataset.sort || "";
  btn.classList.toggle("active", mode === activeSort);
});
function logViewCheck(postId, message, extra = null) {
  if (extra !== null) {
    console.log(`[VIEW CHECK] (${postId || "feed"}): ${message}`, extra);
  } else {
    console.log(`[VIEW CHECK] (${postId || "feed"}): ${message}`);
  }
}

function openFeedLightbox(url) {
  if (!url || !feedLightbox || !feedLightboxFullImg) return;
  feedLightboxFullImg.src = url;
  feedLightbox.classList.remove("hidden");
}

function closeFeedLightbox() {
  if (!feedLightbox || !feedLightboxFullImg) return;
  feedLightbox.classList.add("hidden");
  feedLightboxFullImg.src = "";
}

closeFeedLightboxBtn?.addEventListener("click", closeFeedLightbox);
feedLightbox?.addEventListener("click", (e) => {
  if (e.target === feedLightbox || !e.target.closest(".img-lightbox-box img")) {
    closeFeedLightbox();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!feedLightbox?.classList.contains("hidden")) {
      closeFeedLightbox();
    } else if (starPopupState && !starPopupState.sending) {
      starPopupState = null;
      renderStarPopupModal();
    } else if (reactionModalState) {
      reactionModalState = null;
      renderReactionModal();
    } else if (openPostMenuId) {
      openPostMenuId = null;
      renderPosts();
    }
  }
});

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isUserDocVerified(data) {
  const d = data && typeof data === "object" ? data : {};
  const verifStatus = String(d.verificationStatus || d.verifiedStatus || "").toLowerCase();
  return (
    d.verified === true ||
    d.isVerified === true ||
    d.badgeVerified === true ||
    d.hasVerifiedBadge === true ||
    d.verifiedBadge === true ||
    verifStatus === "approved" ||
    verifStatus === "verified" ||
    verifStatus === "active"
  );
}
function getAccountModerationState(data) {
  if (!data || typeof data !== "object") {
    return { isBlocked: false, statusLabel: "", reason: "" };
  }
  const statusRaw = String(
    data.accountStatus || data.status || data.userStatus || ""
  )
    .trim()
    .toLowerCase();

  const isBanned =
    data.isBanned === true ||
    data.banned === true ||
    statusRaw === "banned" ||
    statusRaw === "ban";

  const isSuspended =
    data.isSuspended === true ||
    data.suspended === true ||
    statusRaw === "suspended" ||
    statusRaw === "suspend";

  if (!isBanned && !isSuspended) {
    return { isBlocked: false, statusLabel: "", reason: "" };
  }

  const reason = String(
    data.moderationReason ||
      data.banReason ||
      data.suspendReason ||
      data.statusReason ||
      ""
  ).trim();

  return {
    isBlocked: true,
    statusLabel: isBanned ? "Banned" : "Suspended",
    reason
  };
}

function showAccountBlockedPopup({ statusLabel, reason }) {
  const existing = document.getElementById("accountModerationPopup");
  if (existing) existing.remove();

  const safeTitle =
    statusLabel === "Banned"
      ? "Account Banned"
      : "Account Suspended";

  const safeDesc =
    statusLabel === "Banned"
      ? "Your Prompt Ghor account has been permanently banned by an administrator. You cannot access this account."
      : "Your Prompt Ghor account has been temporarily suspended by an administrator. You cannot access this account right now.";

  const reasonBoxHTML = reason
    ? `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);font-size:0.84rem;color:#e5e7eb;text-align:left;"><strong style="color:#f5b041;">Reason:</strong> ${escapeHTML(reason)}</div>`
    : "";

  const overlay = document.createElement("div");
  overlay.id = "accountModerationPopup";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:rgba(5,5,9,0.88);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px;";

  overlay.innerHTML = `
    <div role="dialog" aria-modal="true" style="width:100%;max-width:400px;background:#14141b;border:1px solid rgba(239,68,68,0.45);border-radius:16px;padding:22px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.75);">
      <div style="width:52px;height:52px;margin:0 auto 12px;border-radius:50%;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.4);color:#f87171;display:flex;align-items:center;justify-content:center;font-size:1.35rem;">
        <i class="fa-solid fa-ban"></i>
      </div>
      <h3 style="margin:0 0 8px;font-size:1.15rem;font-weight:800;color:#ffffff;">${escapeHTML(safeTitle)}</h3>
      <p style="margin:0;font-size:0.88rem;line-height:1.5;color:#9ca3af;">${escapeHTML(safeDesc)}</p>
      ${reasonBoxHTML}
      <button type="button" id="moderationPopupOkBtn" style="margin-top:18px;width:100%;padding:10px 14px;border:none;border-radius:10px;background:#f5b041;color:#111115;font-weight:800;font-size:0.9rem;cursor:pointer;">
        OK, Log Out
      </button>
    </div>
  `;

  document.body.appendChild(overlay);

  document.getElementById("moderationPopupOkBtn")?.addEventListener("click", () => {
    window.location.href = "login.html";
  });
}

async function enforceBlockedUserLogout(moderationState) {
  if (isHandlingBlockedAccount) return;
  isHandlingBlockedAccount = true;

  if (typeof unsubCurrentUserDoc === "function") {
    unsubCurrentUserDoc();
    unsubCurrentUserDoc = null;
  }
  if (unsubscribeFollowing) {
    unsubscribeFollowing();
    unsubscribeFollowing = null;
  }

  currentUser = null;
  currentUserProfile = null;
  currentUserStarBalance = 0;
  followingSet = new Set();

  showAccountBlockedPopup(moderationState);

  try {
    await logoutUser();
  } catch (_) {}

  setTimeout(() => {
    if (window.location.pathname.indexOf("login.html") === -1) {
      window.location.href = "login.html";
    }
  }, 3500);
}
function collectTrackedUserIds(posts) {
  const uids = new Set();
  (posts || []).forEach((post) => {
    if (!post) return;
    if (typeof post.authorId === "string" && post.authorId.trim()) {
      uids.add(post.authorId.trim());
    }
    const rx = post.reactions && typeof post.reactions === "object" ? post.reactions : {};
    Object.values(rx).forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((uid) => {
          if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
        });
      }
    });
    if (Array.isArray(post.likes)) {
      post.likes.forEach((uid) => {
        if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
      });
    }
    const rxUsers =
      post.reactionUsers && typeof post.reactionUsers === "object" ? post.reactionUsers : {};
    Object.keys(rxUsers).forEach((uid) => {
      if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
    });
    const sUsers =
      post.starUsers && typeof post.starUsers === "object" ? post.starUsers : {};
    Object.keys(sUsers).forEach((uid) => {
      if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
    });
  });
  return uids;
}

function syncCreatorProfiles(posts) {
  const neededUids = collectTrackedUserIds(posts);

  for (const [uid, unsub] of creatorProfileUnsubs.entries()) {
    if (!neededUids.has(uid)) {
      if (typeof unsub === "function") unsub();
      creatorProfileUnsubs.delete(uid);
      creatorProfilesMap.delete(uid);
    }
  }

  neededUids.forEach((uid) => {
    if (creatorProfileUnsubs.has(uid)) return;
    const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        creatorProfilesMap.set(uid, {
          name: data.name || data.displayName || "",
          photo: data.photo || data.photoURL || "",
          verified: isUserDocVerified(data)
        });
      } else {
        creatorProfilesMap.delete(uid);
      }
      renderPosts();
      if (reactionModalState) {
        renderReactionModal();
      }
    });
    creatorProfileUnsubs.set(uid, unsub);
  });
}

function getResolvedUserInfo(uid, fallbackName = "", fallbackPhoto = "") {
  const live = uid ? creatorProfilesMap.get(uid) : null;
  const isMe = Boolean(currentUser && uid && currentUser.uid === uid);

  const name =
    live?.name ||
    (isMe ? currentUserProfile?.name || currentUser.displayName || currentUser.email?.split("@")[0] : "") ||
    fallbackName ||
    "Member";

  const photo =
    live?.photo ||
    (isMe ? currentUserProfile?.photo || currentUser.photoURL : "") ||
    fallbackPhoto ||
    "";

  const verified = Boolean(
    live?.verified || (isMe ? currentUserProfile?.verified : false)
  );

  return { name, photo, verified };
}

function getResolvedAuthor(post) {
  const isMe = Boolean(currentUser && post?.authorId && currentUser.uid === post.authorId);
  const fallbackName =
    post?.authorName ||
    (isMe ? currentUser.displayName || currentUser.email?.split("@")[0] : "") ||
    "Member";
  const fallbackPhoto =
    post?.authorPhoto ||
    post?.authorAvatar ||
    (isMe ? currentUser.photoURL : "") ||
    "";

  return getResolvedUserInfo(post?.authorId, fallbackName, fallbackPhoto);
}

async function sendFeedNotification(targetUserId, payload = {}) {
  if (!currentUser || !targetUserId || currentUser.uid === targetUserId) return;
  const meInfo = getResolvedUserInfo(
    currentUser.uid,
    currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
    currentUser.photoURL || ""
  );

  await addDoc(collection(db, "users", targetUserId, "notifications"), {
    actorId: currentUser.uid,
    actorName: meInfo.name,
    actorPhoto: meInfo.photo,
    read: false,
    createdAt: serverTimestamp(),
    ...payload
  }).catch((err) => {
    console.error("Failed to send notification:", err);
  });
}

function playLikeSound(isRemoving = false) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = "sine";
    if (isRemoving) {
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    } else {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.11);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start(now);
    osc.stop(now + 0.13);
  } catch (_) {}
}
function getLocalVisitorId() {
  try {
    let vid = localStorage.getItem(LOCAL_VISITOR_KEY);
    if (!vid) {
      vid = "guest_" + Math.random().toString(36).slice(2) + "_" + Date.now().toString(36);
      localStorage.setItem(LOCAL_VISITOR_KEY, vid);
    }
    return vid;
  } catch (_) {
    return "guest_fallback";
  }
}

function getLocalViewedSet() {
  try {
    const raw = localStorage.getItem(LOCAL_VIEWED_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (_) {
    return new Set();
  }
}

function markLocalPostViewed(postId) {
  const viewed = getLocalViewedSet();
  viewed.add(postId);
  try {
    localStorage.setItem(LOCAL_VIEWED_KEY, JSON.stringify([...viewed]));
  } catch (_) {}
}

function formatTime(timestamp) {
  if (!timestamp) return "Just now";
  const date = typeof timestamp.toDate === "function" ? timestamp.toDate() : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "Just now";
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getPostReactionsMap(post) {
  const raw = post?.reactions && typeof post.reactions === "object" ? post.reactions : {};
  const likes = Array.isArray(post?.likes) ? post.likes : [];
  const normalized = {};

  REACTIONS.forEach((r) => {
    const list = Array.isArray(raw[r.key]) ? [...raw[r.key]] : [];
    normalized[r.key] = list;
  });

  likes.forEach((uid) => {
    const alreadyInAny = Object.values(normalized).some((arr) => arr.includes(uid));
    if (!alreadyInAny) {
      normalized.like.push(uid);
    }
  });

  return normalized;
}

function getUserReactionKey(reactionsMap, uid) {
  if (!uid) return null;
  for (const r of REACTIONS) {
    if ((reactionsMap[r.key] || []).includes(uid)) {
      return r.key;
    }
  }
  return null;
}

async function incrementPostView(post) {
  if (!post?.id) return;

  const viewerKey = currentUser?.uid || getLocalVisitorId();
  const localViewed = getLocalViewedSet();
  const viewedBy = Array.isArray(post.viewedBy) ? post.viewedBy : [];
  const currentViews = typeof post.views === "number" ? post.views : 0;

  if (countedViewPostIds.has(post.id)) {
    logViewCheck(post.id, "Already checked in this session", { views: currentViews });
    return;
  }

  if (localViewed.has(post.id) || viewedBy.includes(viewerKey)) {
    countedViewPostIds.add(post.id);
    markLocalPostViewed(post.id);
    logViewCheck(post.id, "Already counted earlier for this viewer", {
      viewerKey,
      views: currentViews
    });
    return;
  }

  countedViewPostIds.add(post.id);
  markLocalPostViewed(post.id);

  const payload = {
    views: increment(1),
    viewedBy: arrayUnion(viewerKey)
  };

  logViewCheck(post.id, "Sending Firestore view increment...", {
    viewerKey,
    previousViews: currentViews
  });

  try {
    await updateDoc(doc(db, "prompts", post.id), payload);
    logViewCheck(post.id, "View incremented successfully in Firestore!");
  } catch (err) {
    countedViewPostIds.delete(post.id);
    console.error(`[VIEW CHECK] (${post.id}): FAILED to update view count! Check Firestore Rules for 'views' and 'viewedBy'.`, err);
  }
}

function recordUniquePostViews(posts) {
  if (!Array.isArray(posts) || posts.length === 0) {
    logViewCheck("feed", "No posts available to check views.");
    return;
  }

  logViewCheck("feed", `Checking ${posts.length} post(s) for view count...`, {
    signedIn: Boolean(currentUser),
    viewerId: currentUser?.uid || getLocalVisitorId()
  });

  posts.forEach((post) => {
    incrementPostView(post);
  });
}
function bindFollowingListener(uid) {
  if (unsubscribeFollowing) {
    unsubscribeFollowing();
    unsubscribeFollowing = null;
  }
  followingSet = new Set();
  if (!uid) return;

  const followingCol = collection(db, "users", uid, "following");
  unsubscribeFollowing = onSnapshot(followingCol, (snap) => {
    followingSet = new Set(snap.docs.map((d) => d.id));
    renderPosts();
  });
}

function applyHeaderUserDisplay(user, docData) {
  const photo = docData?.photo || docData?.photoURL || user?.photoURL || "";
  const fallbackIcon = document.getElementById("headerProfileFallbackIcon");

  if (headerUserName) {
    headerUserName.textContent = "";
    headerUserName.classList.add("hidden");
  }

  if (headerAvatar) {
    if (photo) {
      headerAvatar.src = photo;
      headerAvatar.classList.remove("hidden");
      if (fallbackIcon) fallbackIcon.classList.add("hidden");
    } else {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
      if (fallbackIcon) fallbackIcon.classList.remove("hidden");
    }
  }
}

function updateAuthUI(user) {
  if (isHandlingBlockedAccount) return;

  currentUser = user;
  currentUserProfile = null;
  currentUserStarBalance = 0;

  if (typeof unsubCurrentUserDoc === "function") {
    unsubCurrentUserDoc();
    unsubCurrentUserDoc = null;
  }

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    applyHeaderUserDisplay(user, null);

    unsubCurrentUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
      const data = snap.exists() ? snap.data() || {} : null;
      const modState = getAccountModerationState(data);
      if (modState.isBlocked) {
        enforceBlockedUserLogout(modState);
        return;
      }

      const rawStarBal = data
        ? Number(data.starBalance ?? data.stars ?? 0)
        : 0;
      currentUserStarBalance = Number.isFinite(rawStarBal) && rawStarBal > 0 ? Math.floor(rawStarBal) : 0;

      currentUserProfile = data
        ? {
            name: data.name || data.displayName || "",
            photo: data.photo || data.photoURL || "",
            verified: isUserDocVerified(data)
          }
        : null;
      applyHeaderUserDisplay(user, data);
      renderPosts();
      if (reactionModalState) {
        renderReactionModal();
      }
      if (starPopupState && !starPopupState.sending) {
        const post = starPopupState.postId
          ? allPosts.find((p) => p.id === starPopupState.postId)
          : null;
        const postOwnerId = String(post?.authorId || "").trim();
        if (postOwnerId && postOwnerId === user.uid) {
          starPopupState = { postId: starPopupState.postId, mode: "own-post", sending: false };
        } else if (currentUserStarBalance <= 0) {
          starPopupState = { ...starPopupState, mode: "no-stars" };
        }
        renderStarPopupModal();
      }
    });

    bindFollowingListener(user.uid);
  } else {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    if (headerAvatar) {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
    }
    const fallbackIcon = document.getElementById("headerProfileFallbackIcon");
    if (fallbackIcon) fallbackIcon.classList.remove("hidden");

    bindFollowingListener(null);
  }

  if (allPosts.length > 0) {
    recordUniquePostViews(allPosts);
  }
  renderPosts();
}
function getCreatedTimestampMs(post) {
  if (!post?.createdAt) return Date.now();
  const d =
    typeof post.createdAt.toDate === "function"
      ? post.createdAt.toDate()
      : new Date(post.createdAt);
  return Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
}

function getEngagementVelocity(post, ageHours) {
  const reactionsMap = getPostReactionsMap(post);
  const likeCount = reactionsMap.like?.length || 0;
  const loveCount = reactionsMap.love?.length || 0;
  const fireCount = reactionsMap.fire?.length || 0;
  const wowCount = reactionsMap.wow?.length || 0;
  const hahaCount = reactionsMap.haha?.length || 0;

  const weightedReactions =
    likeCount * 4.5 +
    loveCount * 7.5 +
    fireCount * 7.5 +
    wowCount * 5.5 +
    hahaCount * 4;

  const starsCount = Math.max(0, Number(post?.stars) || 0);
  const commentsCount = Array.isArray(post?.comments) ? post.comments.length : 0;
  const savedCount = Array.isArray(post?.savedBy) ? post.savedBy.length : 0;
  const viewsCount = Math.max(0, Number(post?.views) || 0);

  const rawEngagement =
    weightedReactions +
    starsCount * 8.5 +
    commentsCount * 9.5 +
    savedCount * 6.5 +
    Math.min(viewsCount, 2000) * 0.28;

  const effectiveImpressions = Math.max(12, viewsCount);
  const engagementRate = Math.min(32, (rawEngagement / effectiveImpressions) * 22);
  const velocity = rawEngagement / Math.pow(ageHours + 1.25, 0.42);

  return {
    rawEngagement,
    engagementRate,
    velocity
  };
}

function computeFeedScore(post) {
  if (!post) return 0;
  const ageHours = Math.max(0, (Date.now() - getCreatedTimestampMs(post)) / (1000 * 60 * 60));
  const { rawEngagement, engagementRate, velocity } = getEngagementVelocity(post, ageHours);

  const freshnessScore = 76 / Math.pow(ageHours + 1.8, 1.05);
  const decayFactor = Math.pow(ageHours / 24 + 1, 0.24);
  const engagementScore = (rawEngagement * 0.85 + velocity * 1.65 + engagementRate * 1.35) / decayFactor;

  const hasVideo = Boolean(post.videoUrl);
  const hasImage = Boolean(post.imageUrl);
  const mediaBoost = hasVideo ? 8.5 : hasImage ? 6 : 0;

  const promptText = String(post.prompt || "").trim();
  const titleText = String(post.title || "").trim();
  const qualityBoost =
    (promptText.length >= 25 ? 3.5 : 0) +
    (promptText.length >= 90 ? 2 : 0) +
    (titleText.length >= 6 && post.model ? 1.5 : 0);

  const followingBoost =
    currentUser && post.authorId && followingSet.has(post.authorId) ? 28 : 0;

  const selfPostDampener =
    currentUser && post.authorId && currentUser.uid === post.authorId ? -5 : 0;

  return (
    freshnessScore +
    engagementScore +
    mediaBoost +
    qualityBoost +
    followingBoost +
    selfPostDampener
  );
}

function applyDiversityOrdering(scoredPosts) {
  const remaining = (Array.isArray(scoredPosts) ? scoredPosts : []).filter(
    (entry) => entry && entry.post
  );
  const ordered = [];
  const authorCounts = new Map();

  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestAdjustedScore = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const currentEntry = remaining[i];
      if (!currentEntry || !currentEntry.post) continue;

      const authorKey = String(currentEntry.post.authorId || currentEntry.post.id || "").trim();
      const seenCount = authorCounts.get(authorKey) || 0;
      const lastOrdered = ordered.length > 0 ? ordered[ordered.length - 1] : null;
      const prevAuthorKey = lastOrdered
        ? String(lastOrdered.authorId || lastOrdered.id || "").trim()
        : "";

      let penalty = seenCount * 16;
      if (prevAuthorKey && authorKey && prevAuthorKey === authorKey) {
        penalty += 26;
      }

      const adjustedScore = (Number(currentEntry.baseScore) || 0) - penalty;
      if (adjustedScore > bestAdjustedScore) {
        bestAdjustedScore = adjustedScore;
        bestIndex = i;
      }
    }

    const [picked] = remaining.splice(bestIndex, 1);
    if (picked && picked.post) {
      ordered.push(picked.post);
      const pickedAuthorKey = String(picked.post.authorId || picked.post.id || "").trim();
      authorCounts.set(pickedAuthorKey, (authorCounts.get(pickedAuthorKey) || 0) + 1);
    }
  }

  return ordered;
}
function renderReactionModal() {
  const existing = document.getElementById("reactionViewerModal");
  if (existing) existing.remove();

  if (!reactionModalState) return;
  const post = allPosts.find((p) => p && p.id === reactionModalState.postId);
  if (!post) {
    reactionModalState = null;
    return;
  }

  const reactionsMap = getPostReactionsMap(post);
  const reactionUsers =
    post.reactionUsers && typeof post.reactionUsers === "object" ? post.reactionUsers : {};
  const starUsers =
    post.starUsers && typeof post.starUsers === "object" ? post.starUsers : {};

  const totalStars = typeof post.stars === "number" ? post.stars : 0;
  const starEntries = Object.entries(starUsers)
    .map(([uid, entry]) => {
      const info = entry && typeof entry === "object" ? entry : {};
      const resolved = getResolvedUserInfo(uid, info.name || "", info.photo || "");
      const count = Number(info.count) || 0;
      return {
        uid,
        reactionKey: "star",
        emoji: "⭐",
        count,
        name: resolved.name,
        photo: resolved.photo
      };
    })
    .filter((item) => item.count > 0);

  const activeTab = reactionModalState.tab || "all";
  const entries = [];

  if (activeTab !== "star") {
    REACTIONS.forEach((r) => {
      (reactionsMap[r.key] || []).forEach((uid) => {
        if (activeTab !== "all" && activeTab !== r.key) return;
        const info = reactionUsers[uid] || {};
        const resolved = getResolvedUserInfo(uid, info.name || "", info.photo || "");
        entries.push({
          uid,
          reactionKey: r.key,
          emoji: r.emoji,
          count: 0,
          name: resolved.name,
          photo: resolved.photo
        });
      });
    });
  }

  if (activeTab === "all" || activeTab === "star") {
    starEntries.forEach((st) => entries.push(st));
  }

  const tabsHTML = [
    `<button type="button" class="rm-tab ${activeTab === "all" ? "active" : ""}" data-rm-tab="all">All</button>`,
    ...REACTIONS.map((r) => {
      const count = (reactionsMap[r.key] || []).length;
      if (count === 0) return "";
      return `
        <button type="button" class="rm-tab ${activeTab === r.key ? "active" : ""}" data-rm-tab="${r.key}">
          <span>${r.emoji}</span>
          <span>${count}</span>
        </button>
      `;
    }),
    totalStars > 0 || starEntries.length > 0
      ? `
        <button type="button" class="rm-tab ${activeTab === "star" ? "active" : ""}" data-rm-tab="star">
          <span>⭐</span>
          <span>${totalStars || starEntries.reduce((s, x) => s + x.count, 0)}</span>
        </button>
      `
      : ""
  ].join("");

  const rowsHTML =
    entries.length === 0
      ? `<div class="empty-box" style="padding:20px;"><p>No reactions or stars in this tab yet.</p></div>`
      : entries
          .map((item) => {
            const initial = item.name.trim().charAt(0).toUpperCase() || "M";
            const avatarHTML = item.photo
              ? `<img src="${escapeHTML(item.photo)}" alt="${escapeHTML(item.name)}" />`
              : escapeHTML(initial);
            const href = `profile.html?uid=${encodeURIComponent(item.uid)}`;
            const badgeText = item.count > 0 ? `${item.emoji} ${item.count}` : item.emoji;

            return `
              <a href="${href}" class="rm-user-row">
                <div class="rm-user-left">
                  <div class="post-avatar">${avatarHTML}</div>
                  <span class="rm-user-name">${escapeHTML(item.name)}</span>
                </div>
                <span class="rm-emoji-badge">${badgeText}</span>
              </a>
            `;
          })
          .join("");

  const modalEl = document.createElement("div");
  modalEl.id = "reactionViewerModal";
  modalEl.className = "reaction-modal-backdrop";
  modalEl.innerHTML = `
    <div class="reaction-modal-card" role="dialog" aria-label="Post Reactions">
      <div class="reaction-modal-head">
        <div class="reaction-modal-tabs">${tabsHTML}</div>
        <button type="button" id="closeReactionModalBtn" class="btn-icon" aria-label="Close">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div class="reaction-modal-list">${rowsHTML}</div>
    </div>
  `;

  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl || e.target.closest("#closeReactionModalBtn")) {
      reactionModalState = null;
      renderReactionModal();
      return;
    }
    const tabBtn = e.target.closest("[data-rm-tab]");
    if (tabBtn) {
      reactionModalState.tab = tabBtn.dataset.rmTab;
      renderReactionModal();
    }
  });

  document.body.appendChild(modalEl);
}

function renderStarPopupModal() {
  const existing = document.getElementById("feedStarPopupModal");
  if (existing) existing.remove();

  if (!starPopupState) return;
  const post = allPosts.find((p) => p && p.id === starPopupState.postId);
  if (!post && starPopupState.mode !== "no-stars") {
    starPopupState = null;
    return;
  }

  const postOwnerId = String(post?.authorId || "").trim();
  const isOwnPost =
    starPopupState.mode === "own-post" ||
    Boolean(currentUser && postOwnerId && postOwnerId === currentUser.uid);

  const modalEl = document.createElement("div");
  modalEl.id = "feedStarPopupModal";
  modalEl.className = "reaction-modal-backdrop";
  modalEl.style.cssText =
    "position:fixed;inset:0;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;z-index:9999;";

  if (isOwnPost) {
    modalEl.innerHTML = `
      <div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="Cannot Send Star to Own Post" style="max-width:360px;width:100%;background:#1e2029;border:1px solid rgba(255,195,0,0.22);border-radius:18px;padding:24px 20px;color:#fff;text-align:center;">
        <div style="font-size:2.3rem;margin-bottom:10px;color:#ffc300;">⭐</div>
        <h3 style="margin:0 0 8px;font-size:1.15rem;font-weight:700;">Not Allowed!</h3>
        <p style="margin:0 0 20px;font-size:0.9rem;color:#cbd5e1;line-height:1.5;">
          You cannot send stars to your own post.
        </p>
        <div style="display:flex;justify-content:center;">
          <button type="button" id="closeFeedOwnStarAlertBtn" style="padding:10px 22px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Okay</button>
        </div>
      </div>
    `;

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl || e.target.closest("#closeFeedOwnStarAlertBtn")) {
        starPopupState = null;
        renderStarPopupModal();
      }
    });

    document.body.appendChild(modalEl);
    return;
  }

  const isNoStars = starPopupState.mode === "no-stars" || currentUserStarBalance <= 0;
  const isSending = Boolean(starPopupState.sending);

  if (isNoStars) {
    modalEl.innerHTML = `
      <div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="No Star Balance" style="max-width:360px;width:100%;background:#1e2029;border:1px solid rgba(255,255,255,0.12);border-radius:18px;padding:24px 20px;color:#fff;text-align:center;">
        <div style="font-size:2.3rem;margin-bottom:10px;color:#ffc300;">⭐</div>
        <h3 style="margin:0 0 8px;font-size:1.15rem;font-weight:700;">No Star Balance!</h3>
        <p style="margin:0 0 20px;font-size:0.9rem;color:#cbd5e1;line-height:1.5;">
          You don't have any stars to send.
        </p>
        <div style="display:flex;gap:12px;justify-content:center;">
          <button type="button" id="cancelStarAlertBtn" style="padding:10px 18px;border-radius:10px;background:#2a2d3a;color:#e2e8f0;border:none;font-weight:600;cursor:pointer;">Cancel</button>
          <button type="button" id="goToStarShopBtn" style="padding:10px 20px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Buy Stars</button>
        </div>
      </div>
    `;

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl || e.target.closest("#cancelStarAlertBtn")) {
        starPopupState = null;
        renderStarPopupModal();
        return;
      }
      if (e.target.closest("#goToStarShopBtn")) {
        window.location.href = "star.html";
      }
    });

    document.body.appendChild(modalEl);
    return;
  }

  const packButtonsHTML = STAR_PACK_OPTIONS.map((amount) => {
    const disabledAttr = isSending || currentUserStarBalance < amount ? "disabled" : "";
    const lowStyle =
      currentUserStarBalance < amount ? "opacity:0.4;cursor:not-allowed;" : "cursor:pointer;";
    return `
      <button
        type="button"
        data-star-amount="${amount}"
        ${disabledAttr}
        style="padding:14px 8px;border-radius:12px;border:1px solid rgba(255,195,0,0.35);background:rgba(255,195,0,0.08);color:#ffc300;font-weight:700;font-size:1.05rem;${lowStyle}"
      >
        ⭐ ${amount}
      </button>
    `;
  }).join("");

  modalEl.innerHTML = `
    <div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="Send Stars" style="max-width:380px;width:100%;background:#1e2029;border:1px solid rgba(255,195,0,0.22);border-radius:18px;padding:20px;color:#fff;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <h3 style="margin:0;font-size:1.1rem;font-weight:700;">Send Star</h3>
        <button type="button" id="closeStarPopupBtn" aria-label="Close" style="background:transparent;border:none;color:#cbd5e1;font-size:1.15rem;cursor:pointer;">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
        ${packButtonsHTML}
      </div>
    </div>
  `;

  modalEl.addEventListener("click", async (e) => {
    if (e.target === modalEl || e.target.closest("#closeStarPopupBtn")) {
      if (starPopupState?.sending) return;
      starPopupState = null;
      renderStarPopupModal();
      return;
    }

    const packBtn = e.target.closest("[data-star-amount]");
    if (!packBtn || !post || starPopupState?.sending) return;
    const starCount = Number(packBtn.dataset.starAmount) || 0;
    if (!STAR_PACK_OPTIONS.includes(starCount)) return;

    await executeSendStars(post, starCount);
  });

  document.body.appendChild(modalEl);
}
function getProcessedPosts() {
  const q = searchQuery.trim().toLowerCase();

  let list = (Array.isArray(allPosts) ? allPosts : []).filter((post) => {
    if (!post) return false;
    const hasMedia = Boolean(post.imageUrl || post.videoUrl);
    if (activeSort === "images" && !hasMedia) {
      return false;
    }
    if (activeSort === "following") {
      if (!currentUser || !post.authorId || !followingSet.has(post.authorId)) {
        return false;
      }
    }

    if (!q) return true;
    const resolvedAuthor = getResolvedAuthor(post);
    const title = (post.title || "").toLowerCase();
    const body = (post.prompt || "").toLowerCase();
    const model = (post.model || "").toLowerCase();
    const author = (resolvedAuthor.name || "").toLowerCase();

    return (
      title.includes(q) ||
      body.includes(q) ||
      model.includes(q) ||
      author.includes(q)
    );
  });

  if (activeSort === "latest") {
    list = [...list].sort((a, b) => getCreatedTimestampMs(b) - getCreatedTimestampMs(a));
  } else {
    const scored = list.map((post) => ({
      post,
      baseScore: computeFeedScore(post)
    }));
    scored.sort((a, b) => b.baseScore - a.baseScore);
    list = applyDiversityOrdering(scored);
  }

  return list;
}

function renderPosts() {
  if (!postsList) return;

  if (streamTitle) {
    if (activeSort === "latest") {
      streamTitle.textContent = "Latest Prompts";
    } else if (activeSort === "following") {
      streamTitle.textContent = "Following Feed";
    } else if (activeSort === "images") {
      streamTitle.textContent = "Prompts With Media";
    } else {
      streamTitle.textContent = "For You";
    }
  }

  const list = getProcessedPosts();
  if (streamCount) {
    streamCount.textContent = list.length > 0 ? `${list.length} ${list.length === 1 ? "post" : "posts"}` : "";
  }

  if (list.length === 0) {
    const emptyMsg =
      activeSort === "following" && !currentUser
        ? "Sign in to see prompts from creators you follow."
        : "Real prompts shared by Prompt Ghor members will appear here.";
    postsList.innerHTML = `
      <div class="empty-box">
        <i class="fa-regular fa-newspaper"></i>
        <h3>No posts in the feed yet</h3>
        <p>${emptyMsg}</p>
      </div>
    `;
    return;
  }

  postsList.innerHTML = list
    .map((post) => {
      const reactionsMap = getPostReactionsMap(post);
      const totalReactions = REACTIONS.reduce(
        (sum, r) => sum + (reactionsMap[r.key]?.length || 0),
        0
      );
      const userReactionKey = getUserReactionKey(reactionsMap, currentUser?.uid);
      const activeReactionObj =
        REACTIONS.find((r) => r.key === userReactionKey) || REACTIONS[0];

      const totalStars = typeof post.stars === "number" ? post.stars : 0;
      const hasSentStar = Boolean(
        currentUser &&
          post.starUsers &&
          typeof post.starUsers === "object" &&
          post.starUsers[currentUser.uid]
      );

      const savedBy = Array.isArray(post.savedBy) ? post.savedBy : [];
      const comments = Array.isArray(post.comments) ? post.comments : [];
      const viewsCount = typeof post.views === "number" ? post.views : 0;

      const isSaved = currentUser ? savedBy.includes(currentUser.uid) : false;
      const isOwnPost = Boolean(currentUser && post.authorId && currentUser.uid === post.authorId);
      const isFollowing = post.authorId ? followingSet.has(post.authorId) : false;
      const isPickerOpen = openPickerPostId === post.id;
      const isPostMenuOpen = openPostMenuId === post.id;

      const { name: authorName, photo: authorPhoto, verified: isAuthorVerified } = getResolvedAuthor(post);
      const shortAuthorName =
        authorName.trim().length > 10
          ? `${authorName.trim().slice(0, 10)}...`
          : authorName.trim();
      const initial = authorName.trim().charAt(0).toUpperCase() || "M";
      const avatarHTML = authorPhoto
        ? `<img src="${escapeHTML(authorPhoto)}" alt="${escapeHTML(authorName)}" />`
        : escapeHTML(initial);

      const verifiedTickHTML = isAuthorVerified
        ? `<span class="feed-verified-badge" title="Verified Account" aria-label="Verified Account" style="flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;"><i class="fa-solid fa-check"></i></span>`
        : "";

      const profileHref = post.authorId
        ? `profile.html?uid=${encodeURIComponent(post.authorId)}`
        : "profile.html";

      const commentHref = `comment.html?id=${encodeURIComponent(post.id)}`;

      const followBtnHTML =
        post.authorId && !isOwnPost
          ? `
            <button
              type="button"
              class="follow-btn ${isFollowing ? "following" : ""}"
              data-action="follow"
              data-author-id="${escapeHTML(post.authorId)}"
              data-author-name="${escapeHTML(authorName)}"
              style="flex-shrink:0;white-space:nowrap;position:static;"
            >
              ${isFollowing ? "Following" : "Follow"}
            </button>
          `
          : "";

      const mediaHTML = post.videoUrl
        ? `<video src="${escapeHTML(post.videoUrl)}" controls playsinline preload="metadata" class="post-video"></video>`
        : post.imageUrl
        ? `<img src="${escapeHTML(post.imageUrl)}" alt="${escapeHTML(post.title || "Prompt output")}" class="post-image zoomable-post-img" data-zoom-src="${escapeHTML(post.imageUrl)}" />`
        : "";

      const modelBadgeHTML = post.model
        ? `<span class="badge-muted">${escapeHTML(post.model)}</span>`
        : "";

      const notesHTML = post.notes
        ? `<p class="post-note">${escapeHTML(post.notes)}</p>`
        : "";

      const reactionPillsHTML = REACTIONS.filter(
        (r) => (reactionsMap[r.key]?.length || 0) > 0
      )
        .map(
          (r) => `
          <span class="reaction-pill">
            <span>${r.emoji}</span>
            <span>${reactionsMap[r.key].length}</span>
          </span>
        `
        )
        .join("");

      const starPillHTML =
        totalStars > 0
          ? `
          <span class="reaction-pill">
            <span>⭐</span>
            <span>${totalStars}</span>
          </span>
        `
          : "";

      const reactionsSummaryHTML =
        totalReactions > 0 || totalStars > 0
          ? `
          <div class="reactions-summary" data-action="view-reactions" data-id="${escapeHTML(post.id)}" title="See who reacted">
            <div class="reactions-pills">${reactionPillsHTML}${starPillHTML}</div>
            <span>${totalReactions} ${totalReactions === 1 ? "reaction" : "reactions"}${
              totalStars > 0 ? ` · ⭐ ${totalStars}` : ""
            }</span>
          </div>
        `
          : "";

      const pickerOptionsHTML = REACTIONS.map(
        (r) => `
          <button
            type="button"
            class="reaction-option ${userReactionKey === r.key ? "picked" : ""}"
            data-action="react"
            data-id="${escapeHTML(post.id)}"
            data-reaction="${escapeHTML(r.key)}"
            title="${escapeHTML(r.label)}"
            aria-label="${escapeHTML(r.label)}"
          >
            ${r.emoji}
          </button>
        `
      ).join("");

      const likeButtonInnerHTML = userReactionKey
        ? `<span style="font-size:1rem;line-height:1;">${activeReactionObj.emoji}</span><span>${
            totalReactions > 0 ? totalReactions : activeReactionObj.label
          }</span>`
        : `<i class="fa-regular fa-thumbs-up"></i><span>${totalReactions > 0 ? totalReactions : "Like"}</span>`;

      const postMenuItemsHTML = `
        ${
          isOwnPost
            ? `
            <button type="button" class="more-menu-item" data-post-menu-action="edit" data-id="${escapeHTML(post.id)}">
              <i class="fa-regular fa-pen-to-square"></i>
              <span>Edit Post</span>
            </button>
            <button type="button" class="more-menu-item danger" data-post-menu-action="delete" data-id="${escapeHTML(post.id)}">
              <i class="fa-regular fa-trash-can"></i>
              <span>Delete Post</span>
            </button>
          `
            : ""
        }
        <button type="button" class="more-menu-item danger" data-post-menu-action="report" data-id="${escapeHTML(post.id)}">
          <i class="fa-solid fa-flag"></i>
          <span>Report Post</span>
        </button>
        <button type="button" class="more-menu-item" data-post-menu-action="copy-link" data-id="${escapeHTML(post.id)}">
          <i class="fa-regular fa-copy"></i>
          <span>Copy Link</span>
        </button>
        <button type="button" class="more-menu-item" data-post-menu-action="share-to" data-id="${escapeHTML(post.id)}">
          <i class="fa-solid fa-share-nodes"></i>
          <span>Share to...</span>
        </button>
      `;

      return `
        <article class="post-card" data-post-id="${escapeHTML(post.id)}">
          <div class="post-top" style="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;flex-wrap:nowrap;">
            <div class="post-author" style="display:flex;align-items:center;gap:10px;flex:1 1 0;min-width:0;overflow:hidden;">
              <a href="${profileHref}" class="author-link" title="View ${escapeHTML(authorName)}'s profile" style="display:flex;align-items:center;gap:10px;min-width:0;max-width:100%;overflow:hidden;">
                <div class="post-avatar">${avatarHTML}</div>
                <div style="min-width:0;flex:1 1 auto;">
                  <div class="post-author-name" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;overflow:visible;"><span>${escapeHTML(shortAuthorName)}</span>${verifiedTickHTML}</div>
                  <div class="post-sub">
                    <span>${escapeHTML(formatTime(post.createdAt))}</span>
                    <span class="post-views-pill">
                      <i class="fa-regular fa-eye"></i>
                      <span>${viewsCount}</span>
                    </span>
                  </div>
                </div>
              </a>
            </div>

            <div class="post-top-right" style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              ${followBtnHTML}
              <div class="post-badges">${modelBadgeHTML}</div>
              <div class="post-menu-wrap" data-post-menu-wrap="${escapeHTML(post.id)}">
                <button
                  type="button"
                  class="post-three-dot-btn"
                  data-toggle-post-menu="${escapeHTML(post.id)}"
                  title="Post Options"
                  aria-label="Post Options"
                >
                  <i class="fa-solid fa-ellipsis-vertical"></i>
                </button>
                <div class="post-three-dot-menu ${isPostMenuOpen ? "" : "hidden"}" role="menu">
                  ${postMenuItemsHTML}
                </div>
              </div>
            </div>
          </div>

          <h3 class="post-title">${escapeHTML(post.title || "Untitled Prompt")}</h3>

          ${mediaHTML}

          <pre class="prompt-code">${escapeHTML(post.prompt || "")}</pre>

          ${notesHTML}

          ${reactionsSummaryHTML}

          <div class="post-bar">
            <div class="reaction-wrap" data-reaction-wrap="${escapeHTML(post.id)}">
              <div class="reaction-picker ${isPickerOpen ? "" : "hidden"}" role="group" aria-label="Choose a reaction">
                ${pickerOptionsHTML}
              </div>
              <button
                type="button"
                class="act-btn ${userReactionKey ? "active" : ""}"
                data-action="like-trigger"
                data-id="${escapeHTML(post.id)}"
              >
                ${likeButtonInnerHTML}
              </button>
            </div>

            <button
              type="button"
              class="act-btn ${hasSentStar ? "active" : ""}"
              data-action="send-star"
              data-id="${escapeHTML(post.id)}"
              title="Send Star"
            >
              <i class="${hasSentStar ? "fa-solid" : "fa-regular"} fa-star" style="color:var(--gold);"></i>
              <span>Send Star</span>
            </button>

            <a href="${commentHref}" class="act-btn" title="Open comments">
              <i class="fa-regular fa-comment"></i>
              <span>${comments.length > 0 ? comments.length : "Comment"}</span>
            </a>

            <button type="button" class="act-btn" data-action="copy" data-id="${escapeHTML(post.id)}">
              <i class="fa-regular fa-copy"></i>
              <span>Copy</span>
            </button>

            <button type="button" class="act-btn ${isSaved ? "active" : ""}" data-action="save" data-id="${escapeHTML(post.id)}">
              <i class="${isSaved ? "fa-solid" : "fa-regular"} fa-bookmark"></i>
              <span>${isSaved ? "Saved" : "Save"}</span>
            </button>

            <button type="button" class="act-btn" data-action="share" data-id="${escapeHTML(post.id)}">
              <i class="fa-solid fa-share-nodes"></i>
              <span>Share</span>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}
async function applyReaction(post, reactionKey) {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const reactionsMap = getPostReactionsMap(post);
  const prevReactionKey = getUserReactionKey(reactionsMap, currentUser.uid);
  const isSameReaction = prevReactionKey === reactionKey;

  playLikeSound(isSameReaction);

  const nextReactions = {};
  REACTIONS.forEach((r) => {
    nextReactions[r.key] = (reactionsMap[r.key] || []).filter((id) => id !== currentUser.uid);
  });

  const existingUsers =
    post.reactionUsers && typeof post.reactionUsers === "object" ? { ...post.reactionUsers } : {};

  if (isSameReaction) {
    delete existingUsers[currentUser.uid];
  } else {
    nextReactions[reactionKey].push(currentUser.uid);
    const meInfo = getResolvedUserInfo(
      currentUser.uid,
      currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
      currentUser.photoURL || ""
    );
    existingUsers[currentUser.uid] = {
      name: meInfo.name,
      photo: meInfo.photo
    };
  }

  const nextLikes = Array.from(new Set(Object.values(nextReactions).flat()));
  openPickerPostId = null;

  await updateDoc(doc(db, "prompts", post.id), {
    reactions: nextReactions,
    reactionUsers: existingUsers,
    likes: nextLikes
  });

  if (!isSameReaction && post.authorId && post.authorId !== currentUser.uid) {
    const chosenReaction = REACTIONS.find((r) => r.key === reactionKey) || REACTIONS[0];
    await sendFeedNotification(post.authorId, {
      type: "reaction",
      emoji: chosenReaction.emoji,
      postId: post.id,
      postTitle: post.title || "Untitled Prompt"
    });
  }
}

function openStarSendFlow(post) {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const postOwnerId = String(post?.authorId || "").trim();
  if (postOwnerId && postOwnerId === currentUser.uid) {
    starPopupState = { postId: post.id, mode: "own-post", sending: false };
    renderStarPopupModal();
    return;
  }

  if (currentUserStarBalance <= 0) {
    starPopupState = { postId: post.id, mode: "no-stars", sending: false };
    renderStarPopupModal();
    return;
  }

  starPopupState = { postId: post.id, mode: "picker", sending: false };
  renderStarPopupModal();
}

async function executeSendStars(post, starCount) {
  if (!currentUser || !post?.id) {
    window.location.href = "login.html";
    return;
  }

  const postOwnerId = String(post?.authorId || "").trim();
  if (postOwnerId && postOwnerId === currentUser.uid) {
    starPopupState = { postId: post.id, mode: "own-post", sending: false };
    renderStarPopupModal();
    return;
  }

  const amount = Math.floor(Number(starCount) || 0);
  if (amount <= 0) return;

  const senderRef = doc(db, "users", currentUser.uid);
  const postRef = doc(db, "prompts", post.id);
  const meInfo = getResolvedUserInfo(
    currentUser.uid,
    currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
    currentUser.photoURL || ""
  );

  starPopupState = { postId: post.id, mode: "picker", sending: true };
  renderStarPopupModal();

  let receiverId = "";

  try {
    await runTransaction(db, async (tx) => {
      const senderSnap = await tx.get(senderRef);
      const postSnap = await tx.get(postRef);

      if (!postSnap.exists()) {
        throw new Error("POST_NOT_FOUND");
      }

      const postData = postSnap.data() || {};
      receiverId = String(
        postData.authorId || postData.uid || postData.userId || postData.createdBy || post.authorId || ""
      ).trim();

      if (!receiverId || receiverId === currentUser.uid) {
        throw new Error("SELF_STAR_NOT_ALLOWED");
      }

      const receiverRef = doc(db, "users", receiverId);
      const receiverSnap = await tx.get(receiverRef);

      const senderData = senderSnap.exists() ? senderSnap.data() || {} : {};
      const currentBalance = Math.max(
        0,
        Math.floor(Number(senderData.starBalance ?? senderData.stars ?? 0) || 0)
      );
      if (currentBalance < amount) {
        throw new Error("INSUFFICIENT_STARS");
      }

      const currentStars = Math.max(0, Math.floor(Number(postData.stars) || 0));
      const prevStarEntry =
        postData.starUsers && typeof postData.starUsers === "object"
          ? postData.starUsers[currentUser.uid]
          : null;
      const prevCount = Math.max(0, Math.floor(Number(prevStarEntry?.count) || 0));
      const nextCount = prevCount + amount;
      const totalCentsAdded = amount * STAR_PRICE_CENTS;

      const nextSenderStarBal = Math.max(0, currentBalance - amount);
      const senderUpdatePayload = {
        starBalance: nextSenderStarBal
      };
      if (typeof senderData.stars === "number") {
        senderUpdatePayload.stars = Math.max(0, Math.floor(Number(senderData.stars)) - amount);
      }

      tx.set(senderRef, senderUpdatePayload, { merge: true });

      const receiverData = receiverSnap?.exists() ? receiverSnap.data() || {} : {};
      const currentWalletCents = Math.max(
        0,
        Math.floor(Number(receiverData.walletBalanceCents) || 0)
      );
      const currentEarnedStars = Math.max(
        0,
        Math.floor(Number(receiverData.earnedStars ?? receiverData.starsEarned ?? 0) || 0)
      );
      const currentReceiverStars = Math.max(
        0,
        Math.floor(Number(receiverData.stars ?? receiverData.starBalance ?? 0) || 0)
      );
      const nextEarned = currentEarnedStars + amount;
      const nextReceiverStars = currentReceiverStars + amount;

      const receiverUpdatePayload = {
        walletBalanceCents: currentWalletCents + totalCentsAdded,
        earnedStars: nextEarned,
        starsEarned: nextEarned,
        stars: nextReceiverStars
      };
      if (typeof receiverData.starBalance === "number") {
        receiverUpdatePayload.starBalance = nextReceiverStars;
      }

      tx.set(receiverRef, receiverUpdatePayload, { merge: true });

      tx.update(postRef, {
        stars: currentStars + amount,
        [`starUsers.${currentUser.uid}`]: {
          uid: currentUser.uid,
          name: meInfo.name,
          photo: meInfo.photo,
          count: nextCount,
          centValue: nextCount * STAR_PRICE_CENTS,
          updatedAt: Date.now()
        }
      });
    });

    playLikeSound(false);
    starPopupState = null;
    renderStarPopupModal();

    if (receiverId && receiverId !== currentUser.uid) {
      await sendFeedNotification(receiverId, {
        type: "star",
        emoji: "⭐",
        starAmount: amount,
        centValue: amount * STAR_PRICE_CENTS,
        postId: post.id,
        postTitle: post.title || "Untitled Prompt"
      });
    }
  } catch (err) {
    console.error("Failed to send stars:", err);
    if (err?.message === "SELF_STAR_NOT_ALLOWED") {
      starPopupState = { postId: post.id, mode: "own-post", sending: false };
    } else if (currentUserStarBalance <= 0) {
      starPopupState = { postId: post.id, mode: "no-stars", sending: false };
    } else {
      starPopupState = { postId: post.id, mode: "picker", sending: false };
    }
    renderStarPopupModal();
  }
}

function syncSearchInputs(value) {
  searchQuery = value;
  if (searchInput && searchInput.value !== value) searchInput.value = value;
  if (mobileSearchInput && mobileSearchInput.value !== value) mobileSearchInput.value = value;
  renderPosts();
}

searchInput?.addEventListener("input", (e) => syncSearchInputs(e.target.value));
mobileSearchInput?.addEventListener("input", (e) => syncSearchInputs(e.target.value));

sortButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    activeSort = btn.dataset.sort || "foryou";
    sortButtons.forEach((b) => b.classList.toggle("active", b === btn));
    renderPosts();
  });
});

async function handleLogoutAction() {
  try {
    await logoutUser();
  } catch (error) {
    console.error("Logout failed:", error);
  }
  window.location.href = "login.html";
}

logoutBtn?.addEventListener("click", handleLogoutAction);
drawerLogoutBtn?.addEventListener("click", handleLogoutAction);

postsList?.addEventListener("pointerdown", (e) => {
  const trigger = e.target.closest('[data-action="like-trigger"]');
  if (!trigger) return;
  const postId = trigger.dataset.id;
  longPressTriggeredPostId = null;
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    longPressTriggeredPostId = postId;
    openPickerPostId = postId;
    renderPosts();
  }, 420);
});

postsList?.addEventListener("pointerup", () => {
  clearTimeout(longPressTimer);
});

postsList?.addEventListener("pointercancel", () => {
  clearTimeout(longPressTimer);
});

document.addEventListener("click", (e) => {
  let needsRender = false;

  if (openPickerPostId && !e.target.closest("[data-reaction-wrap]")) {
    openPickerPostId = null;
    needsRender = true;
  }

  if (openPostMenuId && !e.target.closest("[data-post-menu-wrap]")) {
    openPostMenuId = null;
    needsRender = true;
  }

  if (needsRender) {
    renderPosts();
  }
});

async function handlePostMenuAction(menuAction, postId) {
  const targetPost = allPosts.find((p) => p && p.id === postId);
  openPostMenuId = null;
  renderPosts();

  if (!postId) return;
  const baseDir = window.location.origin + window.location.pathname.replace(/[^/]*$/, "");
  const postUrl = `${baseDir}comment.html?id=${encodeURIComponent(postId)}`;

  if (menuAction === "edit" && targetPost) {
    if (!currentUser || targetPost.authorId !== currentUser.uid) return;
    window.location.href = `${baseDir}create.html?edit=${encodeURIComponent(postId)}`;
    return;
  }

  if (menuAction === "delete" && targetPost) {
    if (!currentUser || targetPost.authorId !== currentUser.uid) return;
    const runDelete = async () => {
      try {
        await deleteDoc(doc(db, "prompts", postId));
      } catch (err) {
        console.error("Delete post failed:", err);
      }
    };
    if (typeof window.__openFeedDeleteModal === "function") {
      window.__openFeedDeleteModal(targetPost.title || "", runDelete);
    } else if (confirm("Delete this post permanently?")) {
      await runDelete();
    }
    return;
  }

  if (menuAction === "copy-link") {
    try {
      await navigator.clipboard.writeText(postUrl);
    } catch (_) {}
    return;
  }

  if (menuAction === "share-to") {
    const shareTitle = targetPost?.title || "Prompt Ghor Post";
    try {
      if (navigator.share) {
        await navigator.share({
          title: shareTitle,
          text: targetPost?.prompt || shareTitle,
          url: postUrl
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(postUrl);
      }
    } catch (_) {}
    return;
  }

  if (menuAction === "report") {
    const reportQuery = new URLSearchParams({
      postId,
      title: targetPost?.title || ""
    });
    window.location.href = `${baseDir}report.html?${reportQuery.toString()}`;
  }
}

postsList?.addEventListener("click", async (e) => {
  const toggleMenuBtn = e.target.closest("[data-toggle-post-menu]");
  if (toggleMenuBtn) {
    e.stopPropagation();
    const pid = toggleMenuBtn.dataset.togglePostMenu;
    openPickerPostId = null;
    openPostMenuId = openPostMenuId === pid ? null : pid;
    renderPosts();
    return;
  }

  const postMenuBtn = e.target.closest("[data-post-menu-action]");
  if (postMenuBtn) {
    e.stopPropagation();
    await handlePostMenuAction(postMenuBtn.dataset.postMenuAction, postMenuBtn.dataset.id);
    return;
  }

  const zoomImg = e.target.closest("[data-zoom-src]");
  if (zoomImg) {
    openFeedLightbox(zoomImg.dataset.zoomSrc);
    return;
  }

  const actionBtn = e.target.closest("[data-action]");
  if (!actionBtn) return;

  const action = actionBtn.dataset.action;
  const postId = actionBtn.dataset.id;
  const targetPost = allPosts.find((p) => p && p.id === postId);

  if (action === "view-reactions" && targetPost) {
    reactionModalState = { postId, tab: "all" };
    renderReactionModal();
    return;
  }

  if (action === "send-star" && targetPost) {
    openStarSendFlow(targetPost);
    return;
  }

  if (action === "like-trigger" && targetPost) {
    if (longPressTriggeredPostId === postId) {
      longPressTriggeredPostId = null;
      return;
    }

    if (openPickerPostId === postId) {
      openPickerPostId = null;
      renderPosts();
      return;
    }

    const reactionsMap = getPostReactionsMap(targetPost);
    const prevKey = getUserReactionKey(reactionsMap, currentUser?.uid);
    const chosenKey = prevKey || "like";
    await applyReaction(targetPost, chosenKey);
    return;
  }

  if (action === "react" && targetPost) {
    const reactionKey = actionBtn.dataset.reaction || "like";
    await applyReaction(targetPost, reactionKey);
    return;
  }

  if (action === "copy" && targetPost) {
    try {
      await navigator.clipboard.writeText(targetPost.prompt || "");
      const span = actionBtn.querySelector("span");
      const prev = span.textContent;
      span.textContent = "Copied";
      setTimeout(() => {
        span.textContent = prev;
      }, 1200);
    } catch (_) {}
    return;
  }

  if (action === "share" && targetPost) {
    const shareUrl = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "")}comment.html?id=${encodeURIComponent(postId)}`;
    const shareTitle = targetPost.title || "Prompt Ghor";
    try {
      if (navigator.share) {
        await navigator.share({
          title: shareTitle,
          text: targetPost.prompt || shareTitle,
          url: shareUrl
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        const span = actionBtn.querySelector("span");
        const prev = span.textContent;
        span.textContent = "Link Copied";
        setTimeout(() => {
          span.textContent = prev;
        }, 1400);
      }
    } catch (_) {}
    return;
  }

  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  if (action === "follow") {
    const authorId = actionBtn.dataset.authorId;
    const authorName = actionBtn.dataset.authorName || "Creator";
    if (!authorId || authorId === currentUser.uid) return;

    const followingRef = doc(db, "users", currentUser.uid, "following", authorId);
    const followerRef = doc(db, "users", authorId, "followers", currentUser.uid);
    const meInfo = getResolvedUserInfo(
      currentUser.uid,
      currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
      currentUser.photoURL || ""
    );

    if (followingSet.has(authorId)) {
      await Promise.allSettled([deleteDoc(followingRef), deleteDoc(followerRef)]);
    } else {
      await Promise.allSettled([
        setDoc(followingRef, {
          uid: authorId,
          name: authorName,
          followedAt: Date.now()
        }),
        setDoc(followerRef, {
          uid: currentUser.uid,
          name: meInfo.name,
          followedAt: Date.now()
        }),
        sendFeedNotification(authorId, {
          type: "follow"
        })
      ]);
    }
    return;
  }

  if (!targetPost) return;
  const postRef = doc(db, "prompts", postId);

  if (action === "save") {
    const savedBy = Array.isArray(targetPost.savedBy) ? targetPost.savedBy : [];
    const alreadySaved = savedBy.includes(currentUser.uid);
    await updateDoc(postRef, {
      savedBy: alreadySaved ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid)
    });
  }
});

const promptsQuery = query(collection(db, "prompts"), orderBy("createdAt", "desc"));
onSnapshot(
  promptsQuery,
  (snapshot) => {
    allPosts = snapshot.docs.map((d) => ({
      id: d.id,
      ...d.data()
    }));
    syncCreatorProfiles(allPosts);
    recordUniquePostViews(allPosts);
    renderPosts();
    if (reactionModalState) {
      renderReactionModal();
    }
    if (starPopupState) {
      renderStarPopupModal();
    }
  },
  (error) => {
    console.error("Error loading prompts:", error);
  }
);

watchAuth(updateAuthUI);
import "./notif-badge.js";
import "./notif-alert.js";
