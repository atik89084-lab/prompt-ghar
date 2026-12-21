import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  onSnapshot,
  query,
  orderBy,
  doc,
  updateDoc,
  deleteDoc,
  setDoc,
  arrayRemove,
  addDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const savedSearchInput = document.getElementById("savedSearchInput");
const mobileSavedSearchInput = document.getElementById("mobileSavedSearchInput");
const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");
const savedCount = document.getElementById("savedCount");
const savedPostsList = document.getElementById("savedPostsList");

const savedLightbox = document.getElementById("savedImageLightbox");
const savedLightboxFullImg = document.getElementById("savedLightboxFullImg");
const closeSavedLightboxBtn = document.getElementById("closeSavedLightboxBtn");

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
let unsubCurrentUserDoc = null;
let openPickerPostId = null;
let openMenuPostId = null;
let reactionModalState = { postId: null, tab: "all" };
let starPopupState = null; // { postId, mode: "picker" | "no-stars" | "own-post", sending }
let longPressTimer = null;
let longPressTriggered = false;
let audioCtx = null;

const userProfilesMap = new Map();
const userProfileUnsubs = new Map();
function openSavedLightbox(url) {
  if (!url || !savedLightbox || !savedLightboxFullImg) return;
  savedLightboxFullImg.src = url;
  savedLightbox.classList.remove("hidden");
}

function closeSavedLightbox() {
  if (!savedLightbox || !savedLightboxFullImg) return;
  savedLightbox.classList.add("hidden");
  savedLightboxFullImg.src = "";
}

closeSavedLightboxBtn?.addEventListener("click", closeSavedLightbox);
savedLightbox?.addEventListener("click", (e) => {
  if (e.target === savedLightbox || !e.target.closest(".saved-lightbox-box img")) {
    closeSavedLightbox();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!savedLightbox?.classList.contains("hidden")) {
      closeSavedLightbox();
    } else if (starPopupState && !starPopupState.sending) {
      starPopupState = null;
      renderStarPopupModal();
    } else if (reactionModalState.postId) {
      reactionModalState = { postId: null, tab: "all" };
      renderReactionModal();
    } else if (openMenuPostId !== null) {
      openMenuPostId = null;
      renderSavedPosts();
    }
  }
});

function getUserTickType(userData = {}) {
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

  const isVerified =
    d.verified === true ||
    d.isVerified === true ||
    d.badgeVerified === true ||
    d.hasVerifiedBadge === true ||
    d.verifiedBadge === true ||
    d.goldVerified === true ||
    d.isGoldVerified === true ||
    d.blueVerified === true ||
    d.isBlueVerified === true ||
    verifStatus === "approved" ||
    verifStatus === "verified" ||
    verifStatus === "active" ||
    rawType === "gold" ||
    rawType === "yellow" ||
    rawType === "amber" ||
    rawType === "blue";

  if (!isVerified) return null;

  if (
    rawType === "blue" ||
    d.blueVerified === true ||
    d.isBlueVerified === true
  ) {
    return "blue";
  }

  return "gold";
}

function renderSavedVerifiedTickHTML(tickType) {
  if (tickType !== "gold" && tickType !== "blue") return "";
  const label = tickType === "blue" ? "Blue Verified Account" : "Gold Verified Account";
  return `<span class="saved-verified-badge ${tickType}" title="${label}" aria-label="${label}" style="flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;"><i class="fa-solid fa-check"></i></span>`;
}
function collectRelevantUserIds(posts) {
  const uids = new Set();
  (posts || []).forEach((post) => {
    if (typeof post?.authorId === "string" && post.authorId.trim()) {
      uids.add(post.authorId.trim());
    }
    const rx = post?.reactions && typeof post.reactions === "object" ? post.reactions : {};
    Object.values(rx).forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((uid) => {
          if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
        });
      }
    });
    if (Array.isArray(post?.likes)) {
      post.likes.forEach((uid) => {
        if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
      });
    }
    const rxUsers =
      post?.reactionUsers && typeof post.reactionUsers === "object" ? post.reactionUsers : {};
    Object.keys(rxUsers).forEach((uid) => {
      if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
    });
    const sUsers =
      post?.starUsers && typeof post.starUsers === "object" ? post.starUsers : {};
    Object.keys(sUsers).forEach((uid) => {
      if (typeof uid === "string" && uid.trim()) uids.add(uid.trim());
    });
  });
  return uids;
}

function syncUserProfiles(posts) {
  const neededUids = collectRelevantUserIds(posts);

  for (const [uid, unsub] of userProfileUnsubs.entries()) {
    if (!neededUids.has(uid)) {
      if (typeof unsub === "function") unsub();
      userProfileUnsubs.delete(uid);
      userProfilesMap.delete(uid);
    }
  }

  neededUids.forEach((uid) => {
    if (userProfileUnsubs.has(uid)) return;
    const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        userProfilesMap.set(uid, {
          name: data.name || data.displayName || "",
          photo: data.photo || data.photoURL || "",
          tickType: getUserTickType(data)
        });
      } else {
        userProfilesMap.delete(uid);
      }
      renderSavedPosts();
      if (reactionModalState.postId) renderReactionModal();
    });
    userProfileUnsubs.set(uid, unsub);
  });
}

function getResolvedUser(uid, fallbackName = "", fallbackPhoto = "") {
  const live = uid ? userProfilesMap.get(uid) : null;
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

  const tickType =
    live?.tickType ||
    (isMe ? currentUserProfile?.tickType || null : null);

  return { name, photo, tickType };
}

function getResolvedAuthor(post) {
  return getResolvedUser(
    post?.authorId || "",
    post?.authorName || "Member",
    post?.authorPhoto || post?.authorAvatar || ""
  );
}

async function createUserNotification(targetUserId, payload = {}) {
  if (!currentUser || !targetUserId || currentUser.uid === targetUserId) return;
  const meResolved = getResolvedUser(
    currentUser.uid,
    currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
    currentUser.photoURL || ""
  );

  await addDoc(collection(db, "users", targetUserId, "notifications"), {
    actorId: currentUser.uid,
    actorName: meResolved.name,
    actorPhoto: meResolved.photo,
    read: false,
    createdAt: serverTimestamp(),
    ...payload
  }).catch((err) => {
    console.error("Failed to create notification:", err);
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

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
    const exists = Object.values(normalized).some((arr) => arr.includes(uid));
    if (!exists) normalized.like.push(uid);
  });

  return normalized;
}

function getUserReactionKey(reactionsMap, uid) {
  if (!uid) return null;
  for (const r of REACTIONS) {
    if ((reactionsMap[r.key] || []).includes(uid)) return r.key;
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
    renderSavedPosts();
  });
}
function renderReactionModal() {
  const existing = document.getElementById("savedReactionModal");
  if (existing) existing.remove();

  if (!reactionModalState.postId) return;
  const post = allPosts.find((p) => p.id === reactionModalState.postId);
  if (!post) {
    reactionModalState = { postId: null, tab: "all" };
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
      const resolved = getResolvedUser(uid, info.name || "", info.photo || "");
      const count = Number(info.count) || 0;
      return {
        uid,
        emoji: "⭐",
        count,
        name: resolved.name,
        photo: resolved.photo,
        tickType: resolved.tickType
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
        const resolved = getResolvedUser(uid, info.name || "", info.photo || "");
        entries.push({
          uid,
          emoji: r.emoji,
          count: 0,
          name: resolved.name,
          photo: resolved.photo,
          tickType: resolved.tickType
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
      ? `<div class="empty-box" style="padding:20px;"><p>No reactions or stars yet.</p></div>`
      : entries
          .map((item) => {
            const initial = item.name.trim().charAt(0).toUpperCase() || "M";
            const avatarHTML = item.photo
              ? `<img src="${escapeHTML(item.photo)}" alt="${escapeHTML(item.name)}" />`
              : escapeHTML(initial);
            const badgeText = item.count > 0 ? `${item.emoji} ${item.count}` : item.emoji;
            const tickHTML = renderSavedVerifiedTickHTML(item.tickType);
            return `
              <a href="profile.html?uid=${encodeURIComponent(item.uid)}" class="rm-user-row">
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
  modalEl.id = "savedReactionModal";
  modalEl.className = "reaction-modal-backdrop";
  modalEl.innerHTML = `
    <div class="reaction-modal-card" role="dialog" aria-label="Post Reactions">
      <div class="reaction-modal-head">
        <div class="reaction-modal-tabs">${tabsHTML}</div>
        <button type="button" id="closeSavedReactionModalBtn" class="btn-icon" aria-label="Close">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div class="reaction-modal-list">${rowsHTML}</div>
    </div>
  `;

  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl || e.target.closest("#closeSavedReactionModalBtn")) {
      reactionModalState = { postId: null, tab: "all" };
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
  const existing = document.getElementById("savedStarPopupModal");
  if (existing) existing.remove();

  if (!starPopupState) return;
  const targetPostId = starPopupState.postId;
  const post = targetPostId ? allPosts.find((p) => p.id === targetPostId) : null;

  if (!post && starPopupState.mode !== "no-stars") {
    starPopupState = null;
    return;
  }

  const isOwnPost =
    starPopupState.mode === "own-post" ||
    Boolean(currentUser && post && String(post.authorId || "").trim() === currentUser.uid);

  const modalEl = document.createElement("div");
  modalEl.id = "savedStarPopupModal";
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
          <button type="button" id="closeSavedOwnStarAlertBtn" style="padding:10px 22px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Okay</button>
        </div>
      </div>
    `;

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl || e.target.closest("#closeSavedOwnStarAlertBtn")) {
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
          <button type="button" id="cancelSavedStarAlertBtn" style="padding:10px 18px;border-radius:10px;background:#2a2d3a;color:#e2e8f0;border:none;font-weight:600;cursor:pointer;">Cancel</button>
          <button type="button" id="goToSavedStarShopBtn" style="padding:10px 20px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Buy Stars</button>
        </div>
      </div>
    `;

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl || e.target.closest("#cancelSavedStarAlertBtn")) {
        starPopupState = null;
        renderStarPopupModal();
        return;
      }
      if (e.target.closest("#goToSavedStarShopBtn")) {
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
        data-saved-star-amount="${amount}"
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
        <button type="button" id="closeSavedStarPopupBtn" aria-label="Close" style="background:transparent;border:none;color:#cbd5e1;font-size:1.15rem;cursor:pointer;">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
        ${packButtonsHTML}
      </div>
    </div>
  `;

  modalEl.addEventListener("click", async (e) => {
    if (e.target === modalEl || e.target.closest("#closeSavedStarPopupBtn")) {
      if (starPopupState?.sending) return;
      starPopupState = null;
      renderStarPopupModal();
      return;
    }

    const packBtn = e.target.closest("[data-saved-star-amount]");
    if (!packBtn || !post || starPopupState?.sending) return;
    const starCount = Number(packBtn.dataset.savedStarAmount) || 0;
    if (!STAR_PACK_OPTIONS.includes(starCount)) return;
    await executeSendStarsOnSavedPost(post, starCount);
  });

  document.body.appendChild(modalEl);
}

function applyHeaderUserDisplay(user, docData) {
  const displayName =
    docData?.name ||
    docData?.displayName ||
    user?.displayName ||
    user?.email?.split("@")[0] ||
    "Member";
  const photo = docData?.photo || docData?.photoURL || user?.photoURL || "";

  if (headerUserName) headerUserName.textContent = displayName;

  if (headerAvatar) {
    if (photo) {
      headerAvatar.src = photo;
      headerAvatar.classList.remove("hidden");
      headerProfileFallbackIcon?.classList.add("hidden");
    } else {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
      headerProfileFallbackIcon?.classList.remove("hidden");
    }
  }
}

function updateAuthUI(user) {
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
      const rawStarBal = data
        ? Number(data.starBalance ?? data.stars ?? 0)
        : 0;
      currentUserStarBalance =
        Number.isFinite(rawStarBal) && rawStarBal > 0 ? Math.floor(rawStarBal) : 0;
      currentUserProfile = data
        ? {
            name: data.name || data.displayName || "",
            photo: data.photo || data.photoURL || "",
            tickType: getUserTickType(data)
          }
        : null;
      applyHeaderUserDisplay(user, data);
      renderSavedPosts();
      if (starPopupState && !starPopupState.sending) {
        if (currentUserStarBalance <= 0 && starPopupState.mode !== "own-post") {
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
    headerProfileFallbackIcon?.classList.remove("hidden");
    bindFollowingListener(null);
  }

  renderSavedPosts();
}
async function handleSavedPostMenuAction(menuAction, post) {
  openMenuPostId = null;
  renderSavedPosts();
  if (!post?.id) return;

  const baseDir = window.location.origin + window.location.pathname.replace(/[^/]*$/, "");
  const postUrl = `${baseDir}comment.html?id=${encodeURIComponent(post.id)}`;

  if (menuAction === "edit") {
    if (!currentUser || post.authorId !== currentUser.uid) return;
    window.location.href = `${baseDir}create.html?edit=${encodeURIComponent(post.id)}`;
    return;
  }

  if (menuAction === "delete") {
    if (!currentUser || post.authorId !== currentUser.uid) return;
    const runDelete = async () => {
      try {
        await deleteDoc(doc(db, "prompts", post.id));
      } catch (err) {
        console.error("Failed to delete post:", err);
      }
    };
    if (typeof window.__openSavedDeleteModal === "function") {
      window.__openSavedDeleteModal(post.title || "Post", runDelete);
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
    const shareTitle = post.title || "Prompt Ghor Post";
    try {
      if (navigator.share) {
        await navigator.share({
          title: shareTitle,
          text: post.prompt || shareTitle,
          url: shareUrlOr(postUrl)
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(postUrl);
      }
    } catch (_) {}
    return;
  }

  if (menuAction === "report") {
    const reportQuery = new URLSearchParams({
      postId: post.id,
      title: post.title || ""
    });
    window.location.href = `${baseDir}report.html?${reportQuery.toString()}`;
  }
}

function shareUrlOr(fallback) {
  return fallback;
}

function renderSavedPosts() {
  if (!savedPostsList) return;

  if (!currentUser) {
    if (savedCount) savedCount.textContent = "";
    savedPostsList.innerHTML = `
      <div class="empty-box">
        <i class="fa-regular fa-bookmark"></i>
        <h3>Sign in to view saved prompts</h3>
        <p>Log in to your Prompt Ghor account to access your bookmarked prompts.</p>
        <div style="margin-top:14px;">
          <a href="login.html" class="btn-gold">Log In</a>
        </div>
      </div>
    `;
    return;
  }

  const q = searchQuery.trim().toLowerCase();
  const savedItems = allPosts.filter((post) => {
    const savedBy = Array.isArray(post.savedBy) ? post.savedBy : [];
    if (!savedBy.includes(currentUser.uid)) return false;

    if (!q) return true;
    const author = getResolvedAuthor(post);
    const title = (post.title || "").toLowerCase();
    const promptText = (post.prompt || "").toLowerCase();
    const model = (post.model || "").toLowerCase();
    const authorName = (author.name || "").toLowerCase();

    return (
      title.includes(q) ||
      promptText.includes(q) ||
      model.includes(q) ||
      authorName.includes(q)
    );
  });

  if (savedCount) {
    savedCount.textContent =
      savedItems.length > 0
        ? `${savedItems.length} ${savedItems.length === 1 ? "saved prompt" : "saved prompts"}`
        : "";
  }

  if (savedItems.length === 0) {
    savedPostsList.innerHTML = `
      <div class="empty-box">
        <i class="fa-regular fa-bookmark"></i>
        <h3>No saved prompts yet</h3>
        <p>Bookmark any prompt from the feed and it will show up right here.</p>
      </div>
    `;
    return;
  }

  savedPostsList.innerHTML = savedItems
    .map((post) => {
      const { name: authorName, photo: authorPhoto, tickType: authorTickType } = getResolvedAuthor(post);
      const shortAuthorName =
        authorName.trim().length > 10
          ? `${authorName.trim().slice(0, 10)}...`
          : authorName.trim();
      const authorTickHTML = renderSavedVerifiedTickHTML(authorTickType);
      const initial = authorName.trim().charAt(0).toUpperCase() || "M";
      const avatarHTML = authorPhoto
        ? `<img src="${escapeHTML(authorPhoto)}" alt="${escapeHTML(authorName)}" />`
        : escapeHTML(initial);

      const profileHref = post.authorId
        ? `profile.html?uid=${encodeURIComponent(post.authorId)}`
        : "profile.html";
      const commentHref = `comment.html?id=${encodeURIComponent(post.id)}`;
      const comments = Array.isArray(post.comments) ? post.comments : [];
      const viewsCount = typeof post.views === "number" ? post.views : 0;
      const isOwnPost = Boolean(currentUser && post.authorId && currentUser.uid === post.authorId);
      const isFollowing = post.authorId ? followingSet.has(post.authorId) : false;
      const isMenuOpen = openMenuPostId === post.id;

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

      const totalStars = typeof post.stars === "number" ? post.stars : 0;
      const hasSentStar = Boolean(
        currentUser &&
          post.starUsers &&
          typeof post.starUsers === "object" &&
          post.starUsers[currentUser.uid]
      );

      const reactionsMap = getPostReactionsMap(post);
      const totalReactions = REACTIONS.reduce(
        (sum, r) => sum + (reactionsMap[r.key]?.length || 0),
        0
      );
      const userReactionKey = getUserReactionKey(reactionsMap, currentUser?.uid);
      const activeReactionObj =
        REACTIONS.find((r) => r.key === userReactionKey) || REACTIONS[0];
      const isPickerOpen = openPickerPostId === post.id;

      const menuItemsHTML = `
        ${
          isOwnPost
            ? `
            <button type="button" class="more-menu-item" data-saved-menu-action="edit" data-saved-menu-id="${escapeHTML(post.id)}">
              <i class="fa-regular fa-pen-to-square"></i>
              <span>Edit Post</span>
            </button>
            <button type="button" class="more-menu-item danger" data-saved-menu-action="delete" data-saved-menu-id="${escapeHTML(post.id)}">
              <i class="fa-regular fa-trash-can"></i>
              <span>Delete Post</span>
            </button>
          `
            : ""
        }
        <button type="button" class="more-menu-item danger" data-saved-menu-action="report" data-saved-menu-id="${escapeHTML(post.id)}">
          <i class="fa-solid fa-flag"></i>
          <span>Report Post</span>
        </button>
        <button type="button" class="more-menu-item" data-saved-menu-action="copy-link" data-saved-menu-id="${escapeHTML(post.id)}">
          <i class="fa-regular fa-copy"></i>
          <span>Copy Link</span>
        </button>
        <button type="button" class="more-menu-item" data-saved-menu-action="share-to" data-saved-menu-id="${escapeHTML(post.id)}">
          <i class="fa-solid fa-share-nodes"></i>
          <span>Share to...</span>
        </button>
      `;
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
          <div class="reactions-summary" data-open-reactions="${escapeHTML(post.id)}" title="See who reacted">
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
            data-react-post="${escapeHTML(post.id)}"
            data-react-key="${escapeHTML(r.key)}"
            title="${escapeHTML(r.label)}"
          >
            ${r.emoji}
          </button>
        `
      ).join("");

      const likeBtnInner = userReactionKey
        ? `<span style="font-size:1rem;line-height:1;">${activeReactionObj.emoji}</span><span>${
            totalReactions > 0 ? totalReactions : activeReactionObj.label
          }</span>`
        : `<i class="fa-regular fa-thumbs-up"></i><span>${totalReactions > 0 ? totalReactions : "Like"}</span>`;

      const mediaHTML = post.videoUrl
        ? `<video src="${escapeHTML(post.videoUrl)}" controls playsinline preload="metadata" class="post-video"></video>`
        : post.imageUrl
        ? `<img src="${escapeHTML(post.imageUrl)}" alt="${escapeHTML(post.title || "Prompt output")}" class="post-image zoomable-saved-img" data-zoom-src="${escapeHTML(post.imageUrl)}" />`
        : "";

      return `
        <article class="post-card" data-post-id="${escapeHTML(post.id)}">
          <div class="post-top" style="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;flex-wrap:nowrap;">
            <div class="post-author" style="display:flex;align-items:center;gap:10px;flex:1 1 0;min-width:0;overflow:hidden;">
              <a href="${profileHref}" class="author-link" title="View ${escapeHTML(authorName)}'s profile" style="display:flex;align-items:center;gap:10px;min-width:0;max-width:100%;overflow:hidden;">
                <div class="post-avatar">${avatarHTML}</div>
                <div style="min-width:0;flex:1 1 auto;">
                  <div class="post-author-name" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;overflow:visible;"><span>${escapeHTML(shortAuthorName)}</span>${authorTickHTML}</div>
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
              ${post.model ? `<span class="badge-muted">${escapeHTML(post.model)}</span>` : ""}
              <div class="post-menu-wrap" data-saved-menu-wrap="true">
                <button
                  type="button"
                  class="post-three-dot-btn"
                  data-saved-menu-toggle="${escapeHTML(post.id)}"
                  title="Post Options"
                  aria-label="Post Options"
                >
                  <i class="fa-solid fa-ellipsis-vertical"></i>
                </button>
                <div class="post-three-dot-menu ${isMenuOpen ? "" : "hidden"}" role="menu">
                  ${menuItemsHTML}
                </div>
              </div>
            </div>
          </div>

          <h2 class="post-title">${escapeHTML(post.title || "Untitled Prompt")}</h2>
          ${mediaHTML}
          <pre class="prompt-code">${escapeHTML(post.prompt || "")}</pre>
          ${post.notes ? `<p class="post-note">${escapeHTML(post.notes)}</p>` : ""}
          ${reactionsSummaryHTML}

          <div class="post-bar">
            <div class="reaction-wrap">
              <div class="reaction-picker ${isPickerOpen ? "" : "hidden"}">
                ${pickerOptionsHTML}
              </div>
              <button
                type="button"
                class="act-btn ${userReactionKey ? "active" : ""}"
                data-like-toggle="${escapeHTML(post.id)}"
              >
                ${likeBtnInner}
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

            <button type="button" class="act-btn active" data-action="unsave" data-id="${escapeHTML(post.id)}">
              <i class="fa-solid fa-bookmark"></i>
              <span>Saved</span>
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
async function applyReaction(postId, reactionKey) {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const post = allPosts.find((p) => p.id === postId);
  if (!post) return;

  const reactionsMap = getPostReactionsMap(post);
  const prevKey = getUserReactionKey(reactionsMap, currentUser.uid);
  const isSame = prevKey === reactionKey;

  playLikeSound(isSame);

  const nextReactions = {};
  REACTIONS.forEach((r) => {
    nextReactions[r.key] = (reactionsMap[r.key] || []).filter((id) => id !== currentUser.uid);
  });

  const existingUsers =
    post.reactionUsers && typeof post.reactionUsers === "object" ? { ...post.reactionUsers } : {};

  if (isSame) {
    delete existingUsers[currentUser.uid];
  } else {
    nextReactions[reactionKey].push(currentUser.uid);
    const meResolved = getResolvedUser(
      currentUser.uid,
      currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
      currentUser.photoURL || ""
    );
    existingUsers[currentUser.uid] = {
      name: meResolved.name,
      photo: meResolved.photo
    };
  }

  const nextLikes = Array.from(new Set(Object.values(nextReactions).flat()));
  openPickerPostId = null;

  await updateDoc(doc(db, "prompts", postId), {
    reactions: nextReactions,
    reactionUsers: existingUsers,
    likes: nextLikes
  });
}

function openStarSendFlowOnSavedPost(post) {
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

async function executeSendStarsOnSavedPost(post, starCount) {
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
  const meResolved = getResolvedUser(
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
          name: meResolved.name,
          photo: meResolved.photo,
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
      await createUserNotification(receiverId, {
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
  if (savedSearchInput && savedSearchInput.value !== value) savedSearchInput.value = value;
  if (mobileSavedSearchInput && mobileSavedSearchInput.value !== value) {
    mobileSavedSearchInput.value = value;
  }
  renderSavedPosts();
}

savedSearchInput?.addEventListener("input", (e) => syncSearchInputs(e.target.value));
mobileSavedSearchInput?.addEventListener("input", (e) => syncSearchInputs(e.target.value));

async function handleLogoutClick() {
  try {
    await logoutUser();
    window.location.href = "login.html";
  } catch (error) {
    console.error("Logout failed:", error);
  }
}

logoutBtn?.addEventListener("click", handleLogoutClick);
drawerLogoutBtn?.addEventListener("click", handleLogoutClick);

document.addEventListener("click", (e) => {
  if (!e.target.closest(".reaction-wrap") && openPickerPostId !== null) {
    openPickerPostId = null;
    renderSavedPosts();
  }
  if (!e.target.closest("[data-saved-menu-wrap]") && openMenuPostId !== null) {
    openMenuPostId = null;
    renderSavedPosts();
  }
});

savedPostsList?.addEventListener("pointerdown", (e) => {
  const toggleBtn = e.target.closest("[data-like-toggle]");
  if (!toggleBtn) return;
  const pid = toggleBtn.dataset.likeToggle;
  longPressTriggered = false;
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    longPressTriggered = true;
    openPickerPostId = pid;
    renderSavedPosts();
  }, 420);
});

savedPostsList?.addEventListener("pointerup", () => clearTimeout(longPressTimer));
savedPostsList?.addEventListener("pointercancel", () => clearTimeout(longPressTimer));

savedPostsList?.addEventListener("click", async (e) => {
  const menuToggleBtn = e.target.closest("[data-saved-menu-toggle]");
  if (menuToggleBtn) {
    e.stopPropagation();
    const pid = menuToggleBtn.dataset.savedMenuToggle;
    openPickerPostId = null;
    openMenuPostId = openMenuPostId === pid ? null : pid;
    renderSavedPosts();
    return;
  }

  const menuActionBtn = e.target.closest("[data-saved-menu-action]");
  if (menuActionBtn) {
    e.stopPropagation();
    const pid = menuActionBtn.dataset.savedMenuId;
    const action = menuActionBtn.dataset.savedMenuAction;
    const post = allPosts.find((p) => p.id === pid);
    await handleSavedPostMenuAction(action, post);
    return;
  }

  const zoomImg = e.target.closest("[data-zoom-src]");
  if (zoomImg) {
    openSavedLightbox(zoomImg.dataset.zoomSrc);
    return;
  }

  const summaryEl = e.target.closest("[data-open-reactions]");
  if (summaryEl) {
    reactionModalState = { postId: summaryEl.dataset.openReactions, tab: "all" };
    renderReactionModal();
    return;
  }

  const reactOptionBtn = e.target.closest("[data-react-post]");
  if (reactOptionBtn) {
    await applyReaction(reactOptionBtn.dataset.reactPost, reactOptionBtn.dataset.reactKey);
    return;
  }

  const likeToggleBtn = e.target.closest("[data-like-toggle]");
  if (likeToggleBtn) {
    if (longPressTriggered) {
      longPressTriggered = false;
      return;
    }
    const pid = likeToggleBtn.dataset.likeToggle;
    if (openPickerPostId === pid) {
      openPickerPostId = null;
      renderSavedPosts();
      return;
    }
    const post = allPosts.find((p) => p.id === pid);
    const prevKey = getUserReactionKey(getPostReactionsMap(post), currentUser?.uid);
    await applyReaction(pid, prevKey || "like");
    return;
  }

  const actionBtn = e.target.closest("[data-action]");
  if (!actionBtn) return;

  const action = actionBtn.dataset.action;
  const postId = actionBtn.dataset.id;
  const targetPost = allPosts.find((p) => p.id === postId);

  if (action === "follow") {
    if (!currentUser) {
      window.location.href = "login.html";
      return;
    }
    const authorId = actionBtn.dataset.authorId;
    const authorName = actionBtn.dataset.authorName || "Creator";
    if (!authorId || authorId === currentUser.uid) return;

    const followingRef = doc(db, "users", currentUser.uid, "following", authorId);
    const followerRef = doc(db, "users", authorId, "followers", currentUser.uid);
    const meResolved = getResolvedUser(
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
          name: meResolved.name,
          followedAt: Date.now()
        }),
        createUserNotification(authorId, {
          type: "follow"
        })
      ]);
    }
    return;
  }

  if (!targetPost) return;

  if (action === "send-star") {
    openStarSendFlowOnSavedPost(targetPost);
    return;
  }

  if (action === "copy") {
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
        const prev = span.textContent;
        span.textContent = "Link Copied";
        setTimeout(() => {
          span.textContent = prev;
        }, 1400);
      }
    } catch (_) {}
    return;
  }

  if (action === "unsave" && currentUser) {
    await updateDoc(doc(db, "prompts", postId), {
      savedBy: arrayRemove(currentUser.uid)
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
    syncUserProfiles(allPosts);
    renderSavedPosts();
    if (reactionModalState.postId) renderReactionModal();
    if (starPopupState) renderStarPopupModal();
  },
  (error) => {
    console.error("Failed to load saved prompts:", error);
  }
);

watchAuth(updateAuthUI);
import "./notif-badge.js";
import "./notif-alert.js";
