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
  setDoc,
  deleteDoc,
  addDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const searchInput = document.getElementById("suggestSearchInput");
const mobileSearchInput = document.getElementById("mobileSuggestSearchInput");

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerUserName = document.getElementById("headerUserName");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const tabButtons = document.querySelectorAll("[data-suggest-tab]");
const shuffleBtn = document.getElementById("shuffleSuggestionsBtn");
const suggestedUsersSection = document.getElementById("suggestedUsersSection");
const suggestedPostsSection = document.getElementById("suggestedPostsSection");
const suggestedUsersList = document.getElementById("suggestedUsersList");
const suggestedPostsList = document.getElementById("suggestedPostsList");
const suggestCount = document.getElementById("suggestCount");

const feedLightbox = document.getElementById("feedImageLightbox");
const feedLightboxFullImg = document.getElementById("feedLightboxFullImg");
const closeFeedLightboxBtn = document.getElementById("closeFeedLightboxBtn");
const STAR_PRICE_CENTS = 1;
const STAR_PACK_OPTIONS = [1, 5, 10, 50, 100, 200];
const MAX_SUGGESTED_USERS = 10;
const MAX_SUGGESTED_POSTS = 20;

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
let allUsers = [];
let searchQuery = "";
let activeTab = "all";
let shuffleSeed = 0;

let openPickerPostId = null;
let reactionModalState = null;
let starPopupState = null;
let longPressTimer = null;
let longPressTriggeredPostId = null;
let audioCtx = null;

const creatorProfilesMap = new Map();
const creatorProfileUnsubs = new Map();
let unsubCurrentUserDoc = null;
let isHandlingBlockedAccount = false;

function openFeedLightbox(url) {
  if (!url) return;
  if (typeof window.__openSuggestLightbox === "function") {
    window.__openSuggestLightbox(url);
    return;
  }
  if (!feedLightbox || !feedLightboxFullImg) return;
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

function hasGoldVerifiedTick(userData = {}) {
  const d = userData && typeof userData === "object" ? userData : {};
  const rawType = String(
    d.badgeColor ||
      d.tickColor ||
      d.verifiedColor ||
      d.verificationColor ||
      d.badgeType ||
      d.verificationType ||
      d.verifiedType ||
      ""
  )
    .trim()
    .toLowerCase();

  const verifStatus = String(d.verificationStatus || d.verifiedStatus || "")
    .trim()
    .toLowerCase();

  return (
    d.verified === true ||
    d.isVerified === true ||
    d.badgeVerified === true ||
    d.hasVerifiedBadge === true ||
    d.verifiedBadge === true ||
    d.goldVerified === true ||
    d.isGoldVerified === true ||
    verifStatus === "approved" ||
    verifStatus === "verified" ||
    verifStatus === "active" ||
    rawType === "gold" ||
    rawType === "yellow" ||
    rawType === "amber"
  );
}

function renderSuggestGoldTickHTML(isVerified) {
  if (!isVerified) return "";
  return `<span class="suggest-verified-badge gold" title="Verified Account" aria-label="Verified Account"><i class="fa-solid fa-check"></i></span>`;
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

  const safeTitle = statusLabel === "Banned" ? "Account Banned" : "Account Suspended";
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
          verified: hasGoldVerifiedTick(data)
        });
      } else {
        creatorProfilesMap.delete(uid);
      }
      renderAllSuggestions();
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
    (isMe
      ? currentUserProfile?.name || currentUser.displayName || currentUser.email?.split("@")[0]
      : "") ||
    fallbackName ||
    "Member";

  const photo =
    live?.photo ||
    (isMe ? currentUserProfile?.photo || currentUser.photoURL : "") ||
    fallbackPhoto ||
    "";

  const verified = Boolean(
    live?.verified || (isMe && currentUserProfile?.verified)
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
    normalized[r.key] = Array.isArray(raw[r.key]) ? [...raw[r.key]] : [];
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
    renderAllSuggestions();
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

      const rawStarBal = data ? Number(data.starBalance ?? data.stars ?? 0) : 0;
      currentUserStarBalance =
        Number.isFinite(rawStarBal) && rawStarBal > 0 ? Math.floor(rawStarBal) : 0;

      currentUserProfile = data
        ? {
            name: data.name || data.displayName || "",
            photo: data.photo || data.photoURL || "",
            verified: hasGoldVerifiedTick(data)
          }
        : null;
      applyHeaderUserDisplay(user, data);
      renderAllSuggestions();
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

  renderAllSuggestions();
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
        photo: resolved.photo,
        verified: resolved.verified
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
          photo: resolved.photo,
          verified: resolved.verified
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
            const tickHTML = renderSuggestGoldTickHTML(item.verified);

            return `
              <a href="${href}" class="rm-user-row">
                <div class="rm-user-left">
                  <div class="post-avatar">${avatarHTML}</div>
                  <span class="rm-user-name" style="display:inline-flex;align-items:center;gap:5px;"><span>${escapeHTML(item.name)}</span>${tickHTML}</span>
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
    <div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="Send Stars" style="max-width:380px;width:100%;background:#1e2029;border:1px solid rgba(255,255,255,0.12);border-radius:18px;padding:20px;color:#fff;">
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
function getCreatedTimestampMs(post) {
  if (!post?.createdAt) return Date.now();
  const d =
    typeof post.createdAt.toDate === "function"
      ? post.createdAt.toDate()
      : new Date(post.createdAt);
  return Number.isNaN(d.getTime()) ? Date.now() : d.getTime();
}

function buildUserInterestSignals() {
  const preferredModels = new Map();
  const preferredAuthors = new Map();
  const preferredKeywords = new Map();

  if (!currentUser) {
    return { preferredModels, preferredAuthors, preferredKeywords };
  }

  const uid = currentUser.uid;
  allPosts.forEach((post) => {
    if (!post) return;
    const reactionsMap = getPostReactionsMap(post);
    const hasReacted = REACTIONS.some((r) => (reactionsMap[r.key] || []).includes(uid));
    const hasStarred = Boolean(
      post.starUsers && typeof post.starUsers === "object" && post.starUsers[uid]
    );
    const hasSaved = Array.isArray(post.savedBy) && post.savedBy.includes(uid);
    const hasCommented =
      Array.isArray(post.comments) && post.comments.some((c) => c && c.authorId === uid);

    let weight = 0;
    if (hasStarred) weight += 5;
    if (hasSaved) weight += 4;
    if (hasCommented) weight += 3;
    if (hasReacted) weight += 2;

    if (weight <= 0) return;

    const modelKey = String(post.model || "").trim().toLowerCase();
    if (modelKey) {
      preferredModels.set(modelKey, (preferredModels.get(modelKey) || 0) + weight);
    }

    const authorKey = String(post.authorId || "").trim();
    if (authorKey) {
      preferredAuthors.set(authorKey, (preferredAuthors.get(authorKey) || 0) + weight);
    }

    const textTokens = `${post.title || ""} ${post.model || ""}`
      .toLowerCase()
      .split(/[^a-z0-9\u0980-\u09ff]+/)
      .filter((t) => t.length >= 3);
    textTokens.forEach((tok) => {
      preferredKeywords.set(tok, (preferredKeywords.get(tok) || 0) + weight * 0.4);
    });
  });

  followingSet.forEach((followedId) => {
    preferredAuthors.set(followedId, (preferredAuthors.get(followedId) || 0) + 4);
  });

  return { preferredModels, preferredAuthors, preferredKeywords };
}

function computeSuggestionScore(post, index = 0, signals = null) {
  const ageHours = Math.max(0, (Date.now() - getCreatedTimestampMs(post)) / (1000 * 60 * 60));
  const reactionsMap = getPostReactionsMap(post);
  const reactionTotal = REACTIONS.reduce(
    (sum, r) => sum + (reactionsMap[r.key]?.length || 0),
    0
  );
  const stars = Math.max(0, Number(post?.stars) || 0);
  const comments = Array.isArray(post?.comments) ? post.comments.length : 0;
  const views = Math.max(0, Number(post?.views) || 0);

  const notFollowingBoost =
    currentUser && post.authorId && !followingSet.has(post.authorId) ? 14 : 0;
  const mediaBoost = post.videoUrl ? 10 : post.imageUrl ? 7 : 0;
  const promptQualityBoost = String(post?.prompt || "").trim().length >= 35 ? 4 : 0;
  const freshnessBoost = 44 / Math.pow(ageHours + 1.8, 0.85);
  const engagementVelocity =
    (reactionTotal * 4.5 + stars * 7 + comments * 5.5 + Math.min(views, 1500) * 0.12) /
    Math.pow(ageHours / 12 + 1, 0.35);

  let affinityBoost = 0;
  if (signals) {
    const modelKey = String(post?.model || "").trim().toLowerCase();
    if (modelKey && signals.preferredModels.has(modelKey)) {
      affinityBoost += Math.min(18, signals.preferredModels.get(modelKey) * 2.2);
    }
    const authorKey = String(post?.authorId || "").trim();
    if (authorKey && signals.preferredAuthors.has(authorKey)) {
      affinityBoost += Math.min(16, signals.preferredAuthors.get(authorKey) * 1.8);
    }
    const tokens = `${post?.title || ""} ${post?.model || ""}`
      .toLowerCase()
      .split(/[^a-z0-9\u0980-\u09ff]+/)
      .filter((t) => t.length >= 3);
    let kwScore = 0;
    tokens.forEach((tok) => {
      if (signals.preferredKeywords.has(tok)) {
        kwScore += signals.preferredKeywords.get(tok);
      }
    });
    affinityBoost += Math.min(12, kwScore * 0.5);
  }

  const hashBase =
    (shuffleSeed * 29.3 + index * 7.1 + (getCreatedTimestampMs(post) % 100000) * 0.013) % 100;
  const jitter =
    shuffleSeed > 0
      ? Math.sin(hashBase) * 24
      : Math.sin(index * 1.7 + (getCreatedTimestampMs(post) % 1000) * 0.01) * 2.5;

  return (
    notFollowingBoost +
    mediaBoost +
    promptQualityBoost +
    freshnessBoost +
    engagementVelocity +
    affinityBoost +
    jitter
  );
}

function diversifyRankedPosts(scoredList) {
  const remaining = [...scoredList];
  const diversified = [];
  const authorCounts = new Map();

  while (remaining.length > 0 && diversified.length < MAX_SUGGESTED_POSTS * 2) {
    let bestIdx = 0;
    let bestAdjusted = -Infinity;

    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i];
      const aid = String(candidate.post?.authorId || candidate.post?.id || i);
      const countForAuthor = authorCounts.get(aid) || 0;
      const repeatPenalty = countForAuthor * 11;
      const adjusted = candidate.score - repeatPenalty;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIdx = i;
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    const aid = String(picked.post?.authorId || picked.post?.id || diversified.length);
    authorCounts.set(aid, (authorCounts.get(aid) || 0) + 1);
    diversified.push(picked.post);
  }

  return diversified;
}

function getSuggestedUsersList() {
  const q = searchQuery.trim().toLowerCase();

  const candidates = (Array.isArray(allUsers) ? allUsers : []).filter((u) => {
    if (!u || !u.id) return false;
    if (currentUser && u.id === currentUser.uid) return false;
    if (followingSet.has(u.id)) return false;

    const mod = getAccountModerationState(u);
    if (mod.isBlocked) return false;

    const name = String(u.name || u.displayName || "").toLowerCase();
    const email = String(u.email || "").toLowerCase();
    const bio = String(u.bio || u.role || "").toLowerCase();

    if (!q) return true;
    return (
      name.includes(q) ||
      email.includes(q) ||
      bio.includes(q) ||
      u.id.toLowerCase().includes(q)
    );
  });

  const postCountByAuthor = new Map();
  const engagementByAuthor = new Map();
  const latestPostTimeByAuthor = new Map();

  allPosts.forEach((p) => {
    if (!p?.authorId) return;
    const aid = p.authorId;
    postCountByAuthor.set(aid, (postCountByAuthor.get(aid) || 0) + 1);

    const rxMap = getPostReactionsMap(p);
    const rxTotal = REACTIONS.reduce((s, r) => s + (rxMap[r.key]?.length || 0), 0);
    const stTotal = Math.max(0, Number(p.stars) || 0);
    const cmTotal = Array.isArray(p.comments) ? p.comments.length : 0;
    const eng = rxTotal * 2 + stTotal * 4 + cmTotal * 3;
    engagementByAuthor.set(aid, (engagementByAuthor.get(aid) || 0) + eng);

    const ts = getCreatedTimestampMs(p);
    if (ts > (latestPostTimeByAuthor.get(aid) || 0)) {
      latestPostTimeByAuthor.set(aid, ts);
    }
  });

  const sorted = candidates.sort((a, b) => {
    const aPosts = postCountByAuthor.get(a.id) || 0;
    const bPosts = postCountByAuthor.get(b.id) || 0;
    const aEng = engagementByAuthor.get(a.id) || 0;
    const bEng = engagementByAuthor.get(b.id) || 0;
    const aRecent = latestPostTimeByAuthor.get(a.id) || 0;
    const bRecent = latestPostTimeByAuthor.get(b.id) || 0;
    const aHasAvatar = Boolean(a.photo || a.photoURL) ? 1 : 0;
    const bHasAvatar = Boolean(b.photo || b.photoURL) ? 1 : 0;

    const aStrength = aPosts * 6 + aEng + aHasAvatar * 4 + (aRecent > Date.now() - 7 * 86400000 ? 5 : 0);
    const bStrength = bPosts * 6 + bEng + bHasAvatar * 4 + (bRecent > Date.now() - 7 * 86400000 ? 5 : 0);

    if (shuffleSeed > 0) {
      const aRand = Math.sin(shuffleSeed * 17.3 + aStrength * 0.7 + a.id.charCodeAt(0));
      const bRand = Math.sin(shuffleSeed * 17.3 + bStrength * 0.7 + b.id.charCodeAt(0));
      return bStrength + bRand * 14 - (aStrength + aRand * 14);
    }

    if (bStrength !== aStrength) return bStrength - aStrength;
    if (bPosts !== aPosts) return bPosts - aPosts;
    return bHasAvatar - aHasAvatar;
  });

  return sorted.slice(0, MAX_SUGGESTED_USERS).map((u) => ({
    ...u,
    postsCount: postCountByAuthor.get(u.id) || 0
  }));
}

function getSuggestedPostsList() {
  const q = searchQuery.trim().toLowerCase();
  const signals = buildUserInterestSignals();

  const filtered = (Array.isArray(allPosts) ? allPosts : []).filter((post) => {
    if (!post) return false;
    if (currentUser && post.authorId && post.authorId === currentUser.uid) return false;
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

  const scored = filtered.map((post, idx) => ({
    post,
    score: computeSuggestionScore(post, idx, signals)
  }));

  const diversified = diversifyRankedPosts(scored);
  return q ? diversified : diversified.slice(0, MAX_SUGGESTED_POSTS);
}
function renderSuggestedUsers() {
  if (!suggestedUsersList || !suggestedUsersSection) return;

  suggestedUsersSection.classList.toggle("hidden", activeTab === "posts");
  if (activeTab === "posts") return;

  const list = getSuggestedUsersList();
  if (list.length === 0) {
    suggestedUsersList.innerHTML = `
      <div class="empty-box" style="grid-column:1 / -1;">
        <i class="fa-regular fa-user"></i>
        <h3>No creator suggestions right now</h3>
        <p>Try another search or check back soon for new Prompt Ghor creators.</p>
      </div>
    `;
    return;
  }

  suggestedUsersList.innerHTML = list
    .map((u) => {
      const resolved = getResolvedUserInfo(
        u.id,
        u.name || u.displayName || "",
        u.photo || u.photoURL || ""
      );
      const name = resolved.name || "Member";
      const photo = resolved.photo || "";
      const tickHTML = renderSuggestGoldTickHTML(resolved.verified || hasGoldVerifiedTick(u));
      const initial = name.trim().charAt(0).toUpperCase() || "M";
      const isFollowing = followingSet.has(u.id);
      const profileHref = `profile.html?uid=${encodeURIComponent(u.id)}`;

      const avatarHTML = photo
        ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(name)}" />`
        : escapeHTML(initial);

      return `
        <article class="suggest-user-card" data-uid="${escapeHTML(u.id)}">
          <div class="suggest-user-top">
            <a href="${profileHref}" class="suggest-user-avatar" title="View ${escapeHTML(name)}'s profile">
              ${avatarHTML}
            </a>
            <div style="min-width:0;flex:1;">
              <a href="${profileHref}" class="suggest-user-name"><span>${escapeHTML(name)}</span>${tickHTML}</a>
              <div class="suggest-user-meta">${u.postsCount} ${u.postsCount === 1 ? "prompt" : "prompts"}</div>
            </div>
          </div>
          <div class="suggest-user-actions">
            <button
              type="button"
              class="suggest-follow-btn ${isFollowing ? "following" : ""}"
              data-action="follow"
              data-author-id="${escapeHTML(u.id)}"
              data-author-name="${escapeHTML(name)}"
            >
              ${isFollowing ? "Following" : "Follow"}
            </button>
            <a href="${profileHref}" class="suggest-mini-btn">
              <span>Profile</span>
            </a>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderSuggestedPosts() {
  if (!suggestedPostsList || !suggestedPostsSection) return;

  suggestedPostsSection.classList.toggle("hidden", activeTab === "users");
  if (activeTab === "users") return;

  const list = getSuggestedPostsList();
  if (suggestCount) {
    suggestCount.textContent =
      list.length > 0 ? `${list.length} ${list.length === 1 ? "suggestion" : "suggestions"}` : "";
  }

  if (list.length === 0) {
    suggestedPostsList.innerHTML = `
      <div class="empty-box">
        <i class="fa-regular fa-newspaper"></i>
        <h3>No suggested posts found</h3>
        <p>Try clearing search or shuffling suggestions.</p>
      </div>
    `;
    return;
  }

  suggestedPostsList.innerHTML = list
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
      const isSaved = currentUser ? savedBy.includes(currentUser.uid) : false;
      const isOwnPost = currentUser && post.authorId && currentUser.uid === post.authorId;
      const isFollowing = post.authorId ? followingSet.has(post.authorId) : false;
      const isPickerOpen = openPickerPostId === post.id;

      const { name: authorName, photo: authorPhoto, verified: authorVerified } = getResolvedAuthor(post);
      const authorTickHTML = renderSuggestGoldTickHTML(authorVerified);
      const initial = authorName.trim().charAt(0).toUpperCase() || "M";
      const avatarHTML = authorPhoto
        ? `<img src="${escapeHTML(authorPhoto)}" alt="${escapeHTML(authorName)}" />`
        : escapeHTML(initial);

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
            >
              ${isFollowing ? "Following" : "Follow"}
            </button>
          `
          : "";

      const mediaHTML = post.videoUrl
        ? `<video src="${escapeHTML(post.videoUrl)}" controls playsinline preload="metadata" class="post-video"></video>`
        : post.imageUrl
        ? `<img src="${escapeHTML(post.imageUrl)}" alt="${escapeHTML(post.title || "Prompt output")}" class="post-image zoomable-post-img" data-zoom-src="${escapeHTML(post.imageUrl)}" style="width:100%;max-height:none;height:auto;object-fit:contain;cursor:zoom-in;" />`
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

      return `
        <article class="post-card" data-post-id="${escapeHTML(post.id)}">
          <div class="post-top">
            <div class="post-author">
              <a href="${profileHref}" class="author-link" title="View ${escapeHTML(authorName)}'s profile">
                <div class="post-avatar">${avatarHTML}</div>
                <div>
                  <div class="post-author-name" style="display:inline-flex;align-items:center;gap:5px;"><span>${escapeHTML(authorName)}</span>${authorTickHTML}</div>
                  <div class="post-sub">
                    <span>${escapeHTML(formatTime(post.createdAt))}</span>
                  </div>
                </div>
              </a>
            </div>

            <div class="post-right-meta">
              ${followBtnHTML}
              <div class="post-badges">${modelBadgeHTML}</div>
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

function renderAllSuggestions() {
  renderSuggestedUsers();
  renderSuggestedPosts();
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
    post.reactionUsers && typeof post.reactionUsers === "object"
      ? { ...post.reactionUsers }
      : {};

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
        postData.authorId ||
          postData.uid ||
          postData.userId ||
          postData.createdBy ||
          post.authorId ||
          ""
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

async function toggleFollowUser(authorId, authorName = "Creator") {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }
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
}
function syncSearchInputs(value) {
  searchQuery = value;
  if (searchInput && searchInput.value !== value) searchInput.value = value;
  if (mobileSearchInput && mobileSearchInput.value !== value) mobileSearchInput.value = value;
  renderAllSuggestions();
}

searchInput?.addEventListener("input", (e) => syncSearchInputs(e.target.value));
mobileSearchInput?.addEventListener("input", (e) => syncSearchInputs(e.target.value));

tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    activeTab = btn.dataset.suggestTab || "all";
    tabButtons.forEach((b) => b.classList.toggle("active", b === btn));
    renderAllSuggestions();
  });
});

shuffleBtn?.addEventListener("click", () => {
  shuffleSeed += 1;
  renderAllSuggestions();
});

suggestedUsersList?.addEventListener("click", async (e) => {
  const followBtn = e.target.closest('[data-action="follow"]');
  if (!followBtn) return;
  await toggleFollowUser(followBtn.dataset.authorId, followBtn.dataset.authorName);
});

suggestedPostsList?.addEventListener("pointerdown", (e) => {
  const trigger = e.target.closest('[data-action="like-trigger"]');
  if (!trigger) return;
  const postId = trigger.dataset.id;
  longPressTriggeredPostId = null;
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    longPressTriggeredPostId = postId;
    openPickerPostId = postId;
    renderSuggestedPosts();
  }, 420);
});

suggestedPostsList?.addEventListener("pointerup", () => {
  clearTimeout(longPressTimer);
});

suggestedPostsList?.addEventListener("pointercancel", () => {
  clearTimeout(longPressTimer);
});

document.addEventListener("click", (e) => {
  if (!openPickerPostId) return;
  if (!e.target.closest("[data-reaction-wrap]")) {
    openPickerPostId = null;
    renderSuggestedPosts();
  }
});

suggestedPostsList?.addEventListener("click", async (e) => {
  const zoomImg = e.target.closest("[data-zoom-src]");
  if (zoomImg) {
    openFeedLightbox(zoomImg.dataset.zoomSrc);
    return;
  }

  const actionBtn = e.target.closest("[data-action]");
  if (!actionBtn) return;

  const action = actionBtn.dataset.action;
  if (action === "follow") {
    await toggleFollowUser(actionBtn.dataset.authorId, actionBtn.dataset.authorName);
    return;
  }

  const postId = actionBtn.dataset.id;
  const targetPost = allPosts.find((p) => p && p.id === postId);
  if (!targetPost) return;

  if (action === "view-reactions") {
    reactionModalState = { postId, tab: "all" };
    renderReactionModal();
    return;
  }

  if (action === "send-star") {
    openStarSendFlow(targetPost);
    return;
  }

  if (action === "like-trigger") {
    if (longPressTriggeredPostId === postId) {
      longPressTriggeredPostId = null;
      return;
    }
    if (openPickerPostId === postId) {
      openPickerPostId = null;
      renderSuggestedPosts();
      return;
    }
    const reactionsMap = getPostReactionsMap(targetPost);
    const prevKey = getUserReactionKey(reactionsMap, currentUser?.uid);
    const chosenKey = prevKey || "like";
    await applyReaction(targetPost, chosenKey);
    return;
  }

  if (action === "react") {
    const reactionKey = actionBtn.dataset.reaction || "like";
    await applyReaction(targetPost, reactionKey);
    return;
  }

  if (action === "copy") {
    try {
      await navigator.clipboard.writeText(targetPost.prompt || "");
      const span = actionBtn.querySelector("span");
      if (span) {
        const prev = span.textContent;
        span.textContent = "Copied";
        setTimeout(() => {
          span.textContent = prev;
        }, 1200);
      }
    } catch (_) {}
    return;
  }

  if (action === "share") {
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
        if (span) {
          const prev = span.textContent;
          span.textContent = "Link Copied";
          setTimeout(() => {
            span.textContent = prev;
          }, 1400);
        }
      }
    } catch (_) {}
    return;
  }

  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const postRef = doc(db, "prompts", postId);
  if (action === "save") {
    const savedBy = Array.isArray(targetPost.savedBy) ? targetPost.savedBy : [];
    const alreadySaved = savedBy.includes(currentUser.uid);
    await updateDoc(postRef, {
      savedBy: alreadySaved ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid)
    });
  }
});

drawerLogoutBtn?.addEventListener("click", async () => {
  try {
    await logoutUser();
  } catch (err) {
    console.error("Logout failed:", err);
  }
  window.location.href = "login.html";
});

onSnapshot(
  collection(db, "users"),
  (snap) => {
    allUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    allUsers.forEach((u) => {
      creatorProfilesMap.set(u.id, {
        name: u.name || u.displayName || "",
        photo: u.photo || u.photoURL || "",
        verified: hasGoldVerifiedTick(u)
      });
    });
    renderAllSuggestions();
  },
  (err) => {
    console.error("Error loading users for suggestions:", err);
  }
);

const promptsQuery = query(collection(db, "prompts"), orderBy("createdAt", "desc"));
onSnapshot(
  promptsQuery,
  (snapshot) => {
    allPosts = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    syncCreatorProfiles(allPosts);
    renderAllSuggestions();
    if (reactionModalState) {
      renderReactionModal();
    }
    if (starPopupState) {
      renderStarPopupModal();
    }
  },
  (error) => {
    console.error("Error loading suggested prompts:", error);
  }
);

watchAuth(updateAuthUI);
import "./notif-badge.js";
import "./notif-alert.js";
