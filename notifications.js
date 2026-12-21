import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");
const unreadCountBadge = document.getElementById("unreadCountBadge");
const markAllReadBtn = document.getElementById("markAllReadBtn");
const notificationsList = document.getElementById("notificationsList");
const filterButtons = document.querySelectorAll("[data-filter]");

let currentUser = null;
let unsubCurrentUserDoc = null;
let unsubNotifications = null;
let allNotifications = [];
let activeFilter = "all";
let hasInitializedNotifStream = false;
let audioCtx = null;
let bannerHideTimer = null;

const actorProfilesMap = new Map();
const actorProfileUnsubs = new Map();

function unlockAudioContext() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  } catch (_) {}
}

window.addEventListener("pointerdown", unlockAudioContext, { passive: true });
window.addEventListener("keydown", unlockAudioContext, { passive: true });

function playNotificationChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(987.77, now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start(now);
    osc.stop(now + 0.3);
  } catch (_) {}
}

function ensureFloatingBannerStyles() {
  if (document.getElementById("pgFloatingNotifStyles")) return;
  const style = document.createElement("style");
  style.id = "pgFloatingNotifStyles";
  style.textContent = `
    .pg-floating-notif-banner {
      position: fixed;
      top: 14px;
      left: 50%;
      transform: translate(-50%, -140%);
      width: calc(100% - 24px);
      max-width: 440px;
      z-index: 9999;
      background: linear-gradient(150deg, rgba(31, 30, 44, 0.98), rgba(16, 16, 24, 0.99));
      border: 1px solid rgba(245, 176, 65, 0.45);
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.28s ease;
      opacity: 0;
      pointer-events: auto;
    }
    .pg-floating-notif-banner.show {
      transform: translate(-50%, 0);
      opacity: 1;
    }
    .pg-floating-notif-link {
      display: flex;
      align-items: center;
      gap: 10px;
      text-decoration: none;
      color: inherit;
      flex: 1;
      min-width: 0;
    }
    .pg-floating-notif-icon {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      background: rgba(245, 176, 65, 0.16);
      color: var(--gold, #f5b041);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-size: 0.92rem;
    }
    .pg-floating-notif-body {
      min-width: 0;
      flex: 1;
    }
    .pg-floating-notif-title {
      font-size: 0.82rem;
      font-weight: 800;
      color: var(--text-main, #f9fafb);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pg-floating-notif-text {
      font-size: 0.77rem;
      color: var(--text-muted, #9ca3af);
      line-height: 1.35;
      margin-top: 2px;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .pg-floating-notif-close {
      background: transparent;
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: var(--text-muted, #9ca3af);
      width: 28px;
      height: 28px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .pg-floating-notif-close:hover {
      color: var(--text-main, #f9fafb);
      border-color: rgba(245, 176, 65, 0.45);
    }
  `;
  document.head.appendChild(style);
}

function dismissFloatingBanner() {
  if (bannerHideTimer) {
    clearTimeout(bannerHideTimer);
    bannerHideTimer = null;
  }
  const existing = document.getElementById("pgFloatingNotifBanner");
  if (!existing) return;
  existing.classList.remove("show");
  setTimeout(() => {
    existing.remove();
  }, 280);
}

function navigateToNotification(href, notifId = "", markSeen = false) {
  const safeHref = String(href || "").trim();
  if (!safeHref) return;
  if (markSeen && notifId) {
    markNotificationAsSeen(notifId);
  }
  dismissFloatingBanner();
  window.location.assign(safeHref);
}

function showFloatingNotificationBanner(notif) {
  if (!notif || typeof document === "undefined") return;
  ensureFloatingBannerStyles();
  dismissFloatingBanner();

  const { name: actorName } = getResolvedActor(notif);
  const message = getNotificationMessage(notif);
  const href = getNotificationTargetUrl(notif);
  const iconClass = getTypeIconClass(notif.type || "");
  const notifId = notif.id || "";

  const banner = document.createElement("div");
  banner.id = "pgFloatingNotifBanner";
  banner.className = "pg-floating-notif-banner";
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");

  banner.innerHTML = `
    <a href="${escapeHTML(href)}" class="pg-floating-notif-link">
      <span class="pg-floating-notif-icon"><i class="${escapeHTML(iconClass)}"></i></span>
      <span class="pg-floating-notif-body">
        <span class="pg-floating-notif-title">${escapeHTML(actorName)}</span>
        <span class="pg-floating-notif-text">${escapeHTML(message)}</span>
      </span>
    </a>
    <button type="button" class="pg-floating-notif-close" aria-label="Dismiss notification">
      <i class="fa-solid fa-xmark"></i>
    </button>
  `;

  banner.querySelector(".pg-floating-notif-close")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dismissFloatingBanner();
  });

  banner.querySelector(".pg-floating-notif-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    navigateToNotification(href, notifId, !notif.read);
  });

  document.body.appendChild(banner);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      banner.classList.add("show");
    });
  });

  bannerHideTimer = setTimeout(() => {
    dismissFloatingBanner();
  }, 3500);
}

function syncNavNotificationBadges(unreadTotal) {
  const count = Math.max(0, Number(unreadTotal) || 0);
  const label = count > 99 ? "99+" : String(count);

  const byId = document.getElementById("notifBadgeCount");
  if (byId) {
    byId.textContent = label;
    byId.classList.toggle("hidden", count === 0);
  }

  document.querySelectorAll('[href="notifications.html"]').forEach((link) => {
    let badge = link.querySelector(".notif-nav-badge");
    if (!badge && count > 0) {
      badge = document.createElement("span");
      badge.className = "notif-nav-badge";
      link.appendChild(badge);
    }
    if (badge) {
      badge.textContent = label;
      badge.classList.toggle("hidden", count === 0);
    }
  });
}

function syncActorProfiles(items) {
  const neededUids = new Set(
    (items || [])
      .map((n) => n.actorId || n.fromUid || n.senderId)
      .filter((uid) => typeof uid === "string" && uid.trim().length > 0)
  );

  for (const [uid, unsub] of actorProfileUnsubs.entries()) {
    if (!neededUids.has(uid)) {
      if (typeof unsub === "function") unsub();
      actorProfileUnsubs.delete(uid);
      actorProfilesMap.delete(uid);
    }
  }

  neededUids.forEach((uid) => {
    if (actorProfileUnsubs.has(uid)) return;
    const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        actorProfilesMap.set(uid, {
          name: data.name || data.displayName || "",
          photo: data.photo || data.photoURL || ""
        });
      } else {
        actorProfilesMap.delete(uid);
      }
      renderNotifications();
    });
    actorProfileUnsubs.set(uid, unsub);
  });
}

function isVerificationNotification(type = "") {
  const t = String(type || "").toLowerCase();
  return t.includes("verif") || t.includes("badge") || t.includes("tick");
}

function getResolvedActor(notif) {
  const uid = notif?.actorId || notif?.fromUid || notif?.senderId || "";
  const live = uid ? actorProfilesMap.get(uid) : null;
  const type = (notif?.type || "").toLowerCase();
  const fallbackName = isVerificationNotification(type)
    ? "Prompt Ghor Verification"
    : type.includes("report") || type.includes("post_removed")
      ? "Prompt Ghor Admin"
      : type.includes("star_order") || type.includes("star_")
        ? "Star System"
        : type.includes("topup") || type.includes("withdraw") || type.includes("wallet")
          ? "Wallet System"
          : "Member";

  const name =
    live?.name ||
    notif?.actorName ||
    notif?.senderName ||
    notif?.fromName ||
    fallbackName;
  const photo =
    live?.photo ||
    notif?.actorPhoto ||
    notif?.senderPhoto ||
    notif?.fromPhoto ||
    "";
  return { uid, name, photo };
}

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getTimestampMs(value) {
  if (!value) return 0;
  if (typeof value?.toMillis === "function") {
    return value.toMillis() || 0;
  }
  if (typeof value?.toDate === "function") {
    return value.toDate().getTime() || 0;
  }
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatTime(value) {
  const ms = getTimestampMs(value);
  if (!ms) return "Just now";
  const date = new Date(ms);
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}
function getNotificationTargetUrl(notif) {
  const explicitUrl = String(notif?.link || notif?.targetUrl || notif?.url || "").trim();
  if (explicitUrl) {
    return explicitUrl;
  }
  const type = (notif?.type || "").toLowerCase();
  if (isVerificationNotification(type)) {
    return "verification.html";
  }
  if (type.includes("topup")) {
    return "topup-history.html";
  }
  if (type.includes("withdraw") || type.includes("wallet")) {
    return "wallet.html";
  }
  if (
    type.includes("star_order") ||
    type.includes("star_purchase") ||
    type.includes("star-purchase") ||
    type.includes("buy_star")
  ) {
    return "star-history.html";
  }
  if (type.includes("report") || type.includes("post_removed")) {
    return "index.html";
  }
  if (notif?.postId) {
    return `comment.html?id=${encodeURIComponent(notif.postId)}`;
  }
  const actorUid = notif?.actorId || notif?.fromUid || notif?.senderId;
  if (actorUid) {
    return `profile.html?uid=${encodeURIComponent(actorUid)}`;
  }
  return "index.html";
}

function getNotificationMessage(notif) {
  if (notif?.message) {
    return notif.message;
  }

  const type = (notif?.type || "").toLowerCase();
  const titleText = notif?.postTitle ? ` "${notif.postTitle}"` : " your prompt";
  const usdText =
    Number(notif?.usdAmount) > 0 ? ` ($${Number(notif.usdAmount).toFixed(2)})` : "";
  const bdtText =
    Number(notif?.bdtAmount) > 0 ? ` / ${Number(notif.bdtAmount).toLocaleString("en-US")} BDT` : "";
  const reasonText = notif?.rejectReason ? ` Reason: ${notif.rejectReason}` : "";

  if (
    type.includes("verification_approved") ||
    type.includes("badge_approved") ||
    type.includes("tick_approved")
  ) {
    const planLabel = notif?.planLabel ? ` (${notif.planLabel})` : " for 1 month (30 days)";
    return `approved your Gold Tick verification badge${planLabel}.`;
  }
  if (
    type.includes("verification_rejected") ||
    type.includes("badge_rejected") ||
    type.includes("tick_rejected")
  ) {
    return `rejected your Gold Tick verification request.${reasonText}`;
  }
  if (isVerificationNotification(type)) {
    return `updated your verification badge request.`;
  }

  if (type.includes("post_removed")) {
    return `removed${titleText} following a moderation review.`;
  }
  if (type.includes("report_resolved")) {
    return `reviewed your report on${titleText} and took action.`;
  }

  if (type.includes("topup_approved") || type === "topup-approved") {
    return `approved your top-up request${usdText}${bdtText}.`;
  }
  if (type.includes("topup_rejected") || type === "topup-rejected") {
    return `rejected your top-up request${usdText}.${reasonText}`;
  }
  if (type.includes("topup")) {
    return `updated your top-up request${usdText}.`;
  }

  if (type.includes("withdraw_approved") || type === "withdraw-approved") {
    return `approved your withdrawal request${usdText}${bdtText}.`;
  }
  if (type.includes("withdraw_rejected") || type === "withdraw-rejected") {
    return `rejected your withdrawal request${usdText}.${reasonText}`;
  }
  if (type.includes("withdraw")) {
    return `updated your withdrawal request${usdText}.`;
  }

  if (type.includes("star_order_approved")) {
    const starNum = Number(notif?.starsAdded || notif?.starAmount || notif?.stars) || 0;
    return `approved your star order (+${starNum.toLocaleString("en-US")} Stars).`;
  }
  if (type.includes("star_order_rejected")) {
    return `rejected your star order.${reasonText}`;
  }

  if (type.includes("star_purchase") || type.includes("star-purchase") || type.includes("buy_star")) {
    const starNum = Number(notif?.starAmount || notif?.stars) || 0;
    return `completed your purchase of ⭐ ${starNum} star${starNum === 1 ? "" : "s"}${usdText}.`;
  }

  if (type.includes("star")) {
    const starNum = Number(notif?.starAmount) || 0;
    const cents = Number(notif?.centValue) || starNum;
    const starUsdText = cents > 0 ? ` ($${(cents / 100).toFixed(2)})` : "";
    const starLabel = starNum > 0 ? `⭐ ${starNum}` : "⭐";
    return `sent you ${starLabel}${starUsdText} on${titleText}.`;
  }
  if (type.includes("comment")) {
    return `commented on${titleText}.`;
  }
  if (type.includes("follow")) {
    return `started following you.`;
  }
  if (type.includes("react") || type.includes("like")) {
    const emoji = notif?.emoji ? ` (${notif.emoji})` : "";
    return `reacted${emoji} to${titleText}.`;
  }
  return `interacted with${titleText}.`;
}

function getTypeIconClass(type = "") {
  const t = type.toLowerCase();
  if (isVerificationNotification(t)) return "fa-solid fa-certificate";
  if (t.includes("report") || t.includes("post_removed")) return "fa-solid fa-shield-halved";
  if (t.includes("star")) return "fa-solid fa-star";
  if (t.includes("topup") || t.includes("withdraw") || t.includes("wallet")) {
    return "fa-solid fa-wallet";
  }
  if (t.includes("comment")) return "fa-regular fa-comment";
  if (t.includes("follow")) return "fa-solid fa-user-plus";
  return "fa-regular fa-face-smile";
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

function bindNotificationsListener(uid) {
  if (unsubNotifications) {
    unsubNotifications();
    unsubNotifications = null;
  }
  hasInitializedNotifStream = false;
  allNotifications = [];
  syncNavNotificationBadges(0);

  if (!uid) {
    renderNotifications();
    return;
  }

  const notifCol = collection(db, "users", uid, "notifications");

  unsubNotifications = onSnapshot(
    notifCol,
    (snap) => {
      allNotifications = snap.docs
        .map((d) => ({
          id: d.id,
          ...d.data()
        }))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));

      if (hasInitializedNotifStream) {
        const addedUnread = snap
          .docChanges()
          .filter((ch) => ch.type === "added")
          .map((ch) => ({ id: ch.doc.id, ...(ch.doc.data() || {}) }))
          .filter((item) => !item.read)
          .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));

        if (addedUnread.length > 0) {
          playNotificationChime();
          showFloatingNotificationBanner(addedUnread[0]);
        }
      } else {
        hasInitializedNotifStream = true;
      }

      const unreadTotal = allNotifications.filter((n) => !n.read).length;
      syncNavNotificationBadges(unreadTotal);
      syncActorProfiles(allNotifications);
      renderNotifications();
    },
    (error) => {
      console.error("Failed to load notifications:", error);
      syncNavNotificationBadges(0);
      if (unreadCountBadge) unreadCountBadge.textContent = "";
      if (notificationsList) {
        notificationsList.innerHTML = `
          <div class="empty-box">
            <i class="fa-solid fa-circle-exclamation"></i>
            <h3>Unable to load notifications</h3>
            <p>${escapeHTML(error?.message || "Please check your connection or permissions.")}</p>
          </div>
        `;
      }
    }
  );
}

function updateAuthUI(user) {
  currentUser = user;

  if (typeof unsubCurrentUserDoc === "function") {
    unsubCurrentUserDoc();
    unsubCurrentUserDoc = null;
  }

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    applyHeaderUserDisplay(user, null);

    unsubCurrentUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
      applyHeaderUserDisplay(user, snap.exists() ? snap.data() : null);
    });

    bindNotificationsListener(user.uid);
  } else {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    if (headerAvatar) {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
    }
    headerProfileFallbackIcon?.classList.remove("hidden");
    bindNotificationsListener(null);
  }
}

function ensureClearAllButton() {
  if (!markAllReadBtn || !markAllReadBtn.parentElement) return null;
  let clearBtn = document.getElementById("clearAllNotifsBtn");
  if (!clearBtn) {
    clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.id = "clearAllNotifsBtn";
    clearBtn.className = "btn-outline";
    clearBtn.innerHTML = `<i class="fa-regular fa-trash-can"></i><span>Clear all</span>`;
    clearBtn.addEventListener("click", async () => {
      if (!currentUser || allNotifications.length === 0) return;
      const batch = writeBatch(db);
      allNotifications.forEach((n) => {
        const ref = doc(db, "users", currentUser.uid, "notifications", n.id);
        batch.delete(ref);
      });
      await batch.commit().catch((err) => console.error("Clear all notifications failed:", err));
    });
    markAllReadBtn.insertAdjacentElement("afterend", clearBtn);
  }
  return clearBtn;
}

function markNotificationAsSeen(nid) {
  if (!currentUser || !nid) return Promise.resolve();
  const target = allNotifications.find((n) => n.id === nid);
  if (!target || target.read) return Promise.resolve();

  target.read = true;
  const remainingUnread = allNotifications.filter((n) => !n.read).length;
  syncNavNotificationBadges(remainingUnread);
  if (unreadCountBadge) {
    unreadCountBadge.textContent =
      remainingUnread > 0
        ? `${remainingUnread} unread`
        : allNotifications.length > 0
          ? "All caught up"
          : "";
  }

  return updateDoc(doc(db, "users", currentUser.uid, "notifications", nid), {
    read: true,
    seenAt: Date.now()
  }).catch(() => {});
}

function renderNotifications() {
  if (!notificationsList) return;

  const clearBtn = ensureClearAllButton();

  if (!currentUser) {
    syncNavNotificationBadges(0);
    if (unreadCountBadge) unreadCountBadge.textContent = "";
    if (clearBtn) clearBtn.classList.add("hidden");
    notificationsList.innerHTML = `
      <div class="empty-box">
        <i class="fa-regular fa-bell"></i>
        <h3>Sign in to see notifications</h3>
        <p>Log in to view reactions, comments, stars, verifications, and new followers.</p>
        <div style="margin-top:14px;">
          <a href="login.html" class="btn-gold">Log In</a>
        </div>
      </div>
    `;
    return;
  }

  const unreadTotal = allNotifications.filter((n) => !n.read).length;
  syncNavNotificationBadges(unreadTotal);

  if (clearBtn) {
    clearBtn.classList.toggle("hidden", allNotifications.length === 0);
  }

  if (unreadCountBadge) {
    unreadCountBadge.textContent =
      unreadTotal > 0 ? `${unreadTotal} unread` : allNotifications.length > 0 ? "All caught up" : "";
  }

  const filtered = allNotifications.filter((n) => {
    const t = (n.type || "").toLowerCase();
    if (activeFilter === "verification") return isVerificationNotification(t);
    if (activeFilter === "star") return t.includes("star");
    if (activeFilter === "reaction") return t.includes("react") || t.includes("like");
    if (activeFilter === "comment") return t.includes("comment");
    if (activeFilter === "follow") return t.includes("follow");
    return true;
  });

  if (filtered.length === 0) {
    notificationsList.innerHTML = `
      <div class="empty-box">
        <i class="fa-regular fa-bell"></i>
        <h3>No notifications here</h3>
        <p>When someone reacts, comments, sends stars, updates verification, or follows you, updates will appear here.</p>
      </div>
    `;
    return;
  }

  notificationsList.innerHTML = filtered
    .map((notif) => {
      const { name: actorName, photo: actorPhoto } = getResolvedActor(notif);
      const initial = actorName.trim().charAt(0).toUpperCase() || "M";
      const avatarInner = actorPhoto
        ? `<img src="${escapeHTML(actorPhoto)}" alt="${escapeHTML(actorName)}" />`
        : escapeHTML(initial);

      const href = getNotificationTargetUrl(notif);
      const message = getNotificationMessage(notif);
      const iconClass = getTypeIconClass(notif.type || "");
      const isUnread = !notif.read;

      return `
        <div class="notif-card ${isUnread ? "unread" : ""}" data-notif-id="${escapeHTML(notif.id)}" data-notif-href="${escapeHTML(href)}">
          <a
            href="${escapeHTML(href)}"
            class="notif-left"
            data-open-notif="${escapeHTML(notif.id)}"
          >
            <div class="notif-avatar-wrap">
              <div class="post-avatar">${avatarInner}</div>
              <span class="notif-type-badge"><i class="${iconClass}"></i></span>
            </div>
            <div class="notif-body">
              <div class="notif-text">
                <span class="notif-actor">${escapeHTML(actorName)}</span>
                <span>${escapeHTML(message)}</span>
              </div>
              <div class="notif-meta-row">
                <span>${escapeHTML(formatTime(notif.createdAt))}</span>
              </div>
            </div>
          </a>

          <div class="post-right-meta">
            ${isUnread ? `<span class="notif-dot" title="Unread"></span>` : ""}
            <button
              type="button"
              class="btn-icon"
              data-delete-notif="${escapeHTML(notif.id)}"
              title="Delete notification"
              aria-label="Delete notification"
            >
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    activeFilter = btn.dataset.filter || "all";
    filterButtons.forEach((b) => b.classList.toggle("active", b === btn));
    renderNotifications();
  });
});

markAllReadBtn?.addEventListener("click", async () => {
  if (!currentUser) return;
  const unreadItems = allNotifications.filter((n) => !n.read);
  if (unreadItems.length === 0) return;

  const batch = writeBatch(db);
  unreadItems.forEach((n) => {
    const ref = doc(db, "users", currentUser.uid, "notifications", n.id);
    batch.update(ref, { read: true, seenAt: Date.now() });
  });
  await batch.commit().catch((err) => console.error("Mark all read failed:", err));
});

notificationsList?.addEventListener("click", async (e) => {
  if (!currentUser) return;

  const delBtn = e.target.closest("[data-delete-notif]");
  if (delBtn) {
    e.preventDefault();
    e.stopPropagation();
    const nid = delBtn.dataset.deleteNotif;
    if (!nid) return;
    await deleteDoc(doc(db, "users", currentUser.uid, "notifications", nid)).catch((err) => {
      console.error("Delete notification failed:", err);
    });
    return;
  }

  const openLink = e.target.closest("[data-open-notif]");
  if (openLink) {
    e.preventDefault();
    const nid = openLink.dataset.openNotif || "";
    const href = openLink.getAttribute("href") || "";
    const target = allNotifications.find((n) => n.id === nid);
    navigateToNotification(href, nid, Boolean(target && !target.read));
    return;
  }

  const card = e.target.closest("[data-notif-id]");
  if (card) {
    const nid = card.dataset.notifId || "";
    const target = allNotifications.find((n) => n.id === nid);
    const href = card.dataset.notifHref || (target ? getNotificationTargetUrl(target) : "");
    navigateToNotification(href, nid, Boolean(target && !target.read));
  }
});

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

watchAuth(updateAuthUI);
import "./notif-badge.js";
import "./notif-alert.js";
