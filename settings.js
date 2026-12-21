import { watchAuth, logoutUser } from "./auth.js";
import { auth, db } from "./firebase-config.js";
import { sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  onSnapshot,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOCAL_PREFS_KEY = "promptghor_settings_v2";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const settingsAccountSub = document.getElementById("settingsAccountSub");
const resetEmailHint = document.getElementById("resetEmailHint");
const sendResetLinkBtn = document.getElementById("sendResetLinkBtn");

const prefFeedOrder = document.getElementById("prefFeedOrder");
const prefInstantCopy = document.getElementById("prefInstantCopy");
const prefHideBookmarkTag = document.getElementById("prefHideBookmarkTag");
const prefQuickGiftStars = document.getElementById("prefQuickGiftStars");
const restoreDefaultsBtn = document.getElementById("restoreDefaultsBtn");
const saveSettingsBtn = document.getElementById("saveSettingsBtn");
const settingsStatusMsg = document.getElementById("settingsStatusMsg");

const resetPopupModal = document.getElementById("resetPopupModal");
const resetPopupIcon = document.getElementById("resetPopupIcon");
const resetPopupIconEl = document.getElementById("resetPopupIconEl");
const resetPopupTitle = document.getElementById("resetPopupTitle");
const resetPopupText = document.getElementById("resetPopupText");
const closeResetPopupBtn = document.getElementById("closeResetPopupBtn");

const DEFAULT_PREFS = {
  feedOrder: "latest",
  instantCopy: true,
  hideBookmarkTag: false,
  quickGiftStars: "10"
};

let currentUser = null;
let unsubUserDoc = null;

function setStatus(msg = "", type = "") {
  if (!settingsStatusMsg) return;
  settingsStatusMsg.textContent = msg;
  settingsStatusMsg.className = "settings-status-msg";
  if (type) settingsStatusMsg.classList.add(type);
}

function showResetPopup({ title = "Reset Link Sent", message = "", isError = false }) {
  if (!resetPopupModal) return;
  if (resetPopupTitle) resetPopupTitle.textContent = title;
  if (resetPopupText) resetPopupText.textContent = message;

  if (resetPopupIcon) {
    resetPopupIcon.classList.toggle("is-error", isError);
  }
  if (resetPopupIconEl) {
    resetPopupIconEl.className = isError
      ? "fa-solid fa-triangle-exclamation"
      : "fa-solid fa-envelope-circle-check";
  }

  resetPopupModal.classList.remove("hidden");
}

function hideResetPopup() {
  resetPopupModal?.classList.add("hidden");
}

closeResetPopupBtn?.addEventListener("click", hideResetPopup);
resetPopupModal?.addEventListener("click", (e) => {
  if (e.target === resetPopupModal) hideResetPopup();
});

function readLocalPrefs() {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) || {}) };
  } catch (_) {
    return { ...DEFAULT_PREFS };
  }
}

function writeLocalPrefs(prefs = {}) {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, ...prefs }));
  } catch (_) {}
}

function applyPrefsToForm(prefs = {}) {
  const merged = { ...DEFAULT_PREFS, ...prefs };
  if (prefFeedOrder) prefFeedOrder.value = merged.feedOrder || "latest";
  if (prefInstantCopy) prefInstantCopy.checked = Boolean(merged.instantCopy);
  if (prefHideBookmarkTag) prefHideBookmarkTag.checked = Boolean(merged.hideBookmarkTag);
  if (prefQuickGiftStars) prefQuickGiftStars.value = String(merged.quickGiftStars || "10");
}

function collectPrefsFromForm() {
  return {
    feedOrder: prefFeedOrder?.value || "latest",
    instantCopy: Boolean(prefInstantCopy?.checked),
    hideBookmarkTag: Boolean(prefHideBookmarkTag?.checked),
    quickGiftStars: prefQuickGiftStars?.value || "10"
  };
}

function resolveHeaderPhoto(user, data = {}) {
  return (
    data?.photo?.trim() ||
    data?.photoURL?.trim() ||
    data?.avatarUrl?.trim() ||
    data?.profilePic?.trim() ||
    user?.photoURL?.trim() ||
    ""
  );
}

function applyHeaderAvatar(photoUrl = "", altName = "Member") {
  if (!headerAvatar) return;
  if (photoUrl) {
    headerAvatar.src = photoUrl;
    headerAvatar.alt = altName;
    headerAvatar.classList.remove("hidden");
    headerProfileFallbackIcon?.classList.add("hidden");
  } else {
    headerAvatar.src = "";
    headerAvatar.classList.add("hidden");
    headerProfileFallbackIcon?.classList.remove("hidden");
  }
}
function clearUserListener() {
  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }
}

async function handleLogout() {
  try {
    clearUserListener();
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
    setStatus("Failed to sign out.", "error");
  }
}

sendResetLinkBtn?.addEventListener("click", async () => {
  const email = currentUser?.email?.trim() || "";
  if (!email) {
    showResetPopup({
      title: "Email Not Found",
      message: "Please sign in with an email account to send a password reset link.",
      isError: true
    });
    return;
  }

  try {
    sendResetLinkBtn.disabled = true;
    await sendPasswordResetEmail(auth, email);
    setStatus(`Reset link dispatched to ${email}.`, "success");
    showResetPopup({
      title: "Password Reset Link Sent",
      message: `A reset link has been sent to ${email}. Check your inbox or spam folder.`,
      isError: false
    });
  } catch (err) {
    console.error("Reset email failed:", err);
    const errMsg = err?.message || "Could not send password reset link.";
    setStatus(errMsg, "error");
    showResetPopup({
      title: "Unable to Send Link",
      message: errMsg,
      isError: true
    });
  } finally {
    sendResetLinkBtn.disabled = false;
  }
});

restoreDefaultsBtn?.addEventListener("click", () => {
  applyPrefsToForm(DEFAULT_PREFS);
  writeLocalPrefs(DEFAULT_PREFS);
  setStatus("Restored default preferences.", "success");
});

saveSettingsBtn?.addEventListener("click", async () => {
  const prefs = collectPrefsFromForm();
  writeLocalPrefs(prefs);

  if (!currentUser) {
    setStatus("Saved preferences on this device.", "success");
    return;
  }

  try {
    saveSettingsBtn.disabled = true;
    setStatus("Saving settings...");
    await setDoc(
      doc(db, "users", currentUser.uid),
      {
        settings: prefs,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
    setStatus("Settings saved successfully.", "success");
  } catch (err) {
    console.error("Save settings failed:", err);
    setStatus("Saved locally; cloud sync failed.", "error");
  } finally {
    saveSettingsBtn.disabled = false;
  }
});

logoutBtn?.addEventListener("click", handleLogout);
drawerLogoutBtn?.addEventListener("click", handleLogout);

applyPrefsToForm(readLocalPrefs());

watchAuth((user) => {
  currentUser = user;
  clearUserListener();

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    if (settingsAccountSub) {
      settingsAccountSub.textContent = "Sign in to sync your prompt feed preferences.";
    }
    if (resetEmailHint) {
      resetEmailHint.textContent = "Sign in with email to send a password reset link.";
    }
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");
  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  if (headerUserName) headerUserName.textContent = fallbackName;
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);

  if (settingsAccountSub) {
    settingsAccountSub.textContent = `Signed in as ${user.email || fallbackName}`;
  }
  if (resetEmailHint) {
    resetEmailHint.textContent = `Send reset link to ${user.email || "your account email"}.`;
  }

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    const resolvedName = data.name?.trim() || data.displayName?.trim() || fallbackName;
    if (headerUserName) headerUserName.textContent = resolvedName;
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);

    if (data.settings && typeof data.settings === "object") {
      const merged = { ...DEFAULT_PREFS, ...data.settings };
      writeLocalPrefs(merged);
      applyPrefsToForm(merged);
    }
  });
});

import "./notif-badge.js";
import "./notif-alert.js";
