import { watchAuth } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  onSnapshot,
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

const postDetailBox = document.getElementById("postDetailBox");
const commentTotalBadge = document.getElementById("commentTotalBadge");
const commentForm = document.getElementById("commentForm");
const commentInput = document.getElementById("commentInput");
const commentSubmitBtn = document.getElementById("commentSubmitBtn");
const commentPhotoInput = document.getElementById("commentPhotoInput");
const commentPhotoName = document.getElementById("commentPhotoName");
const commentPhotoPreviewBox = document.getElementById("commentPhotoPreviewBox");
const commentPhotoPreview = document.getElementById("commentPhotoPreview");
const removeCommentPhotoBtn = document.getElementById("removeCommentPhotoBtn");
const commentStatus = document.getElementById("commentStatus");
const commentsList = document.getElementById("commentsList");

const commentLightbox = document.getElementById("commentImageLightbox");
const commentLightboxFullImg = document.getElementById("commentLightboxFullImg");
const closeCommentLightboxBtn = document.getElementById("closeCommentLightboxBtn");
const LOCAL_VIEWED_KEY = "prompt_ghor_viewed_posts_v1";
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
const params = new URLSearchParams(window.location.search);
const postId = params.get("id");

let currentUser = null;
let currentUserProfile = null;
let currentUserStarBalance = 0;
let currentPost = null;
let followingSet = new Set();
let unsubscribeFollowing = null;
let unsubCurrentUserDoc = null;
let selectedPhotoDataUrl = "";
let editingCommentId = null;
let openPicker = false;
let openDetailPostMenu = false;
let reactionModalTab = null;
let starPopupState = null; // { mode: "picker" | "no-stars" | "own-post", sending }
let longPressTimer = null;
let longPressTriggered = false;
let audioCtx = null;
let viewRecordedForThisSession = false;

const userProfilesMap = new Map();
const userProfileUnsubs = new Map();

function hasGoldTick(userData) {
  if (typeof window.__hasGoldVerifiedTick === "function") {
    return Boolean(window.__hasGoldVerifiedTick(userData));
  }
  const d = userData && typeof userData === "object" ? userData : {};
  return Boolean(
    d.verified === true ||
      d.isVerified === true ||
      d.badgeVerified === true ||
      d.hasVerifiedBadge === true ||
      d.verifiedBadge === true ||
      d.goldVerified === true ||
      d.isGoldVerified === true ||
      String(d.badgeColor || d.tickColor || d.verifiedColor || "")
        .trim()
        .toLowerCase() === "gold"
  );
}

function renderGoldTickHTML(isVerified) {
  if (!isVerified) return "";
  if (typeof window.__renderGoldTickBadgeHTML === "function") {
    return window.__renderGoldTickBadgeHTML(true);
  }
  return '<span class="pg-verified-badge gold" title="Verified Account" aria-label="Verified Account" style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:linear-gradient(135deg,#ffd700,#ffc300);color:#111;font-size:0.65rem;font-weight:800;flex-shrink:0;"><i class="fa-solid fa-check"></i></span>';
}
function openCommentLightbox(url) {
  if (!url || !commentLightbox || !commentLightboxFullImg) return;
  commentLightboxFullImg.src = url;
  commentLightbox.classList.remove("hidden");
}

function closeCommentLightbox() {
  if (!commentLightbox || !commentLightboxFullImg) return;
  commentLightbox.classList.add("hidden");
  commentLightboxFullImg.src = "";
}

closeCommentLightboxBtn?.addEventListener("click", closeCommentLightbox);
commentLightbox?.addEventListener("click", (e) => {
  if (e.target === commentLightbox || !e.target.closest(".comment-lightbox-box img")) {
    closeCommentLightbox();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!commentLightbox?.classList.contains("hidden")) {
      closeCommentLightbox();
    } else if (starPopupState && !starPopupState.sending) {
      starPopupState = null;
      renderStarPopupModal(currentPost);
    } else if (reactionModalTab && currentPost) {
      reactionModalTab = null;
      renderReactionModal(currentPost);
    } else if (openDetailPostMenu && currentPost) {
      openDetailPostMenu = false;
      renderPostDetail(currentPost);
    }
  }
});

document.addEventListener("click", (e) => {
  if (openDetailPostMenu && !e.target.closest("[data-detail-menu-wrap]") && currentPost) {
    openDetailPostMenu = false;
    renderPostDetail(currentPost);
  }
});

function collectAllUserIds(post) {
  const uids = new Set();
  if (!post) return uids;

  if (typeof post.authorId === "string" && post.authorId.trim()) {
    uids.add(post.authorId.trim());
  }

  const comments = Array.isArray(post.comments) ? post.comments : [];
  comments.forEach((c) => {
    const cid = c?.authorId || c?.uid || c?.userId;
    if (typeof cid === "string" && cid.trim()) {
      uids.add(cid.trim());
    }
  });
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

  return uids;
}

function syncPostUsers(post) {
  const neededUids = collectAllUserIds(post);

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
          verified: hasGoldTick(data)
        });
      } else {
        userProfilesMap.delete(uid);
      }
      if (currentPost) {
        renderPostDetail(currentPost);
        renderComments(currentPost);
        if (reactionModalTab) {
          renderReactionModal(currentPost);
        }
      }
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

  const verified = Boolean(
    live?.verified || (isMe && currentUserProfile?.verified)
  );

  return { name, photo, verified };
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

function markLocalPostViewed(targetPostId) {
  const viewed = getLocalViewedSet();
  viewed.add(targetPostId);
  try {
    localStorage.setItem(LOCAL_VIEWED_KEY, JSON.stringify([...viewed]));
  } catch (_) {}
}

function recordUniqueViewIfNeeded(post) {
  if (!post || !post.id || viewRecordedForThisSession) return;
  viewRecordedForThisSession = true;

  const viewerKey = currentUser?.uid || getLocalVisitorId();
  const viewedBy = Array.isArray(post.viewedBy) ? post.viewedBy : [];
  const localViewed = getLocalViewedSet();

  if (viewedBy.includes(viewerKey) || localViewed.has(post.id)) {
    markLocalPostViewed(post.id);
    return;
  }

  markLocalPostViewed(post.id);
  updateDoc(doc(db, "prompts", post.id), {
    views: increment(1),
    viewedBy: arrayUnion(viewerKey)
  }).catch(() => {});
}

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(value) {
  if (!value) return "Just now";
  const date = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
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

  unsubscribeFollowing = onSnapshot(collection(db, "users", uid, "following"), (snap) => {
    followingSet = new Set(snap.docs.map((d) => d.id));
    if (currentPost) renderPostDetail(currentPost);
  });
}

function renderReactionModal(post) {
  const existing = document.getElementById("commentReactionModal");
  if (existing) existing.remove();
  if (!reactionModalTab || !post) return;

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
        verified: resolved.verified
      };
    })
    .filter((item) => item.count > 0);
      const entries = [];
  if (reactionModalTab !== "star") {
    REACTIONS.forEach((r) => {
      (reactionsMap[r.key] || []).forEach((uid) => {
        if (reactionModalTab !== "all" && reactionModalTab !== r.key) return;
        const info = reactionUsers[uid] || {};
        const resolved = getResolvedUser(uid, info.name || "", info.photo || "");
        entries.push({
          uid,
          emoji: r.emoji,
          count: 0,
          name: resolved.name,
          photo: resolved.photo,
          verified: resolved.verified
        });
      });
    });
  }

  if (reactionModalTab === "all" || reactionModalTab === "star") {
    starEntries.forEach((st) => entries.push(st));
  }

  const tabsHTML = [
    `<button type="button" class="rm-tab ${reactionModalTab === "all" ? "active" : ""}" data-rm-tab="all">All</button>`,
    ...REACTIONS.map((r) => {
      const count = (reactionsMap[r.key] || []).length;
      if (count === 0) return "";
      return `
        <button type="button" class="rm-tab ${reactionModalTab === r.key ? "active" : ""}" data-rm-tab="${r.key}">
          <span>${r.emoji}</span>
          <span>${count}</span>
        </button>
      `;
    }),
    totalStars > 0 || starEntries.length > 0
      ? `
        <button type="button" class="rm-tab ${reactionModalTab === "star" ? "active" : ""}" data-rm-tab="star">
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
            const tickHTML = renderGoldTickHTML(item.verified);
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
  modalEl.id = "commentReactionModal";
  modalEl.className = "reaction-modal-backdrop";
  modalEl.innerHTML = `
    <div class="reaction-modal-card" role="dialog" aria-label="Post Reactions">
      <div class="reaction-modal-head">
        <div class="reaction-modal-tabs">${tabsHTML}</div>
        <button type="button" id="closeCommentReactionModalBtn" class="btn-icon" aria-label="Close">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div class="reaction-modal-list">${rowsHTML}</div>
    </div>
  `;

  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl || e.target.closest("#closeCommentReactionModalBtn")) {
      reactionModalTab = null;
      renderReactionModal(post);
      return;
    }
    const tabBtn = e.target.closest("[data-rm-tab]");
    if (tabBtn) {
      reactionModalTab = tabBtn.dataset.rmTab;
      renderReactionModal(post);
    }
  });

  document.body.appendChild(modalEl);
}
function renderStarPopupModal(post) {
  const existing = document.getElementById("commentStarPopupModal");
  if (existing) existing.remove();

  if (!starPopupState) return;
  if (!post && starPopupState.mode !== "no-stars") {
    starPopupState = null;
    return;
  }
const postOwnerId = String(post?.authorId || "").trim();
  const isOwnPost =
    starPopupState.mode === "own-post" ||
    Boolean(currentUser && postOwnerId && postOwnerId === currentUser.uid);

  const modalEl = document.createElement("div");
  modalEl.id = "commentStarPopupModal";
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
          <button type="button" id="closeCommentOwnStarAlertBtn" style="padding:10px 22px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Okay</button>
        </div>
      </div>
    `;

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl || e.target.closest("#closeCommentOwnStarAlertBtn")) {
        starPopupState = null;
        renderStarPopupModal(post);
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
          <button type="button" id="cancelCommentStarAlertBtn" style="padding:10px 18px;border-radius:10px;background:#2a2d3a;color:#e2e8f0;border:none;font-weight:600;cursor:pointer;">Cancel</button>
          <button type="button" id="goToCommentStarShopBtn" style="padding:10px 20px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Buy Stars</button>
        </div>
      </div>
    `;

    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl || e.target.closest("#cancelCommentStarAlertBtn")) {
        starPopupState = null;
        renderStarPopupModal(post);
        return;
      }
      if (e.target.closest("#goToCommentStarShopBtn")) {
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
        data-comment-star-amount="${amount}"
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
        <button type="button" id="closeCommentStarPopupBtn" aria-label="Close" style="background:transparent;border:none;color:#cbd5e1;font-size:1.15rem;cursor:pointer;">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
        ${packButtonsHTML}
      </div>
    </div>
  `;
  modalEl.addEventListener("click", async (e) => {
    if (e.target === modalEl || e.target.closest("#closeCommentStarPopupBtn")) {
      if (starPopupState?.sending) return;
      starPopupState = null;
      renderStarPopupModal(post);
      return;
    }

    const packBtn = e.target.closest("[data-comment-star-amount]");
    if (!packBtn || !post || starPopupState?.sending) return;
    const starCount = Number(packBtn.dataset.commentStarAmount) || 0;
    if (!STAR_PACK_OPTIONS.includes(starCount)) return;

    await executeSendStarsOnPost(post, starCount);
  });

  document.body.appendChild(modalEl);
}

async function handleDetailPostMenuAction(menuAction, post) {
  openDetailPostMenu = false;
  if (post) renderPostDetail(post);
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
        window.location.href = `${baseDir}index.html`;
      } catch (err) {
        console.error("Failed to delete post:", err);
      }
    };
    if (typeof window.__openCommentDeleteModal === "function") {
      window.__openCommentDeleteModal(post.title || "Post", runDelete);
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
      postId: post.id,
      title: post.title || ""
    });
    window.location.href = `${baseDir}report.html?${reportQuery.toString()}`;
  }
}

function renderPostDetail(post) {
  if (!postDetailBox) return;

  if (post.title) {
    document.title = `${post.title} — Prompt Ghor`;
  }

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
  const isSaved = currentUser ? savedBy.includes(currentUser.uid) : false;
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const viewsCount = typeof post.views === "number" ? post.views : 0;

  const isOwnPost = Boolean(currentUser && post.authorId && currentUser.uid === post.authorId);
  const isFollowing = post.authorId ? followingSet.has(post.authorId) : false;

  const authorResolved = getResolvedUser(
    post.authorId,
    post.authorName || "Member",
    post.authorPhoto || post.authorAvatar || ""
  );
  const authorName = authorResolved.name;
  const authorTickHTML = renderGoldTickHTML(authorResolved.verified);
  const initial = authorName.trim().charAt(0).toUpperCase() || "M";
  const avatarHTML = authorResolved.photo
    ? `<img src="${escapeHTML(authorResolved.photo)}" alt="${escapeHTML(authorName)}" />`
    : escapeHTML(initial);
  const profileHref = post.authorId
    ? `profile.html?uid=${encodeURIComponent(post.authorId)}`
    : "profile.html";

  const followBtnHTML =
    post.authorId && !isOwnPost
      ? `
        <button
          type="button"
          id="detailFollowBtn"
          class="follow-btn ${isFollowing ? "following" : ""}"
          style="padding:5px 10px;font-size:0.78rem;white-space:nowrap;flex-shrink:0;"
        >
          ${isFollowing ? "Following" : "Follow"}
        </button>
      `
      : "";

  const detailMenuItemsHTML = `
    ${
      isOwnPost
        ? `
        <button type="button" class="more-menu-item" data-detail-menu-action="edit">
          <i class="fa-regular fa-pen-to-square"></i>
          <span>Edit Post</span>
        </button>
        <button type="button" class="more-menu-item danger" data-detail-menu-action="delete">
          <i class="fa-regular fa-trash-can"></i>
          <span>Delete Post</span>
        </button>
      `
        : ""
    }
    <button type="button" class="more-menu-item danger" data-detail-menu-action="report">
      <i class="fa-solid fa-flag"></i>
      <span>Report Post</span>
    </button>
    <button type="button" class="more-menu-item" data-detail-menu-action="copy-link">
      <i class="fa-regular fa-copy"></i>
      <span>Copy Link</span>
    </button>
    <button type="button" class="more-menu-item" data-detail-menu-action="share-to">
      <i class="fa-solid fa-share-nodes"></i>
      <span>Share to...</span>
    </button>
  `;

  const mediaHTML = post.videoUrl
    ? `<video src="${escapeHTML(post.videoUrl)}" controls playsinline preload="metadata" class="post-video"></video>`
    : post.imageUrl
    ? `<img src="${escapeHTML(post.imageUrl)}" alt="${escapeHTML(post.title || "Prompt output")}" class="post-image zoomable-photo" data-zoom-src="${escapeHTML(post.imageUrl)}" />`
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
      <div class="reactions-summary" id="openDetailReactionsBtn" title="See who reacted">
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
        data-detail-react="${escapeHTML(r.key)}"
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

  postDetailBox.innerHTML = `
    <article class="post-card">
      <div class="post-top" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div class="post-author" style="min-width:0;flex:1;">
          <a href="${profileHref}" class="author-link" style="display:flex;align-items:center;gap:8px;min-width:0;">
            <div class="post-avatar" style="flex-shrink:0;">${avatarHTML}</div>
            <div style="min-width:0;">
              <div class="post-author-name" style="display:inline-flex;align-items:center;gap:5px;max-width:100%;">
                <span style="max-width:115px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;">${escapeHTML(authorName)}</span>${authorTickHTML}
              </div>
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
          <div class="post-menu-wrap" data-detail-menu-wrap="true">
            <button
              type="button"
              id="detailThreeDotBtn"
              class="post-three-dot-btn"
              title="Post Options"
              aria-label="Post Options"
            >
              <i class="fa-solid fa-ellipsis-vertical"></i>
            </button>
            <div class="post-three-dot-menu ${openDetailPostMenu ? "" : "hidden"}" role="menu">
              ${detailMenuItemsHTML}
            </div>
          </div>
        </div>
      </div>

      <h1 class="post-title">${escapeHTML(post.title || "Untitled Prompt")}</h1>
      ${mediaHTML}
      <pre class="prompt-code">${escapeHTML(post.prompt || "")}</pre>
      ${post.notes ? `<p class="post-note">${escapeHTML(post.notes)}</p>` : ""}
      ${reactionsSummaryHTML}

      <div class="post-bar">
        <div class="reaction-wrap" id="detailReactionWrap">
          <div class="reaction-picker ${openPicker ? "" : "hidden"}">
            ${pickerOptionsHTML}
          </div>
          <button type="button" id="detailLikeBtn" class="act-btn ${userReactionKey ? "active" : ""}">
            ${likeBtnInner}
          </button>
        </div>

        <button type="button" id="detailSendStarBtn" class="act-btn ${hasSentStar ? "active" : ""}" title="Send Star">
          <i class="${hasSentStar ? "fa-solid" : "fa-regular"} fa-star" style="color:var(--gold);"></i>
          <span>Send Star</span>
        </button>

        <a href="#commentInput" class="act-btn" title="Jump to comment box">
          <i class="fa-regular fa-comment"></i>
          <span>${comments.length > 0 ? comments.length : "Comment"}</span>
        </a>

        <button type="button" id="copyPromptBtn" class="act-btn">
          <i class="fa-regular fa-copy"></i>
          <span>Copy</span>
        </button>

        <button type="button" id="savePromptBtn" class="act-btn ${isSaved ? "active" : ""}">
          <i class="${isSaved ? "fa-solid" : "fa-regular"} fa-bookmark"></i>
          <span>${isSaved ? "Saved" : "Save"}</span>
        </button>

        <button type="button" id="sharePromptBtn" class="act-btn">
          <i class="fa-solid fa-share-nodes"></i>
          <span>Share</span>
        </button>
      </div>
    </article>
  `;

  document.getElementById("detailThreeDotBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openPicker = false;
    openDetailPostMenu = !openDetailPostMenu;
    renderPostDetail(post);
  });

  postDetailBox.querySelectorAll("[data-detail-menu-action]").forEach((menuItemBtn) => {
    menuItemBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await handleDetailPostMenuAction(menuItemBtn.dataset.detailMenuAction, post);
    });
  });

  postDetailBox.querySelectorAll("[data-zoom-src]").forEach((imgEl) => {
    imgEl.addEventListener("click", () => {
      openCommentLightbox(imgEl.dataset.zoomSrc);
    });
  });

  document.getElementById("openDetailReactionsBtn")?.addEventListener("click", () => {
    reactionModalTab = "all";
    renderReactionModal(post);
  });

  document.getElementById("detailSendStarBtn")?.addEventListener("click", () => {
    openStarSendFlowOnPost(post);
  });

  document.getElementById("detailFollowBtn")?.addEventListener("click", async () => {
    if (!currentUser) {
      window.location.href = "login.html";
      return;
    }
    if (!post.authorId || post.authorId === currentUser.uid) return;

    const followingRef = doc(db, "users", currentUser.uid, "following", post.authorId);
    const followerRef = doc(db, "users", post.authorId, "followers", currentUser.uid);
    const meResolved = getResolvedUser(
      currentUser.uid,
      currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
      currentUser.photoURL || ""
    );

    if (followingSet.has(post.authorId)) {
      await Promise.allSettled([deleteDoc(followingRef), deleteDoc(followerRef)]);
    } else {
      await Promise.allSettled([
        setDoc(followingRef, {
          uid: post.authorId,
          name: authorName,
          followedAt: Date.now()
        }),
        setDoc(followerRef, {
          uid: currentUser.uid,
          name: meResolved.name,
          followedAt: Date.now()
        }),
        createUserNotification(post.authorId, {
          type: "follow"
        })
      ]);
    }
  });
  const likeBtn = document.getElementById("detailLikeBtn");
  likeBtn?.addEventListener("pointerdown", () => {
    longPressTriggered = false;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      longPressTriggered = true;
      openPicker = true;
      renderPostDetail(post);
    }, 420);
  });
  likeBtn?.addEventListener("pointerup", () => clearTimeout(longPressTimer));
  likeBtn?.addEventListener("pointercancel", () => clearTimeout(longPressTimer));

  likeBtn?.addEventListener("click", async () => {
    if (longPressTriggered) {
      longPressTriggered = false;
      return;
    }
    if (openPicker) {
      openPicker = false;
      renderPostDetail(post);
      return;
    }
    const prevKey = getUserReactionKey(reactionsMap, currentUser?.uid);
    await applyDetailReaction(post, prevKey || "like");
  });

  postDetailBox.querySelectorAll("[data-detail-react]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await applyDetailReaction(post, btn.dataset.detailReact || "like");
    });
  });

  document.getElementById("copyPromptBtn")?.addEventListener("click", async (e) => {
    try {
      await navigator.clipboard.writeText(post.prompt || "");
      const span = e.currentTarget.querySelector("span");
      const prev = span.textContent;
      span.textContent = "Copied";
      setTimeout(() => {
        span.textContent = prev;
      }, 1200);
    } catch (_) {}
  });

  document.getElementById("savePromptBtn")?.addEventListener("click", async () => {
    if (!currentUser) {
      window.location.href = "login.html";
      return;
    }
    const currentSaved = Array.isArray(post.savedBy) ? post.savedBy : [];
    const alreadySaved = currentSaved.includes(currentUser.uid);
    await updateDoc(doc(db, "prompts", post.id), {
      savedBy: alreadySaved ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid)
    });
  });

  document.getElementById("sharePromptBtn")?.addEventListener("click", async (e) => {
    const shareUrl = window.location.href;
    const shareTitle = post.title || "Prompt Ghor";
    try {
      if (navigator.share) {
        await navigator.share({
          title: shareTitle,
          text: post.prompt || shareTitle,
          url: shareUrl
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        const span = e.currentTarget.querySelector("span");
        const prev = span.textContent;
        span.textContent = "Link Copied";
        setTimeout(() => {
          span.textContent = prev;
        }, 1400);
      }
    } catch (_) {}
  });
}
async function applyDetailReaction(post, reactionKey) {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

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
  openPicker = false;

  await updateDoc(doc(db, "prompts", post.id), {
    reactions: nextReactions,
    reactionUsers: existingUsers,
    likes: nextLikes
  });

  if (!isSame && post.authorId && post.authorId !== currentUser.uid) {
    const chosenReaction = REACTIONS.find((r) => r.key === reactionKey) || REACTIONS[0];
    await createUserNotification(post.authorId, {
      type: "reaction",
      emoji: chosenReaction.emoji,
      postId: post.id,
      postTitle: post.title || "Untitled Prompt"
    });
  }
}

function openStarSendFlowOnPost(post) {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const postOwnerId = String(post?.authorId || "").trim();
  if (postOwnerId && postOwnerId === currentUser.uid) {
    starPopupState = { mode: "own-post", sending: false };
    renderStarPopupModal(post);
    return;
  }

  if (currentUserStarBalance <= 0) {
    starPopupState = { mode: "no-stars", sending: false };
    renderStarPopupModal(post);
    return;
  }

  starPopupState = { mode: "picker", sending: false };
  renderStarPopupModal(post);
}

async function executeSendStarsOnPost(post, starCount) {
  if (!currentUser || !post?.id) {
    window.location.href = "login.html";
    return;
  }

  const postOwnerId = String(post?.authorId || "").trim();
  if (postOwnerId && postOwnerId === currentUser.uid) {
    starPopupState = { mode: "own-post", sending: false };
    renderStarPopupModal(post);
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

  starPopupState = { mode: "picker", sending: true };
  renderStarPopupModal(post);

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
    renderStarPopupModal(post);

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
      starPopupState = { mode: "own-post", sending: false };
    } else if (currentUserStarBalance <= 0) {
      starPopupState = { mode: "no-stars", sending: false };
    } else {
      starPopupState = { mode: "picker", sending: false };
    }
    renderStarPopupModal(post);
  }
}

function renderComments(post) {
  if (!commentsList) return;
  const comments = Array.isArray(post?.comments) ? post.comments : [];

  if (commentTotalBadge) {
    commentTotalBadge.textContent = `${comments.length} ${comments.length === 1 ? "comment" : "comments"}`;
  }

  if (comments.length === 0) {
    commentsList.innerHTML = `
      <div class="empty-box" style="padding:24px 12px;">
        <p>No comments yet. Be the first to comment.</p>
      </div>
    `;
    return;
  }

  commentsList.innerHTML = comments
    .map((c, index) => {
      const cid = c.id || `c_${index}`;
      const commentUid = c.authorId || c.uid || c.userId || "";
      const isOwner = Boolean(currentUser && commentUid && currentUser.uid === commentUid);
      const isEditing = editingCommentId === cid;

      const resolved = getResolvedUser(
        commentUid,
        c.authorName || "Member",
        c.authorPhoto || c.authorAvatar || ""
      );
      const authorName = resolved.name;
      const commentTickHTML = renderGoldTickHTML(resolved.verified);
      const initial = authorName.trim().charAt(0).toUpperCase() || "M";
      const avatarInner = resolved.photo
        ? `<img src="${escapeHTML(resolved.photo)}" alt="${escapeHTML(authorName)}" />`
        : escapeHTML(initial);

      const authorHref = commentUid
        ? `profile.html?uid=${encodeURIComponent(commentUid)}`
        : "profile.html";

      const photoHTML = c.photoUrl
        ? `<img src="${escapeHTML(c.photoUrl)}" alt="Comment attachment" class="comment-attach-img zoomable-photo" data-zoom-src="${escapeHTML(c.photoUrl)}" style="display:block;width:128px;height:128px;max-width:100%;object-fit:cover;border-radius:10px;margin-top:8px;border:1px solid rgba(255,255,255,0.12);cursor:zoom-in;" />`
        : "";

      const ownerControlsHTML = isOwner
        ? `
          <div class="comment-actions-row">
            <button type="button" class="c-mini-btn" data-c-action="edit" data-cid="${escapeHTML(cid)}">
              <i class="fa-regular fa-pen-to-square"></i>
              <span>Edit</span>
            </button>
            <button type="button" class="c-mini-btn danger" data-c-action="delete" data-cid="${escapeHTML(cid)}">
              <i class="fa-regular fa-trash-can"></i>
              <span>Delete</span>
            </button>
          </div>
        `
        : "";

      const editBoxHTML = isEditing
        ? `
          <div class="comment-edit-box" data-edit-box="${escapeHTML(cid)}">
            <input type="text" class="comment-edit-input" value="${escapeHTML(c.text || "")}" />
            <div class="comment-edit-btns">
              <button type="button" class="btn-gold btn-sm" data-c-action="save-edit" data-cid="${escapeHTML(cid)}">Save</button>
              <button type="button" class="btn-outline btn-sm" data-c-action="cancel-edit" data-cid="${escapeHTML(cid)}">Cancel</button>
            </div>
          </div>
        `
        : `<p class="comment-text">${escapeHTML(c.text || "")}</p>`;

      return `
        <div class="comment-item" data-cid="${escapeHTML(cid)}">
          <div class="comment-meta">
            <div class="comment-author-meta">
              <a href="${authorHref}" class="comment-avatar" title="${escapeHTML(authorName)}">
                ${avatarInner}
              </a>
              <div class="comment-head-info">
                <a href="${authorHref}" class="comment-author-link"><span>${escapeHTML(authorName)}</span>${commentTickHTML}</a>
                ${c.editedAt ? `<span class="comment-edited-tag">(edited)</span>` : ""}
              </div>
            </div>
            <span class="comment-time-label">${escapeHTML(formatTime(c.createdAt))}</span>
          </div>
          ${editBoxHTML}
          ${photoHTML}
          ${ownerControlsHTML}
        </div>
      `;
    })
    .join("");
}

function compressImageToDataUrl(file, maxWidth = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read photo."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid photo file."));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
function clearSelectedCommentPhoto() {
  selectedPhotoDataUrl = "";
  if (commentPhotoInput) commentPhotoInput.value = "";
  if (commentPhotoName) commentPhotoName.textContent = "";
  if (commentPhotoPreview) commentPhotoPreview.src = "";
  commentPhotoPreviewBox?.classList.add("hidden");
}

commentPhotoInput?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    if (commentStatus) commentStatus.textContent = "Please select a valid image file.";
    clearSelectedCommentPhoto();
    return;
  }

  try {
    if (commentStatus) commentStatus.textContent = "Processing photo...";
    const dataUrl = await compressImageToDataUrl(file);
    if (dataUrl.length > 780000) {
      if (commentStatus) commentStatus.textContent = "Photo is too large even after compression. Pick a smaller image.";
      clearSelectedCommentPhoto();
      return;
    }
    selectedPhotoDataUrl = dataUrl;
    if (commentPhotoName) commentPhotoName.textContent = file.name;
    if (commentPhotoPreview) commentPhotoPreview.src = dataUrl;
    commentPhotoPreviewBox?.classList.remove("hidden");
    if (commentStatus) commentStatus.textContent = "";
  } catch (err) {
    if (commentStatus) commentStatus.textContent = err.message || "Could not load photo.";
    clearSelectedCommentPhoto();
  }
});

removeCommentPhotoBtn?.addEventListener("click", clearSelectedCommentPhoto);

commentForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!postId) return;

  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const text = commentInput?.value.trim() || "";
  if (!text && !selectedPhotoDataUrl) {
    if (commentStatus) commentStatus.textContent = "Write a comment or add a photo.";
    return;
  }

  if (commentSubmitBtn) commentSubmitBtn.disabled = true;
  if (commentStatus) commentStatus.textContent = "";

  try {
    const meResolved = getResolvedUser(
      currentUser.uid,
      currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
      currentUser.photoURL || ""
    );

    const newComment = {
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      authorId: currentUser.uid,
      authorName: meResolved.name,
      authorPhoto: meResolved.photo,
      text,
      photoUrl: selectedPhotoDataUrl || "",
      createdAt: Date.now()
    };

    await updateDoc(doc(db, "prompts", postId), {
      comments: arrayUnion(newComment)
    });

    if (currentPost?.authorId && currentPost.authorId !== currentUser.uid) {
      await createUserNotification(currentPost.authorId, {
        type: "comment",
        postId: currentPost.id,
        postTitle: currentPost.title || "Untitled Prompt"
      });
    }

    if (commentInput) commentInput.value = "";
    clearSelectedCommentPhoto();
  } catch (error) {
    if (commentStatus) commentStatus.textContent = error.message || "Failed to post comment.";
  } finally {
    if (commentSubmitBtn) commentSubmitBtn.disabled = false;
  }
});

commentsList?.addEventListener("click", async (e) => {
  const zoomImg = e.target.closest("[data-zoom-src]");
  if (zoomImg) {
    openCommentLightbox(zoomImg.dataset.zoomSrc);
    return;
  }

  const btn = e.target.closest("[data-c-action]");
  if (!btn || !currentPost || !currentUser) return;

  const action = btn.dataset.cAction;
  const cid = btn.dataset.cid;
  const comments = Array.isArray(currentPost.comments) ? [...currentPost.comments] : [];
  const idx = comments.findIndex((item, i) => (item.id || `c_${i}`) === cid);
  if (idx === -1) return;

  const target = comments[idx];
  const targetUid = target.authorId || target.uid || target.userId || "";
  if (targetUid !== currentUser.uid) return;

  if (action === "edit") {
    editingCommentId = cid;
    renderComments(currentPost);
    const input = commentsList.querySelector(`[data-edit-box="${cid}"] .comment-edit-input`);
    input?.focus();
    return;
  }
  if (action === "cancel-edit") {
    editingCommentId = null;
    renderComments(currentPost);
    return;
  }

  if (action === "save-edit") {
    const box = commentsList.querySelector(`[data-edit-box="${cid}"]`);
    const input = box?.querySelector(".comment-edit-input");
    const nextText = input?.value.trim() || "";
    if (!nextText && !target.photoUrl) {
      if (commentStatus) commentStatus.textContent = "Comment cannot be empty.";
      return;
    }
    const meResolved = getResolvedUser(
      currentUser.uid,
      currentUser.displayName || currentUser.email?.split("@")[0] || "Member",
      currentUser.photoURL || ""
    );
    comments[idx] = {
      ...target,
      authorName: meResolved.name,
      authorPhoto: meResolved.photo,
      text: nextText,
      editedAt: Date.now()
    };
    editingCommentId = null;
    await updateDoc(doc(db, "prompts", postId), { comments });
    return;
  }

  if (action === "delete") {
    const runCommentDelete = async () => {
      const latestComments = Array.isArray(currentPost?.comments) ? [...currentPost.comments] : [];
      const nextComments = latestComments.filter((item, i) => (item.id || `c_${i}`) !== cid);
      await updateDoc(doc(db, "prompts", postId), { comments: nextComments });
    };
    if (typeof window.__openCommentDeleteModal === "function") {
      window.__openCommentDeleteModal(target.text || "Comment", runCommentDelete);
    } else if (confirm("Delete this comment?")) {
      await runCommentDelete();
    }
  }
});

if (!postId) {
  if (postDetailBox) {
    postDetailBox.innerHTML = `
      <div class="empty-box">
        <h3>Post not found</h3>
        <p>Missing post ID in URL.</p>
      </div>
    `;
  }
} else {
  onSnapshot(
    doc(db, "prompts", postId),
    (snap) => {
      if (!snap.exists()) {
        currentPost = null;
        if (postDetailBox) {
          postDetailBox.innerHTML = `
            <div class="empty-box">
              <h3>Post unavailable</h3>
              <p>This prompt may have been removed.</p>
            </div>
          `;
        }
        return;
      }

      currentPost = { id: snap.id, ...snap.data() };
      syncPostUsers(currentPost);
      recordUniqueViewIfNeeded(currentPost);
      renderPostDetail(currentPost);
      renderComments(currentPost);
      if (reactionModalTab) {
        renderReactionModal(currentPost);
      }
      if (starPopupState) {
        renderStarPopupModal(currentPost);
      }
    },
    (error) => {
      console.error("Failed to load post:", error);
    }
  );
}

watchAuth((user) => {
  currentUser = user;
  currentUserProfile = null;
  currentUserStarBalance = 0;

  if (typeof unsubCurrentUserDoc === "function") {
    unsubCurrentUserDoc();
    unsubCurrentUserDoc = null;
  }

  if (user) {
    unsubCurrentUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
      const data = snap.exists() ? snap.data() || {} : null;
      const rawStarBal = data ? Number(data.starBalance ?? data.stars ?? 0) : 0;
      currentUserStarBalance =
        Number.isFinite(rawStarBal) && rawStarBal > 0 ? Math.floor(rawStarBal) : 0;
      currentUserProfile = data
        ? {
            name: data.name || data.displayName || "",
            photo: data.photo || data.photoURL || "",
            verified: hasGoldTick(data)
          }
        : null;
      if (currentPost) {
        renderPostDetail(currentPost);
        renderComments(currentPost);
        if (starPopupState && !starPopupState.sending) {
          const postOwnerId = String(currentPost?.authorId || "").trim();
          if (postOwnerId && postOwnerId === user.uid) {
            starPopupState = { mode: "own-post", sending: false };
          } else if (currentUserStarBalance <= 0) {
            starPopupState = { ...starPopupState, mode: "no-stars" };
          }
          renderStarPopupModal(currentPost);
        }
      }
    });
    bindFollowingListener(user.uid);
  } else {
    bindFollowingListener(null);
  }

  if (currentPost) {
    syncPostUsers(currentPost);
    recordUniqueViewIfNeeded(currentPost);
    renderPostDetail(currentPost);
    renderComments(currentPost);
  }
});
import "./notif-badge.js";
import "./notif-alert.js";