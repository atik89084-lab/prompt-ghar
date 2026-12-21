import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { doc, onSnapshot, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { deleteUser } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const deleteMenuBtn = document.getElementById("deleteMenuBtn");
const deleteSideDrawer = document.getElementById("deleteSideDrawer");
const closeDeleteDrawerBtn = document.getElementById("closeDeleteDrawerBtn");

const deleteAccountSub = document.getElementById("deleteAccountSub");
const deleteGuestNotice = document.getElementById("deleteGuestNotice");
const deleteAccountForm = document.getElementById("deleteAccountForm");
const deleteReasonSelect = document.getElementById("deleteReasonSelect");
const deleteConfirmInput = document.getElementById("deleteConfirmInput");
const deleteUnderstandCheck = document.getElementById("deleteUnderstandCheck");
const deleteStatusMsg = document.getElementById("deleteStatusMsg");
const openDeleteConfirmBtn = document.getElementById("openDeleteConfirmBtn");

const deletePopupModal = document.getElementById("deletePopupModal");
const deletePopupIcon = document.getElementById("deletePopupIcon");
const deletePopupIconEl = document.getElementById("deletePopupIconEl");
const deletePopupTitle = document.getElementById("deletePopupTitle");
const deletePopupText = document.getElementById("deletePopupText");
const deletePopupConfirmRow = document.getElementById("deletePopupConfirmRow");
const deletePopupDoneRow = document.getElementById("deletePopupDoneRow");
const cancelDeletePopupBtn = document.getElementById("cancelDeletePopupBtn");
const confirmDeleteFinalBtn = document.getElementById("confirmDeleteFinalBtn");
const closeDeletePopupBtn = document.getElementById("closeDeletePopupBtn");

let currentUser = null;
let unsubUserDoc = null;
let isDeleting = false;

function setDeleteStatus(msg = "", type = "") {
  if (!deleteStatusMsg) return;
  deleteStatusMsg.textContent = msg;
  deleteStatusMsg.className = "delete-status-msg";
  if (type) deleteStatusMsg.classList.add(type);
}

function syncDeleteButtonState() {
  const typedOk = (deleteConfirmInput?.value || "").trim().toUpperCase() === "DELETE";
  const checkedOk = Boolean(deleteUnderstandCheck?.checked);
  const canSubmit = Boolean(currentUser) && typedOk && checkedOk && !isDeleting;
  if (openDeleteConfirmBtn) {
    openDeleteConfirmBtn.disabled = !canSubmit;
  }
}

deleteConfirmInput?.addEventListener("input", syncDeleteButtonState);
deleteUnderstandCheck?.addEventListener("change", syncDeleteButtonState);

function showConfirmPopup(emailText = "") {
  if (!deletePopupModal) return;
  deletePopupIcon?.classList.remove("is-success");
  if (deletePopupIconEl) {
    deletePopupIconEl.className = "fa-solid fa-triangle-exclamation";
  }
  if (deletePopupTitle) deletePopupTitle.textContent = "Confirm Account Deletion";
  if (deletePopupText) {
    deletePopupText.textContent = emailText
      ? `Permanently delete account (${emailText}) from Prompt Ghor? This action cannot be undone.`
      : "Permanently delete your Prompt Ghor account? This action cannot be undone.";
  }
  deletePopupConfirmRow?.classList.remove("hidden");
  deletePopupDoneRow?.classList.add("hidden");
  deletePopupModal.classList.remove("hidden");
}

function showResultPopup({ title = "", message = "", success = false }) {
  if (!deletePopupModal) return;
  deletePopupIcon?.classList.toggle("is-success", success);
  if (deletePopupIconEl) {
    deletePopupIconEl.className = success ? "fa-solid fa-circle-check" : "fa-solid fa-triangle-exclamation";
  }
  if (deletePopupTitle) deletePopupTitle.textContent = title;
  if (deletePopupText) deletePopupText.textContent = message;
  deletePopupConfirmRow?.classList.add("hidden");
  deletePopupDoneRow?.classList.remove("hidden");
  deletePopupModal.classList.remove("hidden");
}

function hideDeletePopup() {
  if (isDeleting) return;
  deletePopupModal?.classList.add("hidden");
}

cancelDeletePopupBtn?.addEventListener("click", hideDeletePopup);
closeDeletePopupBtn?.addEventListener("click", () => {
  hideDeletePopup();
  if (!currentUser) {
    window.location.href = "index.html";
  }
});
deletePopupModal?.addEventListener("click", (e) => {
  if (e.target === deletePopupModal) hideDeletePopup();
});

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

function openDrawer() {
  deleteSideDrawer?.classList.remove("hidden");
}

function closeDrawer() {
  deleteSideDrawer?.classList.add("hidden");
}

deleteMenuBtn?.addEventListener("click", openDrawer);
closeDeleteDrawerBtn?.addEventListener("click", closeDrawer);
deleteSideDrawer?.addEventListener("click", (e) => {
  if (e.target === deleteSideDrawer) closeDrawer();
});

drawerLogoutBtn?.addEventListener("click", async () => {
  try {
    closeDrawer();
    clearUserListener();
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
});
deleteAccountForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  if (!currentUser) {
    setDeleteStatus("Please sign in first to delete your account.", "error");
    return;
  }
  const typedOk = (deleteConfirmInput?.value || "").trim().toUpperCase() === "DELETE";
  if (!typedOk || !deleteUnderstandCheck?.checked) {
    setDeleteStatus("Type DELETE and check the confirmation box first.", "error");
    return;
  }
  showConfirmPopup(currentUser.email || currentUser.uid);
});

confirmDeleteFinalBtn?.addEventListener("click", async () => {
  if (!currentUser || isDeleting) return;
  const targetUser = currentUser;
  const uid = targetUser.uid;

  isDeleting = true;
  syncDeleteButtonState();
  if (confirmDeleteFinalBtn) confirmDeleteFinalBtn.disabled = true;
  if (cancelDeletePopupBtn) cancelDeletePopupBtn.disabled = true;
  setDeleteStatus("Deleting account data...");

  try {
    clearUserListener();

    try {
      await deleteDoc(doc(db, "users", uid));
    } catch (fsErr) {
      console.warn("Firestore user doc delete notice:", fsErr);
    }

    await deleteUser(targetUser);

    try {
      localStorage.removeItem("promptghor_settings_v2");
    } catch (_) {}

    isDeleting = false;
    setDeleteStatus("Account deleted successfully.", "success");
    showResultPopup({
      title: "Account Deleted",
      message: "Your Prompt Ghor account has been permanently deleted.",
      success: true
    });
  } catch (err) {
    console.error("Delete account failed:", err);
    isDeleting = false;
    if (confirmDeleteFinalBtn) confirmDeleteFinalBtn.disabled = false;
    if (cancelDeletePopupBtn) cancelDeletePopupBtn.disabled = false;
    syncDeleteButtonState();

    if (err?.code === "auth/requires-recent-login") {
      const msg =
        "For security, please log out and sign in again recently before permanently deleting your account.";
      setDeleteStatus(msg, "error");
      showResultPopup({
        title: "Recent Sign-In Required",
        message: msg,
        success: false
      });
    } else {
      const msg = err?.message || "Could not complete account deletion.";
      setDeleteStatus(msg, "error");
      showResultPopup({
        title: "Deletion Failed",
        message: msg,
        success: false
      });
    }
  }
});

watchAuth((user) => {
  currentUser = user;
  clearUserListener();
  syncDeleteButtonState();

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    deleteGuestNotice?.classList.remove("hidden");
    if (deleteAccountSub) {
      deleteAccountSub.textContent =
        "Sign in to your Prompt Ghor account if you want to permanently delete it.";
    }
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");
  deleteGuestNotice?.classList.add("hidden");

  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  if (headerUserName) headerUserName.textContent = fallbackName;
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);

  if (deleteAccountSub) {
    deleteAccountSub.innerHTML = `Signed in as <strong>${user.email || fallbackName}</strong>. Deleting this account removes your profile and login access.`;
  }

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    const resolvedName = data.name?.trim() || data.displayName?.trim() || fallbackName;
    if (headerUserName) headerUserName.textContent = resolvedName;
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);
  });
});

import "./notif-badge.js";
import "./notif-alert.js";
