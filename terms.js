import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const termsMenuBtn = document.getElementById("termsMenuBtn");
const termsSideDrawer = document.getElementById("termsSideDrawer");
const closeTermsDrawerBtn = document.getElementById("closeTermsDrawerBtn");

const desktopSearch = document.getElementById("termsSearchInput");
const mobileSearch = document.getElementById("mobileTermsSearchInput");
const sections = Array.from(document.querySelectorAll(".terms-section-card"));
const filterStatus = document.getElementById("termsFilterStatus");
const filterStatusText = document.getElementById("termsFilterStatusText");
const clearFilterBtn = document.getElementById("termsClearFilterBtn");
const emptyState = document.getElementById("termsEmptyState");
const tocLinks = Array.from(document.querySelectorAll(".terms-toc-link"));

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
  termsSideDrawer?.classList.remove("hidden");
}

function closeDrawer() {
  termsSideDrawer?.classList.add("hidden");
}

termsMenuBtn?.addEventListener("click", openDrawer);
closeTermsDrawerBtn?.addEventListener("click", closeDrawer);
termsSideDrawer?.addEventListener("click", (e) => {
  if (e.target === termsSideDrawer) closeDrawer();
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
function filterTermsSections(rawQuery) {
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
    const haystack = `${sec.dataset.termsTopic || ""} ${sec.textContent || ""}`.toLowerCase();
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

desktopSearch?.addEventListener("input", (e) => filterTermsSections(e.target.value));
mobileSearch?.addEventListener("input", (e) => filterTermsSections(e.target.value));
clearFilterBtn?.addEventListener("click", () => filterTermsSections(""));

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
