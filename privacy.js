import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerUserName = document.getElementById("headerUserName");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

let unsubCurrentUserDoc = null;
let isHandlingBlockedAccount = false;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function applyHeaderUserDisplay(user, docData) {
  const displayName =
    docData?.name ||
    docData?.displayName ||
    user?.displayName ||
    user?.email?.split("@")[0] ||
    "Member";
  const photo = docData?.photo || docData?.photoURL || user?.photoURL || "";

  if (headerUserName) {
    headerUserName.textContent = displayName;
    headerUserName.classList.add("hidden");
  }

  if (headerAvatar) {
    if (photo) {
      headerAvatar.src = photo;
      headerAvatar.alt = `${displayName} avatar`;
      headerAvatar.classList.remove("hidden");
      if (headerProfileFallbackIcon) {
        headerProfileFallbackIcon.classList.add("hidden");
      }
    } else {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
      if (headerProfileFallbackIcon) {
        headerProfileFallbackIcon.classList.remove("hidden");
      }
    }
  }
}
function updateAuthUI(user) {
  if (isHandlingBlockedAccount) return;

  if (typeof unsubCurrentUserDoc === "function") {
    unsubCurrentUserDoc();
    unsubCurrentUserDoc = null;
  }

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    applyHeaderUserDisplay(user, null);

    unsubCurrentUserDoc = onSnapshot(
      doc(db, "users", user.uid),
      (snap) => {
        const data = snap.exists() ? snap.data() || {} : null;
        const modState = getAccountModerationState(data);
        if (modState.isBlocked) {
          enforceBlockedUserLogout(modState);
          return;
        }
        applyHeaderUserDisplay(user, data);
      },
      (err) => {
        console.error("Error syncing user profile on privacy page:", err);
      }
    );
  } else {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");

    if (headerUserName) {
      headerUserName.textContent = "";
      headerUserName.classList.add("hidden");
    }
    if (headerAvatar) {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
    }
    if (headerProfileFallbackIcon) {
      headerProfileFallbackIcon.classList.remove("hidden");
    }
  }
}

drawerLogoutBtn?.addEventListener("click", async () => {
  try {
    if (typeof unsubCurrentUserDoc === "function") {
      unsubCurrentUserDoc();
      unsubCurrentUserDoc = null;
    }
    await logoutUser();
  } catch (err) {
    console.error("Logout failed:", err);
  }
  window.location.href = "login.html";
});

watchAuth(updateAuthUI);
import "./notif-badge.js";
import "./notif-alert.js";
