import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const aboutMenuBtn = document.getElementById("aboutMenuBtn");
const aboutSideDrawer = document.getElementById("aboutSideDrawer");
const closeAboutDrawerBtn = document.getElementById("closeAboutDrawerBtn");

let unsubUserDoc = null;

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
  aboutSideDrawer?.classList.remove("hidden");
}

function closeDrawer() {
  aboutSideDrawer?.classList.add("hidden");
}

aboutMenuBtn?.addEventListener("click", openDrawer);
closeAboutDrawerBtn?.addEventListener("click", closeDrawer);
aboutSideDrawer?.addEventListener("click", (e) => {
  if (e.target === aboutSideDrawer) closeDrawer();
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
watchAuth((user) => {
  clearUserListener();

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");

  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  if (headerUserName) headerUserName.textContent = fallbackName;
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    const resolvedName = data.name?.trim() || data.displayName?.trim() || fallbackName;
    if (headerUserName) headerUserName.textContent = resolvedName;
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);
  });
});

import "./notif-badge.js";
import "./notif-alert.js";
