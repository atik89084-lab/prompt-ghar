import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const helpMenuBtn = document.getElementById("helpMenuBtn");
const helpSideDrawer = document.getElementById("helpSideDrawer");
const closeHelpDrawerBtn = document.getElementById("closeHelpDrawerBtn");

const desktopSearch = document.getElementById("helpSearchInput");
const mobileSearch = document.getElementById("mobileHelpSearchInput");
const sections = Array.from(document.querySelectorAll(".help-section-card"));
const filterStatus = document.getElementById("helpFilterStatus");
const filterStatusText = document.getElementById("helpFilterStatusText");
const clearFilterBtn = document.getElementById("helpClearFilterBtn");
const emptyState = document.getElementById("helpEmptyState");
const tocLinks = Array.from(document.querySelectorAll(".help-toc-link"));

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
  helpSideDrawer?.classList.remove("hidden");
}

function closeDrawer() {
  helpSideDrawer?.classList.add("hidden");
}

helpMenuBtn?.addEventListener("click", openDrawer);
closeHelpDrawerBtn?.addEventListener("click", closeDrawer);
helpSideDrawer?.addEventListener("click", (e) => {
  if (e.target === helpSideDrawer) closeDrawer();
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
function filterHelpSections(rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (desktopSearch && desktopSearch.value !== rawQuery) desktopSearch.value = rawQuery;
  if (mobileSearch && mobileSearch.value !== rawQuery) mobileSearch.value = rawQuery;

  let matchCount = 0;

  sections.forEach((sec) => {
    if (!q) {
      sec.classList.remove("hidden");
      matchCount += 1;
      return;
    }
    const haystack = `${sec.dataset.helpTopic || ""} ${sec.textContent || ""}`.toLowerCase();
    const isMatch = haystack.includes(q);
    sec.classList.toggle("hidden", !isMatch);
    if (isMatch) matchCount += 1;
  });

  if (filterStatus) {
    if (!q) {
      filterStatus.classList.add("hidden");
    } else {
      filterStatus.classList.remove("hidden");
      if (filterStatusText) {
        filterStatusText.textContent = `Found ${matchCount} of ${sections.length} sections for "${rawQuery.trim()}"`;
      }
    }
  }

  emptyState?.classList.toggle("hidden", matchCount > 0);
  syncActiveToc();
}

desktopSearch?.addEventListener("input", (e) => filterHelpSections(e.target.value));
mobileSearch?.addEventListener("input", (e) => filterHelpSections(e.target.value));
clearFilterBtn?.addEventListener("click", () => filterHelpSections(""));

function syncActiveToc() {
  const scrollPos = window.scrollY + 130;
  let currentId = "";

  sections.forEach((sec) => {
    if (sec.classList.contains("hidden")) return;
    if (sec.offsetTop <= scrollPos) {
      currentId = sec.id;
    }
  });

  tocLinks.forEach((link) => {
    const hrefId = (link.getAttribute("href") || "").replace("#", "");
    link.classList.toggle("active-toc", Boolean(currentId) && hrefId === currentId);
  });
}

window.addEventListener("scroll", syncActiveToc, { passive: true });
syncActiveToc();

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
