import { watchAuth } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  onSnapshot,
  doc,
  updateDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

if (!window.__pgNotifAlertInitialized) {
  window.__pgNotifAlertInitialized = true;
  window.__pgLastAlertedNotifId = window.__pgLastAlertedNotifId || "";

  let currentUid = "";
  let unsubNotifs = null;
  let hasInitializedStream = false;
  let audioCtx = null;
  let bannerHideTimer = null;

  function unlockAudio() {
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

  window.addEventListener("pointerdown", unlockAudio, { passive: true });
  window.addEventListener("keydown", unlockAudio, { passive: true });

  function playAlertSound() {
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
    if (typeof value?.toMillis === "function") return value.toMillis() || 0;
    if (typeof value?.toDate === "function") return value.toDate().getTime() || 0;
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  function isVerificationNotif(type = "") {
    const t = String(type || "").toLowerCase();
    return t.includes("verif") || t.includes("badge") || t.includes("tick");
  }

  function isUnreadNotif(item = {}) {
    if (!item || typeof item !== "object") return false;
    if (item.read === true) return false;
    if (Number(item.seenAt) > 0 && item.read !== false) return false;
    return true;
  }

  function resolveActorName(notif = {}) {
    const type = String(notif.type || "").toLowerCase();
    const fallback = isVerificationNotif(type)
      ? "Prompt Ghor Verification"
      : type.includes("report") || type.includes("post_removed")
        ? "Prompt Ghor Admin"
        : type.includes("star_order") || type.includes("star_")
          ? "Star System"
          : type.includes("topup") || type.includes("withdraw") || type.includes("wallet")
            ? "Wallet System"
            : "Member";
    return (
      notif.actorName ||
      notif.senderName ||
      notif.fromName ||
      fallback
    );
  }

  function resolveTargetUrl(notif = {}) {
    const explicit = String(notif.link || notif.targetUrl || notif.url || "").trim();
    if (explicit) return explicit;
    const type = String(notif.type || "").toLowerCase();
    if (isVerificationNotif(type)) return "verification.html";
    if (type.includes("topup")) return "topup-history.html";
    if (type.includes("withdraw") || type.includes("wallet")) return "wallet.html";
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
    if (notif.postId) return `comment.html?id=${encodeURIComponent(notif.postId)}`;
    const actorUid = notif.actorId || notif.fromUid || notif.senderId;
    if (actorUid) return `profile.html?uid=${encodeURIComponent(actorUid)}`;
    return "index.html";
  }

  function resolveMessage(notif = {}) {
    if (notif.message) return notif.message;

    const type = String(notif.type || "").toLowerCase();
    const titleText = notif.postTitle ? ` "${notif.postTitle}"` : " your prompt";
    const usdText =
      Number(notif.usdAmount) > 0 ? ` ($${Number(notif.usdAmount).toFixed(2)})` : "";
    const bdtText =
      Number(notif.bdtAmount) > 0
        ? ` / ${Number(notif.bdtAmount).toLocaleString("en-US")} BDT`
        : "";
    const reasonText = notif.rejectReason ? ` Reason: ${notif.rejectReason}` : "";

    if (
      type.includes("verification_approved") ||
      type.includes("badge_approved") ||
      type.includes("tick_approved")
    ) {
      const planLabel = notif.planLabel ? ` (${notif.planLabel})` : " for 1 month (30 days)";
      return `approved your Gold Tick verification badge${planLabel}.`;
    }
    if (
      type.includes("verification_rejected") ||
      type.includes("badge_rejected") ||
      type.includes("tick_rejected")
    ) {
      return `rejected your Gold Tick verification request.${reasonText}`;
    }
    if (isVerificationNotif(type)) {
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
      const starNum = Number(notif.starsAdded || notif.starAmount || notif.stars) || 0;
      return `approved your star order (+${starNum.toLocaleString("en-US")} Stars).`;
    }
    if (type.includes("star_order_rejected")) {
      return `rejected your star order.${reasonText}`;
    }
    if (type.includes("star_purchase") || type.includes("star-purchase") || type.includes("buy_star")) {
      const starNum = Number(notif.starAmount || notif.stars) || 0;
      return `completed your purchase of ⭐ ${starNum} star${starNum === 1 ? "" : "s"}${usdText}.`;
    }
    if (type.includes("star")) {
      const starNum = Number(notif.starAmount) || 0;
      const cents = Number(notif.centValue) || starNum;
      const starUsd = cents > 0 ? ` ($${(cents / 100).toFixed(2)})` : "";
      const starLabel = starNum > 0 ? `⭐ ${starNum}` : "⭐";
      return `sent you ${starLabel}${starUsd} on${titleText}.`;
    }
    if (type.includes("comment")) return `commented on${titleText}.`;
    if (type.includes("follow")) return `started following you.`;
    if (type.includes("react") || type.includes("like")) {
      const emoji = notif.emoji ? ` (${notif.emoji})` : "";
      return `reacted${emoji} to${titleText}.`;
    }
    return `interacted with${titleText}.`;
  }

  function resolveIconClass(type = "") {
    const t = String(type).toLowerCase();
    if (isVerificationNotif(t)) return "fa-solid fa-certificate";
    if (t.includes("report") || t.includes("post_removed")) return "fa-solid fa-shield-halved";
    if (t.includes("star")) return "fa-solid fa-star";
    if (t.includes("topup") || t.includes("withdraw") || t.includes("wallet")) {
      return "fa-solid fa-wallet";
    }
    if (t.includes("comment")) return "fa-regular fa-comment";
    if (t.includes("follow")) return "fa-solid fa-user-plus";
    return "fa-regular fa-face-smile";
  }

  function ensureBannerStyles() {
    if (document.getElementById("pgGlobalNotifBannerStyle")) return;
    const style = document.createElement("style");
    style.id = "pgGlobalNotifBannerStyle";
    style.textContent = `
      .pg-global-notif-banner {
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
      .pg-global-notif-banner.show {
        transform: translate(-50%, 0);
        opacity: 1;
      }
      .pg-global-notif-link {
        display: flex;
        align-items: center;
        gap: 10px;
        text-decoration: none;
        color: inherit;
        flex: 1;
        min-width: 0;
      }
      .pg-global-notif-icon {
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
      .pg-global-notif-body {
        min-width: 0;
        flex: 1;
      }
      .pg-global-notif-title {
        font-size: 0.82rem;
        font-weight: 800;
        color: var(--text-main, #f9fafb);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pg-global-notif-text {
        font-size: 0.77rem;
        color: var(--text-muted, #9ca3af);
        line-height: 1.35;
        margin-top: 2px;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .pg-global-notif-close {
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
    `;
    document.head.appendChild(style);
  }

  function hideBanner() {
    if (bannerHideTimer) {
      clearTimeout(bannerHideTimer);
      bannerHideTimer = null;
    }
    const existing = document.getElementById("pgGlobalNotifBanner");
    if (!existing) return;
    existing.classList.remove("show");
    setTimeout(() => {
      existing.remove();
    }, 280);
  }

  async function markSeenIfNeeded(notifId) {
    if (!currentUid || !notifId) return;
    try {
      await updateDoc(doc(db, "users", currentUid, "notifications", notifId), {
        read: true,
        seenAt: Date.now()
      });
    } catch (_) {}
  }

  function showBanner(notif) {
    if (!notif || typeof document === "undefined") return;
    ensureBannerStyles();
    hideBanner();

    const actor = resolveActorName(notif);
    const message = resolveMessage(notif);
    const href = resolveTargetUrl(notif);
    const iconClass = resolveIconClass(notif.type || "");
    const notifId = notif.id || "";

    const banner = document.createElement("div");
    banner.id = "pgGlobalNotifBanner";
    banner.className = "pg-global-notif-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");

    banner.innerHTML = `
      <a href="${escapeHTML(href)}" class="pg-global-notif-link">
        <span class="pg-global-notif-icon"><i class="${escapeHTML(iconClass)}"></i></span>
        <span class="pg-global-notif-body">
          <span class="pg-global-notif-title">${escapeHTML(actor)}</span>
          <span class="pg-global-notif-text">${escapeHTML(message)}</span>
        </span>
      </a>
      <button type="button" class="pg-global-notif-close" aria-label="Close alert">
        <i class="fa-solid fa-xmark"></i>
      </button>
    `;

    banner.querySelector(".pg-global-notif-close")?.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideBanner();
    });

    banner.querySelector(".pg-global-notif-link")?.addEventListener("click", async (e) => {
      if (!notifId || !isUnreadNotif(notif)) return;
      e.preventDefault();
      await markSeenIfNeeded(notifId);
      hideBanner();
      window.location.href = href;
    });

    document.body.appendChild(banner);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        banner.classList.add("show");
      });
    });

    bannerHideTimer = setTimeout(() => {
      hideBanner();
    }, 3500);
  }

  function startListening(uid) {
    if (typeof unsubNotifs === "function") {
      unsubNotifs();
      unsubNotifs = null;
    }
    hasInitializedStream = false;

    if (!uid) return;

    const notifCol = collection(db, "users", uid, "notifications");
    unsubNotifs = onSnapshot(
      notifCol,
      (snap) => {
        if (!hasInitializedStream) {
          hasInitializedStream = true;
          return;
        }

        const newlyAddedUnread = snap
          .docChanges()
          .filter((ch) => ch.type === "added")
          .map((ch) => ({ id: ch.doc.id, ...(ch.doc.data() || {}) }))
          .filter((item) => isUnreadNotif(item) && item.id !== window.__pgLastAlertedNotifId)
          .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));

        if (newlyAddedUnread.length > 0) {
          const latest = newlyAddedUnread[0];
          window.__pgLastAlertedNotifId = latest.id;
          playAlertSound();
          showBanner(latest);
        }
      },
      () => {}
    );
  }

  watchAuth((user) => {
    currentUid = user?.uid || "";
    startListening(currentUid);
  });
}
